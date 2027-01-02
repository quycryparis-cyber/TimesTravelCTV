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
  FILE_CHUAN_CONTACT_TAB_GID,
  FILE_CHUAN_CONTACT_TAB_NAME,
  FORBIDDEN_PRICE_SHEET_SHA256,
  NGUON_HANG_4TABS_SYNC_SPEC,
  NGUON_HANG_LIVE_SYNC_SPEC,
  OPS_COLLECTIONS,
  PHAN_QUYEN_DETAIL_FLAGS,
  PHAN_QUYEN_GROUP_COLS,
  PHAN_QUYEN_TAB_GID,
  PHAN_QUYEN_TAB_NAME,
  PHAN_QUYEN_WORK_DIRECTORY_FIELDS,
  RECONCILE_2027_4TAB_COLS,
  STAFF_ID_CANONICAL_RE,
  SUPPLIER_FUND_GROUP_KEYS,
  buildCleanWorkDirectoryEntry,
  canonicalizeSupplierEmailStatus,
  cleanOpsDocId,
  detectOfficeSectionHeader,
  filterActiveHiddenRowsExcludingGroups,
  formatCanonicalBranchCode,
  isAutoFillEligibleSupplierEmailStatus,
  isCanonicalStaffId,
  isLegacyOrCanonicalSupplierCode,
  isProtectedReconcile2027BankCol,
  isTimesCompanyDomainEmail,
  isValidSupplierCodeV684,
  normalizeCanonicalStaffId,
  normalizeCommit2027Unit,
  normalizeFundGroupTokenV6820,
  normalizeShortSupplierCode,
  normalizeSupplierFundGroupsV6820,
  parseNullableCommitNumber,
  resolveEffectivePhanQuyenPermissions,
  resolveReconcile2027TabCols,
  sanitizeOpsText,
  sanitizeSupplierBookingToAndCc
} from '../_lib/opsSchema.js';
import {
  BUSINESS_CATEGORIES,
  RECONCILE_2027_ROW_COLORS,
  RECONCILE_2027_V23_1_MAPPING,
  buildCanonicalTxFingerprints,
  buildCanonicalTxLockId,
  computeFundLedgerDelta,
  computeMixedBooking2026Remaining,
  isOfficeIncomeCategory,
  mergeKpiRowsPreservingValid,
  normalizeKpiTargetRow,
  normalizeReconcile2027Category,
  normalizeReconcileTxRef,
  normalizeReserveFundCode,
  parseBooking2026Cell,
  parseMultiOrderAllocationCell,
  parseReconcile2027AllocationCell,
  validateBooking2026ReserveConflict,
  validateReconcile2027CategoryDirection,
  validateReconcile2027Row
} from '../_lib/opsFinanceSchema.js';
import {
  extractPcVoucherCodeFromRow
} from '../_lib/debitAutoPcEngine.js';
import {
  appendOpsAuditInTx,
  assertNotForbiddenTemplateSheet,
  fsBatchGetDocs,
  fsDocName,
  fsDrainCollection,
  fsGetDoc,
  getSaToken,
  loadOpsSystemConfig,
  resolveReconcile2027SheetId,
  resolveSupplierMasterSheetId,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  buildNguonHangLiveSyncPayload,
  buildSupplierEmailLookupMaps,
  buildUnpricedSuppliersSheetPayload,
  normalizeSupplierCcList,
  parseIntegratedEmailRows,
  resolveSupplierEmailMatch
} from './ops-suppliers.js';
import {
  invalidateCatalogEdgeForVisibilitySync
} from './catalog-edge.js';

export const MAX_BRIDGE_BODY_BYTES = 512_000;
export const MAX_STAFF_ROSTER_STAGING_ROWS = 1000;
export const BRIDGE_TIMESTAMP_MAX_SKEW_SEC = 300;
export const BRIDGE_CHUNK_SIZE = 180;
export const BRIDGE_DOMAINS = Object.freeze([
  'supplier_emails',
  'supplier_funds',
  'kpi_targets',
  'reconcile_import',
  'reconcile_2027_v23',
  'staff_roster_staging',
  'nguon_hang_live_sync',
  'unpriced_suppliers_sheet',
  'work_directory_snapshot',
  'catalog_visibility_sync'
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
  return isAutoFillEligibleSupplierEmailStatus(rawStatus);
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

export function parseWorkbookAllowlist(envVal, configObj = null, env = null) {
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

  // Preserve RECONCILE_2027_SHEET_ID in workbook allowlist resolution (validated against forbidden templates)
  try {
    const reconcile2027SheetId = resolveReconcile2027SheetId(env || {}, configObj || {});
    if (reconcile2027SheetId) {
      assertNotForbiddenTemplateSheet(reconcile2027SheetId, env || null);
      addEntry('reconcile_2027_v23', reconcile2027SheetId);
    }
  } catch {
    // Forbidden template sheet IDs are never added to allowlist
  }

  // Allow configured SUPPLIER_MASTER_SHEET_ID for supplier_emails & Nguồn hàng sync domains
  try {
    const supplierMasterSheetId = resolveSupplierMasterSheetId(env || {}, configObj || {});
    if (supplierMasterSheetId) {
      assertNotForbiddenTemplateSheet(supplierMasterSheetId, env || null);
      addEntry('supplier_emails', supplierMasterSheetId);
      addEntry('nguon_hang_live_sync', supplierMasterSheetId);
      addEntry('unpriced_suppliers_sheet', supplierMasterSheetId);
    }
  } catch {
    // Forbidden template sheet IDs are never added to allowlist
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
  reconcile_2027_v23: [],
  staff_roster_staging: [
    ['email', 'ho ten', 'fullname', 'ma nv', 'staffid']
  ],
  nguon_hang_live_sync: [],
  unpriced_suppliers_sheet: [],
  work_directory_snapshot: [],
  catalog_visibility_sync: []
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
  const rowOffset = Math.max(0, Math.floor(Number(body?.rowOffset) || 0));
  const parsedRows = parseIntegratedEmailRows({ rows: body.rows, rowOffset });
  const [supplierDocs, facilityDocs, queueDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null)
  ]);

  const { byCode, facilityOwnerById, byUniqueTtksId } = buildSupplierEmailLookupMaps(supplierDocs, facilityDocs);

  const matched = [];
  const ambiguousEntries = [];
  const warnings = [];
  const writebackCodes = [];
  const nowIso = new Date().toISOString();

  for (const row of parsedRows) {
    const match = resolveSupplierEmailMatch({ row, byCode, facilityOwnerById, byUniqueTtksId });
    if (!match.ok || !match.doc) {
      ambiguousEntries.push({
        entryId: cleanOpsDocId(`amb_br_mail_${match.supplierCode || row.inputCode || 'nocode'}_${row.facilityId || 'nofid'}_${row.rowNumber}`, 96),
        rowNumber: row.rowNumber,
        supplierCode: match.supplierCode || row.inputCode || '',
        facilityId: row.facilityId || '',
        ttksId: row.ttksId || '',
        expectedFacilityId: match.expectedFacilityId || '',
        candidateIds: Array.isArray(match.candidateIds) ? match.candidateIds : [],
        facilityName: row.supplierName || match.supplierCode || `Row #${row.rowNumber}`,
        reason: match.reason || 'MISSING_SUPPLIER_CODE',
        source: 'ops_sheet_bridge',
        status: 'pending',
        createdAt: nowIso
      });
      continue;
    }

    const doc = match.doc;
    const canonicalCode = doc.supplierCode;
    const existingFacId = cleanOpsDocId(doc.facilityId || '', 96);
    const rowFacId = row.facilityId;

    const sanitized = sanitizeSupplierBookingToAndCc(row.rawTo, row.rawCc);
    const validTo = sanitized.to;
    if (row.rawTo && !validTo) {
      warnings.push({ rowNumber: row.rowNumber, supplierCode: canonicalCode, code: 'INVALID_TO_EMAIL', value: row.rawTo });
    }
    const { warnings: ccWarns } = normalizeSupplierCcList(row.rawCc, validTo);
    for (const w of ccWarns) warnings.push({ rowNumber: row.rowNumber, supplierCode: canonicalCode, ...w });
    const ccList = sanitized.ccList;
    const ccText = sanitized.ccText;

    const wantsVerified = isAutoFillEligibleSupplierEmailStatus(row.emailVerifiedStatus);
    const emailVerified = Boolean(wantsVerified && validTo);
    const emailVerifiedStatus = canonicalizeSupplierEmailStatus(row.emailVerifiedStatus, validTo);

    const finalFacId = rowFacId || existingFacId;
    const finalTtksId = row.ttksId || doc.ttksId || '';

    if (match.needsColAWriteback) {
      writebackCodes.push({
        rowNumber: row.rowNumber,
        supplierCode: canonicalCode,
        shortSupplierCode: normalizeShortSupplierCode(doc.shortSupplierCode) || canonicalCode,
        facilityId: finalFacId,
        ttksId: finalTtksId
      });
    }

    matched.push({
      supplierCode: canonicalCode,
      facilityId: finalFacId,
      ttksId: finalTtksId,
      bookingEmail: validTo,
      bookingCc: ccText,
      bookingCcText: ccText,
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
          bookingCc: item.bookingCc,
          bookingCcText: item.bookingCcText,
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
            'bookingCc',
            'bookingCcText',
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
      sourceTab: NGUON_HANG_4TABS_SYNC_SPEC.tabsByKey.email_ncc.title,
      sourceColumns: { To: 'E', CC: 'F', Status: 'G' },
      preserveNoDashCodes: true,
      writtenCount,
      verifiedCount: matched.filter((m) => m.emailVerified === true).length,
      ambiguousCount: ambiguousEntries.length,
      warningCount: warnings.length,
      warnings: warnings.slice(0, 200),
      writebackCodes,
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

/**
 * Strict 4-group + 'unclassified' classifier for WB3 / supplier_funds (v6.8.20 #5 — 5.3 A modified).
 * NEVER fake-assigns 'commit' when category/note/status is ambiguous -> returns 'unclassified'.
 */
export function normalizeCommit2027CategoryStrict(rawCat, rawCommitAmount, rawNote = '', rawStatus = '') {
  const catFolded = foldVi(rawCat || '').replace(/[\s-]+/g, '_');
  if (catFolded === 'unclassified' || catFolded === 'chua_phan_loai' || catFolded === 'pending' || catFolded === 'ambiguous') {
    return 'unclassified';
  }
  if (catFolded === 'top_account' || catFolded === 'topaccount' || catFolded === 'top_acc' || catFolded === 'topacc') {
    return 'top_account';
  }
  if (catFolded === 'voucher') return 'voucher';
  if (catFolded === 'quy_om' || catFolded === 'quyom' || catFolded === 'allotment' || catFolded === 'lock') {
    return 'quy_om';
  }
  if (catFolded === 'commit' || catFolded === 'cam_ket') return 'commit';

  const combo = foldVi(`${rawCat || ''} ${rawNote || ''} ${rawStatus || ''}`);
  if (
    combo.includes('top account')
    || combo.includes('top_account')
    || combo.includes('topaccount')
    || combo.includes('top acc')
    || combo.includes('top_acc')
    || combo.includes('topacc')
  ) {
    return 'top_account';
  }
  if (combo.includes('voucher') || /\bvc\b/.test(combo)) return 'voucher';
  if (
    combo.includes('quy om')
    || combo.includes('quy_om')
    || combo.includes('quyom')
    || combo.includes('allotment')
    || /\block\b/.test(combo)
  ) {
    return 'quy_om';
  }
  if ((rawCommitAmount === null || rawCommitAmount === undefined || rawCommitAmount === '') && /\btop\b/.test(combo)) {
    return 'top_account';
  }
  if (combo.includes('commit') || combo.includes('cam ket')) return 'commit';
  return 'unclassified';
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
  let unclassifiedCount = 0;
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
    const category = normalizeCommit2027CategoryStrict(
      r.category || r.fundCategory || '',
      rawCommit,
      `${note} ${sourceLabel} ${unit}`,
      contractStatus
    );
    if (category === 'unclassified') unclassifiedCount += 1;
    const isTopAcc = category === 'top_account' || category === 'top_acc';
    const explicitRowGroups = Array.isArray(r.fundGroups)
      ? r.fundGroups.map((g) => normalizeFundGroupTokenV6820(g)).filter((g) => SUPPLIER_FUND_GROUP_KEYS.includes(g))
      : [];
    if (SUPPLIER_FUND_GROUP_KEYS.includes(category) && !explicitRowGroups.includes(category)) {
      explicitRowGroups.push(category);
    }
    const orderedRowGroups = SUPPLIER_FUND_GROUP_KEYS.filter((k) => explicitRowGroups.includes(k));
    const canonicalCodeRaw = cleanOpsDocId(r.supplierCode || '', 40).toUpperCase();
    const canonicalSupplierCode = isLegacyOrCanonicalSupplierCode(canonicalCodeRaw) ? canonicalCodeRaw : '';

    summaryRows.push({
      productCode,
      hotelName,
      supplierName: hotelName,
      tourkitCode: sanitizeOpsText(r.tourkitCode || '', 64).toUpperCase(),
      canonicalSupplierCode,
      category,
      fundGroups: orderedRowGroups,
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
    unclassifiedCount,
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

    // STRICT matching ONLY by explicit ops_system_config/commit_2027_mappings OR canonical/legacy supplierCode.
    // NEVER auto-match by supplier name or Tourkit code, and NEVER fake-assign labels for 'unclassified' rows!
    const matchedSuppliers = new Map();
    const matchedGroupsByCode = new Map();
    const unclassifiedByCode = new Set();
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
      if (
        !sup
        && item.canonicalSupplierCode
        && (isValidSupplierCodeV684(item.canonicalSupplierCode) || isLegacyOrCanonicalSupplierCode(item.canonicalSupplierCode))
        && byCode.has(item.canonicalSupplierCode)
      ) {
        sup = byCode.get(item.canonicalSupplierCode);
      }

      if (sup) {
        matchedSuppliers.set(sup.supplierCode, sup);
        if (!matchedGroupsByCode.has(sup.supplierCode)) {
          matchedGroupsByCode.set(sup.supplierCode, new Set());
        }
        const gSet = matchedGroupsByCode.get(sup.supplierCode);
        const explicitList = Array.isArray(item.fundGroups) ? item.fundGroups : [];
        for (const g of explicitList) {
          if (SUPPLIER_FUND_GROUP_KEYS.includes(g)) gSet.add(g);
        }
        if (SUPPLIER_FUND_GROUP_KEYS.includes(item.category)) {
          gSet.add(item.category);
        }
        if (item.category === 'unclassified' && explicitList.length === 0) {
          unclassifiedByCode.add(sup.supplierCode);
        }
      } else {
        unmappedCount += 1;
      }
    }

    // 1. Save full 3-tab Commit 2027 snapshot intact (preserving Đêm / Voucher / VND, Top Account null commitAmount & unclassified rows)
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'commit_2027_snapshot', snapshot);
    }, { fetcher });

    // 2. Update independent 4 fund flags ONLY for explicitly classified rows; NEVER fake-assign Commit/Voucher/Top Account for unclassified!
    const matchedList = Array.from(matchedSuppliers.values());
    const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
    let writtenCount = 0;
    for (let i = 0; i < matchedList.length; i += chunkLimit) {
      const chunk = matchedList.slice(i, i + chunkLimit);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const sup of chunk) {
          const existingNorm = normalizeSupplierFundGroupsV6820(sup);
          const incomingExplicit = Array.from(matchedGroupsByCode.get(sup.supplierCode) || []);
          const mergedGroups = Array.from(new Set([...existingNorm.fundGroups, ...incomingExplicit]));
          const nextNorm = normalizeSupplierFundGroupsV6820({
            fundGroups: mergedGroups,
            hasCommit: existingNorm.hasCommit || incomingExplicit.includes('commit'),
            hasVoucher: existingNorm.hasVoucher || incomingExplicit.includes('voucher'),
            hasTopAccount: existingNorm.hasTopAccount || incomingExplicit.includes('top_account'),
            hasQuyOm: existingNorm.hasQuyOm || sup.allotmentEnabled === true || incomingExplicit.includes('quy_om'),
            legacyCommitVoucherPending: existingNorm.legacyCommitVoucherPending
          });
          const unclassifiedFundPending = Boolean(
            unclassifiedByCode.has(sup.supplierCode)
            && !nextNorm.hasCommit
            && !nextNorm.hasVoucher
            && !nextNorm.hasTopAccount
          );
          tx.set(OPS_COLLECTIONS.SUPPLIERS, sup.supplierCode, {
            fundGroups: nextNorm.fundGroups,
            hasCommit: nextNorm.hasCommit,
            hasVoucher: nextNorm.hasVoucher,
            hasTopAccount: nextNorm.hasTopAccount,
            hasQuyOm: nextNorm.hasQuyOm,
            hasCommitVoucher: nextNorm.hasCommitVoucher,
            legacyCommitVoucherPending: nextNorm.legacyCommitVoucherPending,
            allotmentEnabled: nextNorm.hasQuyOm,
            unclassifiedFundPending,
            fundSyncUpdatedAt: nowIso,
            updatedAt: nowIso
          }, {
            updateMask: [
              'fundGroups',
              'hasCommit',
              'hasVoucher',
              'hasTopAccount',
              'hasQuyOm',
              'hasCommitVoucher',
              'legacyCommitVoucherPending',
              'allotmentEnabled',
              'unclassifiedFundPending',
              'fundSyncUpdatedAt',
              'updatedAt'
            ]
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
        unclassifiedCount: snapshot.unclassifiedCount,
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
        unclassifiedCount: snapshot.unclassifiedCount,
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

    const rawList = [];
    const pushTokens = (val) => {
      if (Array.isArray(val)) {
        for (const item of val) pushTokens(item);
      } else if (typeof val === 'string' && val.trim()) {
        for (const part of val.split(/[,;]/)) {
          const t = part.trim();
          if (t) rawList.push(t);
        }
      }
    };
    pushTokens(r?.fundGroups);
    pushTokens(r?.fundGroup);
    pushTokens(r?.category);

    const acc = groupedByCode.get(sup.supplierCode) || {
      explicit: new Set(),
      legacyCommitVoucher: false,
      sawUnclassified: false
    };
    for (const rawTok of rawList) {
      const f = foldVi(rawTok).replace(/[\s-]+/g, '_');
      if (f === 'unclassified' || f === 'chua_phan_loai') {
        acc.sawUnclassified = true;
        continue;
      }
      const normTok = normalizeFundGroupTokenV6820(rawTok);
      if (normTok === 'commit_voucher') acc.legacyCommitVoucher = true;
      else if (SUPPLIER_FUND_GROUP_KEYS.includes(normTok)) acc.explicit.add(normTok);
    }
    if (r?.hasCommit === true || r?.fundCommit === true) acc.explicit.add('commit');
    if (r?.hasVoucher === true || r?.fundVoucher === true) acc.explicit.add('voucher');
    if (r?.hasTopAccount === true || r?.fundTopAccount === true) acc.explicit.add('top_account');
    if (r?.hasQuyOm === true || r?.fundQuyOm === true || r?.allotmentEnabled === true) acc.explicit.add('quy_om');
    if (r?.hasCommitVoucher === true || r?.legacyCommitVoucherPending === true) acc.legacyCommitVoucher = true;

    groupedByCode.set(sup.supplierCode, acc);
  });

  const validUpdates = Array.from(groupedByCode.entries()).map(([supplierCode, acc]) => {
    const norm = normalizeSupplierFundGroupsV6820(
      {
        fundGroups: Array.from(acc.explicit),
        legacyCommitVoucherPending: acc.legacyCommitVoucher
      },
      { legacyCommitVoucher: acc.legacyCommitVoucher }
    );
    return {
      supplierCode,
      ...norm,
      unclassifiedFundPending: Boolean(
        acc.sawUnclassified && !norm.hasCommit && !norm.hasVoucher && !norm.hasTopAccount
      )
    };
  });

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
        tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
          fundGroups: item.fundGroups,
          hasCommit: item.hasCommit,
          hasVoucher: item.hasVoucher,
          hasTopAccount: item.hasTopAccount,
          hasQuyOm: item.hasQuyOm,
          hasCommitVoucher: item.hasCommitVoucher,
          legacyCommitVoucherPending: item.legacyCommitVoucherPending,
          allotmentEnabled: item.hasQuyOm,
          unclassifiedFundPending: item.unclassifiedFundPending,
          fundSyncUpdatedAt: nowIso,
          updatedAt: nowIso
        }, {
          updateMask: [
            'fundGroups',
            'hasCommit',
            'hasVoucher',
            'hasTopAccount',
            'hasQuyOm',
            'hasCommitVoucher',
            'legacyCommitVoucherPending',
            'allotmentEnabled',
            'unclassifiedFundPending',
            'fundSyncUpdatedAt',
            'updatedAt'
          ]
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

function resolveReconcile2027BridgeTab(rawTabOrSource) {
  if (rawTabOrSource === null || rawTabOrSource === undefined || rawTabOrSource === '') return null;
  const rawStr = String(rawTabOrSource).trim();
  const folded = foldVi(rawStr).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!folded) return null;
  // Explicitly reject legacy summary tabs — read ONLY directly from the 4 real statement tabs!
  if (
    folded.includes('tong_hop')
    || folded.includes('bang_tong')
    || folded.includes('tong_thu_chi')
    || folded === 'summary'
    || folded === 'summary_all'
  ) {
    return null;
  }
  const spec = resolveReconcile2027TabCols(rawStr);
  if (spec) {
    const matched = RECONCILE_2027_V23_1_MAPPING.realSources.find((s) => s.id === spec.fundAccountGroup);
    if (matched) return { ...matched, gid: spec.gid, tabCols: spec };
  }
  if (folded === 'tk_cong_ty' || folded === 'company_bank' || folded === 'cong_ty' || folded === 'company_account' || folded === '1503') {
    return { ...RECONCILE_2027_V23_1_MAPPING.realSources[0], gid: RECONCILE_2027_4TAB_COLS.COMPANY_BANK.gid, tabCols: RECONCILE_2027_4TAB_COLS.COMPANY_BANK };
  }
  if (folded === 'tk_pl' || folded === 'pl_account' || folded === 'pl' || folded === 'tk_phuong_linh' || folded === 'phuong_linh' || folded === '1504') {
    return { ...RECONCILE_2027_V23_1_MAPPING.realSources[1], gid: RECONCILE_2027_4TAB_COLS.PL_ACCOUNT.gid, tabCols: RECONCILE_2027_4TAB_COLS.PL_ACCOUNT };
  }
  if (folded === 'tk_nts' || folded === 'nts_account' || folded === 'nts' || folded === '2026122301') {
    return { ...RECONCILE_2027_V23_1_MAPPING.realSources[2], gid: RECONCILE_2027_4TAB_COLS.NTS_ACCOUNT.gid, tabCols: RECONCILE_2027_4TAB_COLS.NTS_ACCOUNT };
  }
  if (folded === 'nguon_khac' || folded === 'other_source' || folded === 'other' || folded === '2026122302') {
    return { ...RECONCILE_2027_V23_1_MAPPING.realSources[3], gid: RECONCILE_2027_4TAB_COLS.OTHER_SOURCE.gid, tabCols: RECONCILE_2027_4TAB_COLS.OTHER_SOURCE };
  }
  return null;
}

function parseBridgeReconcileDateIso(rawVal) {
  const s = String(rawVal ?? '').trim();
  if (!s) return '';
  // Reject corrupted huge numeric serials like "4,630,039,647" (test row 3)
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s) || /^\d{6,}$/.test(s)) return '';
  const isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoM) {
    const y = Number(isoM[1]);
    if (y >= 2020 && y <= 2099) return `${isoM[1]}-${isoM[2]}-${isoM[3]}`;
    return '';
  }
  const vnM = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (vnM) {
    const d = Number(vnM[1]);
    const mo = Number(vnM[2]);
    const y = Number(vnM[3]);
    if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function parseBridgeMoneyVnd(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(Math.abs(raw))) : 0;
  }
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '—' || s === '–') return 0;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return 0;
  let cleaned = s.replace(/[đĐ]|vnd/gi, '').replace(/\s+/g, '').replace(/[^0-9.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return 0;
  if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(/,\d{1,2}$/, '');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
  } else if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else if (!/^-?\d+\.\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(Math.abs(n)) : 0;
}

export function detectSupplierTopupOutflowBridge({
  direction = '',
  debitVnd = 0,
  creditVnd = 0,
  bankPayerName = '',
  beneficiaryName = '',
  partnerName = '',
  beneficiaryAccount = '',
  partnerBankColU = '',
  description = '',
  note = ''
} = {}) {
  const dirUp = String(direction || '').trim().toUpperCase();
  const isOut = dirUp === 'OUT' || dirUp === 'CHI' || dirUp === 'DEBIT' || (Number(debitVnd) > 0 && Number(creditVnd) <= 0);
  if (!isOut) return null;

  const beneficiaryText = foldVi([bankPayerName, beneficiaryName, partnerName, beneficiaryAccount, partnerBankColU].filter(Boolean).join(' '));
  const memoText = foldVi([description, note].filter(Boolean).join(' '));

  if (
    beneficiaryText.includes('the gioi ve re')
    || memoText.includes('the gioi ve re')
    || /\bag29\b/.test(memoText)
    || /\bmbct\s*ag29\b/.test(memoText)
    || /\bnap\s*quy\s*ag\b/.test(memoText)
    || /\btopup\s*ag\b/.test(memoText)
  ) {
    return {
      matched: true,
      supplierCode: 'AG',
      supplierKey: 'AG29',
      supplierLabel: 'AG · Thế Giới Vé Rẻ',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC',
      businessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
    };
  }
  if (
    beneficiaryText.includes('kkday')
    || memoText.includes('kkday')
    || /\bnap\s*quy\s*kk\b/.test(memoText)
    || /\btopup\s*kk\b/.test(memoText)
  ) {
    return {
      matched: true,
      supplierCode: 'KK',
      supplierKey: 'KKDAY',
      supplierLabel: 'KK · KKday',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC',
      businessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
    };
  }
  return null;
}

export function parseReconcile2027V23BridgeRow(rawRow = {}, defaults = {}) {
  const r = rawRow && typeof rawRow === 'object' ? rawRow : {};
  const tabMeta = resolveReconcile2027BridgeTab(
    r.sourceTabGid ?? r.gid ?? r.sheetTab ?? r.tabName ?? r.sourceTab ?? r.sourceGroup ?? r.fundAccountGroup ?? defaults.sourceTabGid ?? defaults.gid ?? defaults.sheetTab ?? defaults.sourceGroup ?? ''
  );
  if (!tabMeta) {
    return { ok: false, error: 'INVALID_RECONCILE_2027_TAB' };
  }
  const tabCols = tabMeta.tabCols || resolveReconcile2027TabCols(tabMeta.id);
  const isPl = tabMeta.columnLayout === 'PL';
  const headerCols = (r.headerCols && typeof r.headerCols === 'object')
    ? r.headerCols
    : (defaults.headerCols && typeof defaults.headerCols === 'object' ? defaults.headerCols : null);
  const debitColLetter = String(headerCols?.debitCol || (isPl ? 'I' : 'E')).trim().toUpperCase();
  const creditColLetter = String(headerCols?.creditCol || (isPl ? 'J' : 'F')).trim().toUpperCase();
  const rawDebitCell = r.debitVnd ?? r.debit ?? r[debitColLetter] ?? r[`col${debitColLetter}`] ?? (isPl ? (r.I ?? r.colI) : (r.E ?? r.colE)) ?? '';
  const rawCreditCell = r.creditVnd ?? r.credit ?? r[creditColLetter] ?? r[`col${creditColLetter}`] ?? (isPl ? (r.J ?? r.colJ) : (r.F ?? r.colF)) ?? '';
  const debitVnd = parseBridgeMoneyVnd(rawDebitCell);
  const creditVnd = parseBridgeMoneyVnd(rawCreditCell);
  const explicitAmount = parseBridgeMoneyVnd(r.amountVnd ?? r.amount ?? '');
  const amount = creditVnd > 0 && debitVnd === 0
    ? creditVnd
    : (debitVnd > 0 && creditVnd === 0 ? debitVnd : explicitAmount);
  const txDate = parseBridgeReconcileDateIso(r.txDate || r.txDateIso || r.date || (isPl ? (r.D ?? r.colD) : (r.C ?? r.colC)) || '');
  if (!amount || !/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
    return { ok: false, error: 'INVALID_AMOUNT_OR_DATE' };
  }
  // Strict outflow integrity: debit > 0 && credit <= 0 MUST ALWAYS be OUT (NEVER coerced to IN!)
  const dirRaw = foldVi(r.direction || '');
  let direction = 'IN';
  if (debitVnd > 0 && creditVnd <= 0) {
    direction = 'OUT';
  } else if (creditVnd > 0 && debitVnd <= 0) {
    direction = 'IN';
  } else if (dirRaw === 'out' || dirRaw === 'chi' || dirRaw === 'debit') {
    direction = 'OUT';
  } else {
    direction = 'IN';
  }

  // Strictly separate confirmed yellow column (L / W) from read-only suggestion columns (M / Q / X)
  const confirmedCodeCell = sanitizeOpsText(
    isPl
      ? (r.W ?? r.colW ?? r.confirmedCode ?? r.confirmedAllocationCell ?? '')
      : (r.L ?? r.colL ?? r.confirmedCode ?? r.confirmedAllocationCell ?? ''),
    1000
  );
  const suggestedCodeReadOnly = sanitizeOpsText(
    isPl
      ? (r.X ?? r.colX ?? r.suggestedCode ?? '')
      : (r.M ?? r.colM ?? r.Q ?? r.colQ ?? r.suggestedCode ?? ''),
    1000
  );
  const rawCategory30 = sanitizeOpsText(
    isPl
      ? (r.Y ?? r.colY ?? r.category30 ?? r.category ?? '')
      : (r.N ?? r.colN ?? r.category30 ?? r.category ?? ''),
    160
  );
  const note = sanitizeOpsText(
    isPl
      ? (r.Z ?? r.colZ ?? r.note ?? '')
      : (r.O ?? r.colO ?? r.note ?? ''),
    500
  );
  // Strict 4-tab Web voucher code & status columns:
  //   - TK công ty / TK NTS / Nguồn khác: U (voucherCode), V (voucherStatus), W (voucherAmount)
  //   - TK PL: AC (voucherCode) & AD (voucherStatus), AE (allocatedAmount read-only) — NEVER read/write TK PL U/V/W!
  const webVoucherCode = sanitizeOpsText(
    isPl
      ? (r.AC ?? r.colAC ?? r.webVoucherCode ?? '')
      : (r.U ?? r.colU ?? r.webVoucherCode ?? ''),
    64
  ).toUpperCase();
  const webSyncStatus = sanitizeOpsText(
    isPl
      ? (r.AD ?? r.colAD ?? r.webSyncStatus ?? '')
      : (r.V ?? r.colV ?? r.webSyncStatus ?? ''),
    80
  );
  const webVoucherAmount = !isPl
    ? Math.max(0, Math.round(Number(String(r.W ?? r.colW ?? r.webVoucherAmount ?? '').replace(/[.,\sđvnd]/gi, '')) || 0))
    : 0;
  const allocatedAmountAE = sanitizeOpsText(r.AE ?? r.colAE ?? '', 64);
  const partnerBankColU = isPl ? sanitizeOpsText(r.U ?? r.colU ?? '', 120) : '';
  const reviewStatusAF = sanitizeOpsText(r.AF ?? r.colAF ?? r.reviewStatus ?? '', 120);
  const allocationControlAG = sanitizeOpsText(r.AG ?? r.colAG ?? r.allocationControl ?? '', 120);
  const directorPartyAI = sanitizeOpsText(r.AI ?? r.colAI ?? r.directorParty ?? '', 120);
  const rawReserveAJ = sanitizeOpsText(r.AJ ?? r.colAJ ?? r.reserveFundCode ?? '', 64);
  const reserveFundCodeAJ = normalizeReserveFundCode(rawReserveAJ, { allowDynamic: true });
  const rawBooking2026AN = r.AN ?? r.colAN ?? r.booking2026Flag ?? r.isPureBooking2026 ?? '';
  const rawBooking2026AO = r.AO ?? r.colAO ?? r.booking2026AmountVnd ?? r.booking2026Amount ?? '';
  const booking2026Parsed = parseBooking2026Cell(rawBooking2026AN, rawBooking2026AO, amount);
  const booking2026ReserveCheck = booking2026Parsed.ok
    ? validateBooking2026ReserveConflict({
        isBooking2026: booking2026Parsed.isBooking2026,
        booking2026AmountVnd: booking2026Parsed.booking2026AmountVnd,
        reserveFundCode: reserveFundCodeAJ,
        category30: rawCategory30
      })
    : { ok: true, errorCode: '' };
  const booking2026Valid = booking2026Parsed.ok && booking2026ReserveCheck.ok;
  const booking2026ErrorCode = !booking2026Parsed.ok
    ? booking2026Parsed.errorCode
    : (!booking2026ReserveCheck.ok ? booking2026ReserveCheck.errorCode : '');
  const isPureBooking2026 = booking2026Valid && booking2026Parsed.isPureBooking2026 === true;
  const isMixedBooking2026 = booking2026Valid && booking2026Parsed.isMixedBooking2026 === true;
  const isBooking2026 = isPureBooking2026 || isMixedBooking2026;
  const booking2026Classification = isPureBooking2026
    ? 'PURE_2026'
    : (isMixedBooking2026 ? 'MIXED_2026_2027' : 'NONE_2027');
  const booking2026AmountVnd = isPureBooking2026
    ? amount
    : (isMixedBooking2026 ? booking2026Parsed.booking2026AmountVnd : 0);
  const allocatable2027Vnd = isPureBooking2026
    ? 0
    : (isMixedBooking2026 ? Math.max(0, amount - booking2026AmountVnd) : amount);
  const booking2026OrderRef = sanitizeOpsText(r.booking2026OrderRef ?? r.orderRef ?? '', 120);
  const booking2026Note = sanitizeOpsText(r.booking2026Note ?? '', 500);
  const booking2026Reason = sanitizeOpsText(r.booking2026Reason ?? '', 300);
  const sheetRowIndex = Math.max(0, Math.floor(Number(r.sheetRowIndex ?? r.rowIndex ?? 0) || 0));
  const bankTxRef = sanitizeOpsText(r.bankTxRef || r.txRef || '', 120);
  const txRefNormalized = normalizeReconcileTxRef(bankTxRef);
  const missingTxRef = !bankTxRef;
  if (r.requireTxRef === true && missingTxRef) {
    return { ok: false, error: 'MISSING_TX_REF' };
  }

  // Strictly extract bankPayerName from col H (3 standard tabs) / col O (TK PL) — NEVER inferred from email!
  const bankPayerName = sanitizeOpsText(
    isPl
      ? (r.O ?? r.colO ?? r.bankPayerName ?? r.partnerName ?? r.payerName ?? '')
      : (r.H ?? r.colH ?? r.bankPayerName ?? r.partnerName ?? r.payerName ?? ''),
    160
  );
  const postingDate = !isPl ? parseBridgeReconcileDateIso(r.D ?? r.colD ?? r.postingDate ?? '') : '';
  const targetYear = Math.floor(Number(defaults.targetYear ?? r.targetYear ?? 2027) || 2027);
  const txYear = Number(txDate.slice(0, 4));
  const wrongYearNot2027 = Boolean(Number.isFinite(txYear) && txYear !== targetYear);
  const rowDataEnv = defaults.dataEnv === 'pilot' || r.dataEnv === 'pilot' ? 'pilot' : 'live';
  const canonicalTxLockId = txRefNormalized ? buildCanonicalTxLockId(tabMeta.id, txRefNormalized, rowDataEnv) : '';

  const legacyDirectorMatch = foldVi(rawCategory30) === 'cong no linh huy'
    || foldVi(rawCategory30) === 'cong_no_linh_huy'
    || foldVi(rawCategory30) === 'linh huy';
  const supplierTopup = detectSupplierTopupOutflowBridge({
    direction,
    debitVnd,
    creditVnd,
    bankPayerName,
    beneficiaryName: r.beneficiaryName || r.receiverName || '',
    partnerName: r.partnerName || '',
    beneficiaryAccount: r.beneficiaryAccount || '',
    partnerBankColU,
    description: sanitizeOpsText(r.description || r.memo || '', 500),
    note
  });
  const effectiveRawCategory30 = rawCategory30 || (supplierTopup ? supplierTopup.category30Label : '');
  const normalizedCategory = effectiveRawCategory30 ? normalizeReconcile2027Category(effectiveRawCategory30) : null;
  const categoryValidation = rawCategory30 ? validateReconcile2027CategoryDirection(rawCategory30, direction) : null;
  const isOfficeIncome = isOfficeIncomeCategory(normalizedCategory);
  const businessCategory = isOfficeIncome
    ? BUSINESS_CATEGORIES.OFFICE_INCOME
    : (normalizedCategory?.businessCategory || normalizedCategory?.legacyBusinessCategory || (supplierTopup ? supplierTopup.businessCategory : ''));
  const officeBranchCode = isOfficeIncome ? String(normalizedCategory?.officeBranchCode || '') : '';
  const branchCode = officeBranchCode || '';
  const isSupplierFundOffset = Boolean(normalizedCategory?.isOffset)
    || foldVi(r.effectiveSourceGroup || r.sourceGroup || '').includes('supplier_fund_offset');
  const effectiveSourceGroup = isSupplierFundOffset ? 'SUPPLIER_FUND_OFFSET' : tabMeta.id;

  // Match-First PCxxxx extraction for debit/outflow rows (Founder 14:45 supplement)
  const pcExtract = direction === 'OUT'
    ? extractPcVoucherCodeFromRow({
        confirmedCodeCell,
        description: sanitizeOpsText(r.description || r.memo || '', 500)
      })
    : { pcNo: '', candidates: [], ambiguous: false, source: '' };
  const matchedPcCode = pcExtract.pcNo || '';

  let allocParse = null;
  if (confirmedCodeCell && !matchedPcCode && !isPureBooking2026) {
    allocParse = parseReconcile2027AllocationCell(confirmedCodeCell, {
      expectedAmount: isMixedBooking2026 ? allocatable2027Vnd : amount,
      allowPartialSurplus: true,
      allowSingleCodeImplicit: true,
      ...(r.orderRemainingVnd !== undefined ? { orderRemainingVnd: r.orderRemainingVnd } : {})
    });
  }

  let rowColorState = 'white';
  if (wrongYearNot2027 || !booking2026Valid || (categoryValidation && !categoryValidation.ok) || (allocParse && !allocParse.ok)) {
    rowColorState = 'red';
  } else if (isPureBooking2026) {
    rowColorState = 'booking_2026';
  } else if (allocParse?.isPartialSurplus) {
    rowColorState = 'green_partial_surplus';
  }
  const rowColorHex = rowColorState === 'booking_2026'
    ? '#E8F0FE'
    : (rowColorState === 'red' || rowColorState === 'green_partial_surplus'
      ? RECONCILE_2027_ROW_COLORS.RED
      : (rowColorState === 'green' ? RECONCILE_2027_ROW_COLORS.GREEN : RECONCILE_2027_ROW_COLORS.WHITE));

  const suggestionOnlyNoConfirm = Boolean(suggestedCodeReadOnly && !confirmedCodeCell);

  return {
    ok: true,
    tabMeta,
    isPl,
    sheetTab: tabMeta.sheetTab,
    sourceTabGid: Number(tabCols?.gid || tabMeta.gid || 0),
    sheetRowIndex,
    sourceConfirmColumn: isPl ? 'W' : 'L',
    sourceSuggestColumn: isPl ? 'X' : 'M',
    partnerCol: isPl ? 'O' : 'H',
    bankPayerName,
    postingDate,
    categoryCol: tabCols?.categoryCol || (isPl ? 'Y' : 'N'),
    voucherCodeCol: tabCols?.voucherCodeCol || (isPl ? 'AC' : 'U'),
    voucherStatusCol: tabCols?.voucherStatusCol || (isPl ? 'AD' : 'V'),
    voucherAmountCol: isPl ? 'AE' : 'W',
    fundAccountGroup: effectiveSourceGroup,
    effectiveSourceGroup,
    bankTabSourceGroup: tabMeta.id,
    isSupplierFundOffset,
    txDate,
    wrongYearNot2027,
    direction,
    debitVnd,
    creditVnd,
    amount,
    isSupplierFundTopup: Boolean(supplierTopup?.matched),
    supplierTopupCode: supplierTopup?.supplierCode || '',
    supplierTopupKey: supplierTopup?.supplierKey || '',
    supplierTopupLabel: supplierTopup?.supplierLabel || '',
    suggestedCategory30Id: supplierTopup?.category30Id || '',
    suggestedCategory30Label: supplierTopup?.category30Label || '',
    bankTxRef,
    txRefNormalized,
    canonicalTxLockId,
    missingTxRef,
    matchedPcCode,
    pcCandidates: pcExtract.candidates || [],
    pcCodeAmbiguous: Boolean(pcExtract.ambiguous),
    bankAccount: sanitizeOpsText(r.bankAccount || tabMeta.label, 160),
    description: sanitizeOpsText(r.description || r.memo || '', 500),
    confirmedCodeCell,
    suggestedCodeReadOnly,
    suggestionOnlyNoConfirm,
    webVoucherCode,
    webSyncStatus,
    webVoucherAmount,
    allocatedAmountAE,
    partnerBankColU,
    plProtectedColsLocked: isPl ? isProtectedReconcile2027BankCol('PL_ACCOUNT', 'U') && isProtectedReconcile2027BankCol('PL_ACCOUNT', 'W') : false,
    rawCategory30,
    legacyDirectorLabelNormalized: legacyDirectorMatch,
    category30Id: normalizedCategory ? normalizedCategory.id : '',
    category30Label: normalizedCategory ? normalizedCategory.label : '',
    businessCategory,
    isOfficeIncome,
    officeBranchCode,
    branchCode,
    categoryDirectionValid: categoryValidation ? categoryValidation.ok : true,
    categoryErrorCode: categoryValidation && !categoryValidation.ok ? categoryValidation.errorCode : '',
    note,
    reviewStatusAF,
    allocationControlAG,
    directorParty: directorPartyAI,
    reserveFundCode: reserveFundCodeAJ,
    booking2026Valid,
    booking2026ErrorCode,
    booking2026RawAn: rawBooking2026AN === '' || rawBooking2026AN === null || rawBooking2026AN === undefined ? '' : String(rawBooking2026AN).trim(),
    booking2026RawAo: rawBooking2026AO === '' || rawBooking2026AO === null || rawBooking2026AO === undefined ? '' : String(rawBooking2026AO).trim(),
    booking2026Classification,
    isBooking2026,
    isPureBooking2026,
    isMixedBooking2026,
    booking2026Flag: isPureBooking2026,
    booking2026AmountVnd,
    allocatable2027Vnd,
    booking2026OrderRef,
    booking2026Note,
    booking2026Reason,
    booking2026EditedFromSheet: r.booking2026EditedFromSheet === true,
    singleCodeImplicit: Boolean(allocParse?.singleCodeImplicit),
    allocErrorCode: allocParse && !allocParse.ok ? (allocParse.errorCode || '') : '',
    parsedOrderCodes: allocParse?.ok ? allocParse.allocations.map((a) => a.orderCode) : [],
    rowColorState,
    rowColorHex,
    autoReceiptIssued: false
  };
}

async function processReconcile2027V23Domain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher }) {
  // Always assert workbookId is not a forbidden template sheet (reconcile 2027 live sheet requires env.RECONCILE_2027_SHEET_ID match)
  assertNotForbiddenTemplateSheet(workbookId, env);

  const rows = Array.isArray(body.rows) ? body.rows : [];
  const explicitErrorRows = Array.isArray(body.errorRows) ? body.errorRows : [];
  const forceUpsert = body?.forceUpsert === true || body?.meta?.forceUpsert === true;
  const nowIso = new Date().toISOString();
  const defaultTab = body?.meta?.sheetTab || body?.meta?.tabName || body?.sheetTab || body?.tabName || '';
  const defaultSource = body?.meta?.sourceGroup || body?.sourceGroup || '';

  const occurrenceCounters = new Map();
  const seenCanonicalLocks = new Set();
  const validTxs = [];
  const rejectedRows = [];
  const reviewQueueItems = [];
  const tabRowCounts = {
    COMPANY_BANK: 0,
    PL_ACCOUNT: 0,
    NTS_ACCOUNT: 0,
    OTHER_SOURCE: 0
  };
  let offsetRowsCount = 0;
  let officeIncomeCount = 0;
  let normalizedLegacyDirectorCategoryCount = 0;
  let suggestionOnlySkippedAutoIssueCount = 0;

  const pushBridgeReviewItem = (rawRow, idx, errorCode, extra = {}) => {
    const rObj = rawRow && typeof rawRow === 'object' ? rawRow : {};
    const tabMeta = resolveReconcile2027BridgeTab(
      rObj.sourceTabGid ?? rObj.gid ?? rObj.sheetTab ?? rObj.tabName ?? rObj.sourceTab ?? rObj.sourceGroup ?? defaultTab ?? defaultSource
    );
    const isPl = tabMeta?.columnLayout === 'PL';
    const sourceGroup = tabMeta?.id || 'COMPANY_BANK';
    const sheetTab = tabMeta?.sheetTab || sanitizeOpsText(rObj.sheetTab || defaultTab || 'TK công ty', 80);
    const sheetRowIndex = Math.max(0, Math.floor(Number(rObj.sheetRowIndex ?? rObj.rowIndex ?? (idx + 2)) || (idx + 2)));
    const bankPayerName = sanitizeOpsText(
      isPl
        ? (rObj.O ?? rObj.colO ?? rObj.bankPayerName ?? rObj.partnerName ?? '')
        : (rObj.H ?? rObj.colH ?? rObj.bankPayerName ?? rObj.partnerName ?? ''),
      160
    );
    const rawTxRef = sanitizeOpsText(rObj.bankTxRef || rObj.txRef || '', 120);
    const itemId = cleanOpsDocId(
      `rec27_bridge_err_${dataEnv}_${sourceGroup}_r${sheetRowIndex}_${normalizeReconcileTxRef(rawTxRef) || idx}`,
      96
    );
    reviewQueueItems.push({
      itemId,
      dataEnv,
      status: 'pending',
      sourceType: 'reconcile_2027_v23_bridge',
      sourceWorkbookId: workbookId,
      sheetTab,
      sourceGroup,
      sheetRowIndex,
      txDate: extra.txDate || '',
      rawDate: sanitizeOpsText(rObj.rawDate ?? rObj.txDate ?? rObj.date ?? '', 64),
      txRef: rawTxRef,
      bankTxRef: rawTxRef,
      direction: extra.direction || sanitizeOpsText(rObj.direction || '', 16),
      amount: Math.max(0, Math.round(Number(extra.amount ?? rObj.amountVnd ?? rObj.amount ?? rObj.credit ?? rObj.debit) || 0)),
      bankPayerName,
      description: sanitizeOpsText(rObj.description || rObj.memo || '', 500),
      confirmedCodeCell: sanitizeOpsText(rObj.confirmedCode || rObj.L || rObj.W || '', 200),
      booking2026Flag: rObj.AN ?? rObj.colAN ?? rObj.booking2026Flag ?? '',
      booking2026AmountVnd: rObj.AO ?? rObj.colAO ?? rObj.booking2026AmountVnd ?? '',
      errorCode,
      reason: errorCode,
      rowColorState: errorCode === 'MISSING_TX_REF' || errorCode === 'MISSING_TX_DATE' ? 'white' : 'red',
      createdAt: nowIso,
      updatedAt: nowIso
    });
  };

  rows.forEach((rawRow, idx) => {
    const parsed = parseReconcile2027V23BridgeRow(rawRow, { sheetTab: defaultTab, sourceGroup: defaultSource, dataEnv });
    if (!parsed.ok) {
      rejectedRows.push({ index: idx, error: parsed.error });
      if (parsed.error !== 'INVALID_RECONCILE_2027_TAB') {
        const vCheck = validateReconcile2027Row(rawRow, rawRow?.sheetTab || defaultTab || 'TK công ty', { dataEnv });
        const queueCode = vCheck.errors?.[0]?.upperCode || parsed.error;
        pushBridgeReviewItem(rawRow, idx, queueCode);
      }
      return;
    }

    // M03 Year-2027 Guard: non-2027 rows are routed into ops_reconcile_review_queue instead of posting as 2027 bank_transactions!
    if (parsed.wrongYearNot2027 && body?.allowNon2027 !== true) {
      rejectedRows.push({ index: idx, error: 'WRONG_YEAR_NOT_2027' });
      pushBridgeReviewItem(rawRow, idx, 'WRONG_YEAR_NOT_2027', {
        txDate: parsed.txDate,
        direction: parsed.direction,
        amount: parsed.amount
      });
      return;
    }

    // KT37.05: Invalid Booking 2026 AN:AO combination or Reserve Fund conflict -> route to review queue (0 silent drop!)
    if (!parsed.booking2026Valid) {
      rejectedRows.push({ index: idx, error: parsed.booking2026ErrorCode || 'INVALID_BOOKING2026' });
      pushBridgeReviewItem(rawRow, idx, parsed.booking2026ErrorCode || 'INVALID_BOOKING2026', {
        txDate: parsed.txDate,
        direction: parsed.direction,
        amount: parsed.amount
      });
      return;
    }

    // Intra-batch duplicate CanonicalTxLockId guard
    if (parsed.canonicalTxLockId && seenCanonicalLocks.has(parsed.canonicalTxLockId)) {
      rejectedRows.push({ index: idx, error: 'DUPLICATE_TX_REF' });
      pushBridgeReviewItem(rawRow, idx, 'DUPLICATE_TX_REF', {
        txDate: parsed.txDate,
        direction: parsed.direction,
        amount: parsed.amount
      });
      return;
    }
    if (parsed.canonicalTxLockId) seenCanonicalLocks.add(parsed.canonicalTxLockId);

    if (parsed.legacyDirectorLabelNormalized) normalizedLegacyDirectorCategoryCount += 1;
    if (parsed.suggestionOnlyNoConfirm) suggestionOnlySkippedAutoIssueCount += 1;
    if (parsed.isOfficeIncome) officeIncomeCount += 1;

    if (parsed.isSupplierFundOffset) {
      offsetRowsCount += 1;
    } else if (Object.prototype.hasOwnProperty.call(tabRowCounts, parsed.bankTabSourceGroup)) {
      tabRowCounts[parsed.bankTabSourceGroup] += 1;
    }

    const orderKey = parsed.parsedOrderCodes.join('+') || 'NONE';
    const occBase = `reconcile_2027_v23:${parsed.bankTabSourceGroup}:${parsed.txDate}:${parsed.direction}:${parsed.amount}:${orderKey}`;
    const occIdx = occurrenceCounters.get(occBase) || 0;
    occurrenceCounters.set(occBase, occIdx + 1);

    const fps = buildCanonicalTxFingerprints({
      bankTxRef: parsed.bankTxRef,
      sourceType: `reconcile_2027_v23_${parsed.bankTabSourceGroup.toLowerCase()}`,
      txDate: parsed.txDate,
      direction: parsed.direction,
      debitVnd: parsed.debitVnd,
      creditVnd: parsed.creditVnd,
      amount: parsed.amount,
      ...(parsed.isSupplierFundTopup ? {
        isSupplierFundTopup: true,
        supplierTopupCode: parsed.supplierTopupCode,
        supplierTopupKey: parsed.supplierTopupKey,
        supplierTopupLabel: parsed.supplierTopupLabel,
        suggestedCategory30Id: parsed.suggestedCategory30Id,
        suggestedCategory30Label: parsed.suggestedCategory30Label
      } : {}),
      orderCode: orderKey === 'NONE' ? '' : orderKey
    }, occIdx);

    const rawId = cleanOpsDocId(
      rawRow?.txId || rawRow?.canonicalCode || `${dataEnv}_r27_${parsed.bankTabSourceGroup}_${parsed.sheetRowIndex || (idx + 2)}_${fps.tier1RefKey || fps.tier2BatchKey}`,
      96
    );

    const txFingerprint = fps.tier1RefKey || fps.tier2BatchKey;

    // Bridge ingest NEVER auto-issues PT/PC vouchers from M/Q/X (or unconfirmed cells) — stays strictly unallocated for Accountant confirmation
    validTxs.push({
      txId: rawId,
      dataEnv,
      sourceType: 'reconcile_2027_v23',
      sourceWorkbookId: workbookId,
      sheetTab: parsed.sheetTab,
      sourceTabGid: parsed.sourceTabGid,
      sheetRowIndex: parsed.sheetRowIndex,
      sourceConfirmColumn: parsed.sourceConfirmColumn,
      sourceSuggestColumn: parsed.sourceSuggestColumn,
      partnerCol: parsed.partnerCol,
      bankPayerName: parsed.bankPayerName,
      payerName: parsed.bankPayerName,
      postingDate: parsed.postingDate,
      categoryCol: parsed.categoryCol,
      voucherCodeCol: parsed.voucherCodeCol,
      voucherStatusCol: parsed.voucherStatusCol,
      txFingerprint,
      canonicalTxLockId: parsed.canonicalTxLockId,
      matchedPcCode: parsed.matchedPcCode,
      accountGroup: parsed.effectiveSourceGroup,
      fundAccountGroup: parsed.effectiveSourceGroup,
      effectiveSourceGroup: parsed.effectiveSourceGroup,
      bankTabSourceGroup: parsed.bankTabSourceGroup,
      isSupplierFundOffset: parsed.isSupplierFundOffset,
      txDate: parsed.txDate,
      direction: parsed.direction,
      debitVnd: parsed.debitVnd,
      creditVnd: parsed.creditVnd,
      amount: parsed.amount,
      ...(parsed.isSupplierFundTopup ? {
        isSupplierFundTopup: true,
        supplierTopupCode: parsed.supplierTopupCode,
        supplierTopupKey: parsed.supplierTopupKey,
        supplierTopupLabel: parsed.supplierTopupLabel,
        suggestedCategory30Id: parsed.suggestedCategory30Id,
        suggestedCategory30Label: parsed.suggestedCategory30Label
      } : {}),
      bankTxRef: parsed.bankTxRef,
      txRef: parsed.txRefNormalized || parsed.bankTxRef,
      bankAccount: parsed.bankAccount,
      description: parsed.description,
      confirmedCodeCell: parsed.confirmedCodeCell,
      suggestedCodeReadOnly: parsed.suggestedCodeReadOnly,
      webVoucherCode: parsed.webVoucherCode,
      webSyncStatus: parsed.webSyncStatus,
      orderCode: parsed.parsedOrderCodes[0] || '',
      candidateOrderCodes: parsed.parsedOrderCodes,
      category30Id: parsed.category30Id,
      category30Label: parsed.category30Label,
      businessCategory: parsed.businessCategory,
      isOfficeIncome: parsed.isOfficeIncome,
      officeBranchCode: parsed.officeBranchCode,
      branchCode: parsed.branchCode,
      ...(parsed.branchCode ? { branch: parsed.branchCode } : {}),
      lastSyncedSheetCategory: parsed.category30Label || parsed.rawCategory30 || '',
      categorySyncStatus: 'synced',
      categoryDirectionValid: parsed.categoryDirectionValid,
      categoryErrorCode: parsed.categoryErrorCode,
      note: parsed.note,
      reviewStatusAF: parsed.reviewStatusAF,
      allocationControlAG: parsed.allocationControlAG,
      directorParty: parsed.directorParty,
      reserveFundCode: parsed.reserveFundCode,
      booking2026Classification: parsed.booking2026Classification,
      isBooking2026: parsed.isBooking2026,
      isPureBooking2026: parsed.isPureBooking2026,
      isMixedBooking2026: parsed.isMixedBooking2026,
      booking2026AmountVnd: parsed.booking2026AmountVnd,
      allocatable2027Vnd: parsed.allocatable2027Vnd,
      ...(parsed.isPureBooking2026 ? { bookingYear: 2026 } : {}),
      booking2026OrderRef: parsed.booking2026OrderRef,
      booking2026Note: parsed.booking2026Note,
      booking2026Reason: parsed.booking2026Reason,
      booking2026Version: 0,
      booking2026UpdatedBy: 'gas_bridge',
      booking2026UpdatedAt: nowIso,
      booking2026History: [],
      booking2026SyncState: 'SYNCED',
      booking2026RawAn: parsed.booking2026RawAn,
      booking2026RawAo: parsed.booking2026RawAo,
      booking2026EditedFromSheet: parsed.booking2026EditedFromSheet === true,
      rowColorState: parsed.rowColorState,
      fingerprints: fps,
      allocatedAmount: 0,
      remainingAmount: parsed.isPureBooking2026 ? 0 : parsed.allocatable2027Vnd,
      unallocatedAmount: parsed.isPureBooking2026 ? 0 : parsed.allocatable2027Vnd,
      status: parsed.isPureBooking2026 ? 'classified_booking_2026' : 'unallocated',
      autoReceiptIssued: false,
      createdAt: nowIso,
      updatedAt: nowIso
    });
  });

  // Forward explicit errorRows sent by GAS directly into ops_reconcile_review_queue (0 silent drop!)
  explicitErrorRows.forEach((errRow, idx) => {
    const code = sanitizeOpsText(errRow?.errorCode || errRow?.reason || 'INCOMPLETE_STATEMENT_ROW', 64).toUpperCase();
    pushBridgeReviewItem(errRow, rows.length + idx, code);
  });

  // Check shared CanonicalTxLockId in ops_reconcile_locks so bridge NEVER duplicates or clobbers already-issued PT/PC
  // AND reuses the exact same bank_transactions txId when updating PTC or Booking 2026 rows 2-way!
  let skippedExistingLockCount = 0;
  const lockIdsToCheck = Array.from(new Set(validTxs.map((t) => t.canonicalTxLockId).filter(Boolean)));
  const existingLockSet = new Set();
  const reusableTxIdByLock = new Map();
  const reusablePtcNoByLock = new Map();
  const lockDataById = new Map();
  const final2027LockTxIds = new Set();
  if (lockIdsToCheck.length > 0) {
    const lockDocNames = lockIdsToCheck.map((id) => fsDocName(env, 'ops_reconcile_locks', id));
    const lockSnaps = await fsBatchGetDocs(env, saToken, lockDocNames, null, fetcher).catch(() => new Map());
    for (let i = 0; i < lockIdsToCheck.length; i += 1) {
      const snap = lockSnaps.get(lockDocNames[i]);
      if (snap?.exists && snap.data) {
        lockDataById.set(lockIdsToCheck[i], snap.data);
        const lType = String(snap.data.voucherType || '').trim().toUpperCase();
        const lVoucherNo = String(snap.data.voucherNo || snap.data.ptcVoucherNo || '').trim().toUpperCase();
        const isFinal2027Voucher = lType !== 'PTC'
          && lType !== 'PENDING_RECEIPT'
          && lType !== 'BOOKING_2026'
          && Boolean(lVoucherNo)
          && !lVoucherNo.startsWith('PTC');
        if (isFinal2027Voucher) {
          existingLockSet.add(lockIdsToCheck[i]);
        } else {
          if (snap.data.txId) {
            reusableTxIdByLock.set(lockIdsToCheck[i], cleanOpsDocId(snap.data.txId, 96));
          }
          if (lVoucherNo.startsWith('PTC')) {
            reusablePtcNoByLock.set(lockIdsToCheck[i], lVoucherNo);
          }
        }
      }
    }
  }
  const txsToWrite = [];
  for (const txItem of validTxs) {
    const lockDoc = txItem.canonicalTxLockId ? lockDataById.get(txItem.canonicalTxLockId) : null;
    if (txItem.canonicalTxLockId && existingLockSet.has(txItem.canonicalTxLockId)) {
      const allowMixed2026SheetSync = Boolean(
        txItem.booking2026EditedFromSheet === true
        || txItem.isBooking2026 === true
        || lockDoc?.booking2026Classification === 'MIXED_2026_2027'
        || Number(lockDoc?.booking2026AmountVnd || 0) > 0
      );
      if (!allowMixed2026SheetSync || !lockDoc?.txId) {
        skippedExistingLockCount += 1;
        continue;
      }
      const reusedId = cleanOpsDocId(lockDoc.txId, 96);
      txItem.txId = reusedId;
      final2027LockTxIds.add(reusedId);
    } else if (txItem.canonicalTxLockId && reusableTxIdByLock.has(txItem.canonicalTxLockId)) {
      txItem.txId = reusableTxIdByLock.get(txItem.canonicalTxLockId);
    }
    txsToWrite.push(txItem);
  }

  // KT37.05 / v6.11.97: 2-Way Booking 2026 (Sheet AN:AO <-> Web):
  // - Only flag CONFLICT_PENDING_VERIFY when existing.booking2026SyncState === 'PENDING_SHEET_WRITEBACK'
  //   OR when Sheet tries to mark PURE_2026 on a tx with existing 2027 PT/PC allocations (or shrinks allocatable below allocated).
  // - When existing.booking2026SyncState === 'SYNCED', accept Sheet->Web updates cleanly AND close/reopen linked PTC docs in VOUCHERS_CASH!
  let booking2026ConflictCount = 0;
  let booking2026PureCount = 0;
  let booking2026MixedCount = 0;
  let booking2026UpdatedPtcCount = 0;
  const ptcUpdatesToWrite = [];
  const lockUpdatesToWrite = [];
  const pendingPtcSyncTargets = [];
  if (txsToWrite.length > 0) {
    const existingTxDocNames = txsToWrite.map((t) => fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, t.txId));
    const existingTxSnaps = await fsBatchGetDocs(env, saToken, existingTxDocNames, null, fetcher).catch(() => new Map());
    for (let i = 0; i < txsToWrite.length; i += 1) {
      const incoming = txsToWrite[i];
      const snap = existingTxSnaps.get(existingTxDocNames[i]);
      const existing = snap?.exists && snap.data ? snap.data : null;
      const lockDoc = incoming.canonicalTxLockId ? lockDataById.get(incoming.canonicalTxLockId) : null;
      if (existing) {
        const existingVersion = Math.max(0, Math.floor(Number(existing.booking2026Version) || 0));
        const existingSyncState = String(existing.booking2026SyncState || 'SYNCED').trim().toUpperCase();
        const existingClass = existing.booking2026Classification
          || (existing.isPureBooking2026 === true
            ? 'PURE_2026'
            : (existing.isMixedBooking2026 === true ? 'MIXED_2026_2027' : 'NONE_2027'));
        const existingB26Amt = existingClass === 'PURE_2026'
          ? Math.max(0, Math.round(Number(existing.amount ?? incoming.amount) || 0))
          : (existingClass === 'MIXED_2026_2027' ? Math.max(0, Math.round(Number(existing.booking2026AmountVnd) || 0)) : 0);
        const existingAlloc = Math.max(0, Math.round(Number(existing.allocatedAmount) || 0));
        const existingLinkedVouchers = Array.isArray(existing.linkedVoucherNos) ? existing.linkedVoucherNos : [];
        const existingHasFinal2027Voucher = Boolean(
          existingAlloc > 0
          || final2027LockTxIds.has(incoming.txId)
          || /^(?:PT|PC)\d/i.test(String(existing.linkedVoucherNo || '').trim())
          || existingLinkedVouchers.some((v) => /^(?:PT|PC)\d/i.test(String(v || '').trim()))
        );
        const disagrees = existingClass !== incoming.booking2026Classification
          || (existingClass === 'MIXED_2026_2027' && existingB26Amt !== incoming.booking2026AmountVnd);
        const violates2027Vouchers = Boolean(
          (incoming.isPureBooking2026 && existingHasFinal2027Voucher)
          || (incoming.isMixedBooking2026 && incoming.allocatable2027Vnd < existingAlloc)
        );
        const isPendingWritebackConflict = Boolean(
          existingVersion > 0
          && disagrees
          && existingSyncState === 'PENDING_SHEET_WRITEBACK'
        );

        if (isPendingWritebackConflict || violates2027Vouchers) {
          const preservedAllocatable = existingClass === 'PURE_2026'
            ? 0
            : (existingClass === 'MIXED_2026_2027' ? Math.max(0, incoming.amount - existingB26Amt) : incoming.amount);
          const mixedRem = computeMixedBooking2026Remaining({
            txAmountVnd: incoming.amount,
            allocated2027Vnd: existingAlloc,
            booking2026AmountVnd: existingB26Amt
          });
          booking2026ConflictCount += 1;
          const conflictReason = violates2027Vouchers ? 'BOOKING_2026_HAS_2027_VOUCHERS' : 'BOOKING_2026_CONFLICT';
          const conflictQueueId = cleanOpsDocId(
            `rec27_b26_conflict_${dataEnv}_${incoming.bankTabSourceGroup}_r${incoming.sheetRowIndex}_${incoming.txId}`,
            96
          );
          reviewQueueItems.push({
            itemId: conflictQueueId,
            dataEnv,
            status: 'pending',
            sourceType: 'reconcile_2027_v23_bridge',
            sourceWorkbookId: workbookId,
            sheetTab: incoming.sheetTab,
            sourceGroup: incoming.bankTabSourceGroup,
            sheetRowIndex: incoming.sheetRowIndex,
            txId: incoming.txId,
            txDate: incoming.txDate,
            txRef: incoming.bankTxRef,
            bankTxRef: incoming.bankTxRef,
            direction: incoming.direction,
            amount: incoming.amount,
            errorCode: conflictReason,
            reason: conflictReason,
            webBooking2026Classification: existingClass,
            webBooking2026AmountVnd: existingB26Amt,
            webBooking2026Version: existingVersion,
            sheetBooking2026Classification: incoming.booking2026Classification,
            sheetBooking2026AmountVnd: incoming.booking2026AmountVnd,
            rowColorState: 'red',
            createdAt: nowIso,
            updatedAt: nowIso
          });
          txsToWrite[i] = {
            ...existing,
            ...incoming,
            createdAt: existing.createdAt || incoming.createdAt,
            canonicalTxCode: existing.canonicalTxCode || incoming.canonicalTxCode,
            linkedPtcVoucherNo: existing.linkedPtcVoucherNo || incoming.linkedPtcVoucherNo || '',
            linkedVoucherNo: existing.linkedVoucherNo || incoming.linkedVoucherNo || '',
            linkedVoucherNos: existingLinkedVouchers.length ? existingLinkedVouchers : (incoming.linkedVoucherNos || []),
            allocatedOrderCodes: Array.isArray(existing.allocatedOrderCodes) ? existing.allocatedOrderCodes : (incoming.allocatedOrderCodes || []),
            allocatedAmount: existingAlloc,
            remainingAmount: existingClass === 'PURE_2026' ? 0 : mixedRem.remainingAmount,
            unallocatedAmount: existingClass === 'PURE_2026' ? 0 : mixedRem.remainingAmount,
            status: existingClass === 'PURE_2026'
              ? 'classified_booking_2026'
              : (mixedRem.remainingAmount === 0 && existingAlloc > 0 ? 'allocated' : (existingAlloc > 0 ? 'partial' : (existing.status || 'unallocated'))),
            rowColorState: existingClass === 'PURE_2026' ? 'booking_2026' : incoming.rowColorState,
            booking2026Classification: existingClass,
            isBooking2026: existingClass === 'PURE_2026' || existingClass === 'MIXED_2026_2027',
            isPureBooking2026: existingClass === 'PURE_2026',
            isMixedBooking2026: existingClass === 'MIXED_2026_2027',
            booking2026AmountVnd: existingB26Amt,
            allocatable2027Vnd: preservedAllocatable,
            bookingYear: existingClass === 'PURE_2026' ? 2026 : null,
            booking2026OrderRef: existing.booking2026OrderRef || incoming.booking2026OrderRef || '',
            booking2026Note: existing.booking2026Note || incoming.booking2026Note || '',
            booking2026Reason: existing.booking2026Reason || incoming.booking2026Reason || '',
            booking2026Version: existingVersion,
            booking2026UpdatedBy: existing.booking2026UpdatedBy || incoming.booking2026UpdatedBy,
            booking2026UpdatedAt: existing.booking2026UpdatedAt || nowIso,
            booking2026History: Array.isArray(existing.booking2026History) ? existing.booking2026History : [],
            booking2026SyncState: 'CONFLICT_PENDING_VERIFY',
            booking2026SheetSnapshot: {
              classification: incoming.booking2026Classification,
              amountVnd: incoming.booking2026AmountVnd,
              rawAn: incoming.booking2026RawAn,
              rawAo: incoming.booking2026RawAo,
              detectedAt: nowIso
            }
          };
        } else {
          // SYNCED (or first-time) Sheet->Web 2-way update accepted! Preserve existing allocations/vouchers/history.
          const mixedRem = computeMixedBooking2026Remaining({
            txAmountVnd: incoming.amount,
            allocated2027Vnd: existingAlloc,
            booking2026AmountVnd: incoming.booking2026AmountVnd
          });
          const nextRemaining = incoming.isPureBooking2026 ? 0 : mixedRem.remainingAmount;
          const nextVersion = disagrees ? existingVersion + 1 : existingVersion;
          const prevHistory = Array.isArray(existing.booking2026History) ? existing.booking2026History : [];
          const nextHistory = disagrees
            ? [
                ...prevHistory,
                {
                  version: nextVersion,
                  from: existingClass,
                  to: incoming.booking2026Classification,
                  fromAmountVnd: existingB26Amt,
                  toAmountVnd: incoming.booking2026AmountVnd,
                  orderRef: incoming.isBooking2026 ? (incoming.booking2026OrderRef || existing.booking2026OrderRef || '') : '',
                  note: incoming.booking2026Note || existing.booking2026Note || '',
                  reason: 'Đồng bộ 2 chiều từ Sheet AN:AO',
                  updatedBy: 'gas_bridge',
                  updatedAt: nowIso
                }
              ]
            : prevHistory;
          const candidatePtcNos = Array.from(new Set([
            existing.linkedPtcVoucherNo,
            String(existing.linkedVoucherNo || '').toUpperCase().startsWith('PTC') ? existing.linkedVoucherNo : '',
            ...existingLinkedVouchers.filter((v) => String(v || '').toUpperCase().startsWith('PTC')),
            incoming.canonicalTxLockId ? reusablePtcNoByLock.get(incoming.canonicalTxLockId) : ''
          ].map((x) => cleanOpsDocId(String(x || '').trim().toUpperCase(), 64)).filter(Boolean)));
          const nextStatus = incoming.isPureBooking2026
            ? 'classified_booking_2026'
            : (existingAlloc > 0 && nextRemaining === 0
              ? 'allocated'
              : (existingAlloc > 0
                ? 'partial'
                : (candidatePtcNos.length > 0 ? 'pending_ptc' : 'unallocated')));

          txsToWrite[i] = {
            ...existing,
            ...incoming,
            createdAt: existing.createdAt || incoming.createdAt,
            canonicalTxCode: existing.canonicalTxCode || incoming.canonicalTxCode,
            linkedPtcVoucherNo: existing.linkedPtcVoucherNo || incoming.linkedPtcVoucherNo || '',
            linkedVoucherNo: existing.linkedVoucherNo || incoming.linkedVoucherNo || '',
            linkedVoucherNos: existingLinkedVouchers.length ? existingLinkedVouchers : (incoming.linkedVoucherNos || []),
            allocatedOrderCodes: Array.isArray(existing.allocatedOrderCodes) ? existing.allocatedOrderCodes : (incoming.allocatedOrderCodes || []),
            autoReceiptIssued: existing.autoReceiptIssued === true,
            allocatedAmount: existingAlloc,
            remainingAmount: nextRemaining,
            unallocatedAmount: nextRemaining,
            status: nextStatus,
            rowColorState: incoming.isPureBooking2026
              ? 'booking_2026'
              : (nextStatus === 'allocated' ? 'green' : incoming.rowColorState),
            bookingYear: incoming.isPureBooking2026 ? 2026 : null,
            booking2026OrderRef: incoming.isBooking2026 ? (incoming.booking2026OrderRef || existing.booking2026OrderRef || '') : '',
            booking2026Note: incoming.booking2026Note || existing.booking2026Note || '',
            booking2026Reason: disagrees ? 'Đồng bộ 2 chiều từ Sheet AN:AO' : (existing.booking2026Reason || incoming.booking2026Reason || ''),
            booking2026Version: nextVersion,
            booking2026UpdatedBy: disagrees ? 'gas_bridge' : (existing.booking2026UpdatedBy || 'gas_bridge'),
            booking2026UpdatedAt: disagrees ? nowIso : (existing.booking2026UpdatedAt || nowIso),
            booking2026History: nextHistory,
            booking2026SyncState: 'SYNCED'
          };
          if (candidatePtcNos.length > 0) {
            pendingPtcSyncTargets.push({
              txDoc: txsToWrite[i],
              ptcNos: candidatePtcNos,
              existingAlloc
            });
          }
          if (incoming.canonicalTxLockId && lockDoc) {
            const lVoucherNo = String(lockDoc.voucherNo || lockDoc.ptcVoucherNo || '').trim().toUpperCase();
            const isFinalVoucherLock = final2027LockTxIds.has(incoming.txId)
              || (Boolean(lVoucherNo) && !lVoucherNo.startsWith('PTC') && String(lockDoc.voucherType || '').toUpperCase() !== 'BOOKING_2026');
            lockUpdatesToWrite.push({
              col: 'ops_reconcile_locks',
              id: incoming.canonicalTxLockId,
              data: {
                ...lockDoc,
                txId: incoming.txId,
                ...(!isFinalVoucherLock ? {
                  voucherType: incoming.isPureBooking2026
                    ? 'BOOKING_2026'
                    : (candidatePtcNos.length > 0 ? 'PTC' : (lockDoc.voucherType === 'BOOKING_2026' ? '' : (lockDoc.voucherType || '')))
                } : {}),
                booking2026Classification: incoming.booking2026Classification,
                isBooking2026: incoming.isBooking2026,
                isPureBooking2026: incoming.isPureBooking2026,
                isMixedBooking2026: incoming.isMixedBooking2026,
                booking2026AmountVnd: incoming.booking2026AmountVnd,
                allocatable2027Vnd: incoming.allocatable2027Vnd,
                updatedAt: nowIso
              }
            });
          }
        }
      } else if (incoming.canonicalTxLockId && reusablePtcNoByLock.has(incoming.canonicalTxLockId)) {
        pendingPtcSyncTargets.push({
          txDoc: txsToWrite[i],
          ptcNos: [reusablePtcNoByLock.get(incoming.canonicalTxLockId)],
          existingAlloc: 0
        });
      }
      if (txsToWrite[i].isPureBooking2026) booking2026PureCount += 1;
      else if (txsToWrite[i].isMixedBooking2026) booking2026MixedCount += 1;
    }

    // Synchronize linked PTC docs in VOUCHERS_CASH (close when PURE_2026, safely reopen/adjust when MIXED or NONE_2027)
    if (pendingPtcSyncTargets.length > 0) {
      const allPtcNos = Array.from(new Set(pendingPtcSyncTargets.flatMap((t) => t.ptcNos)));
      const ptcDocNames = allPtcNos.map((no) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
      const ptcSnaps = await fsBatchGetDocs(env, saToken, ptcDocNames, null, fetcher).catch(() => new Map());
      for (const target of pendingPtcSyncTargets) {
        const txDoc = target.txDoc;
        const txAmount = Math.max(0, Math.round(Number(txDoc.amount) || 0));
        const isOut = String(txDoc.direction || '').toUpperCase() === 'OUT';
        for (const pNo of target.ptcNos) {
          const pSnap = ptcSnaps.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, pNo));
          if (!pSnap?.exists || !pSnap.data) continue;
          const pDoc = pSnap.data;
          const pStatus = String(pDoc.status || '').trim().toLowerCase();
          if (pStatus !== 'pending' && pStatus !== 'classified_booking_2026') continue;

          if (txDoc.isPureBooking2026) {
            ptcUpdatesToWrite.push({
              col: OPS_COLLECTIONS.VOUCHERS_CASH,
              id: pNo,
              data: {
                ...pDoc,
                status: 'classified_booking_2026',
                booking2026Classification: 'PURE_2026',
                isBooking2026: true,
                isPureBooking2026: true,
                isMixedBooking2026: false,
                booking2026AmountVnd: txAmount,
                allocatable2027Vnd: 0,
                bookingYear: 2026,
                remainingAmount: 0,
                booking2026UpdatedBy: 'gas_bridge',
                booking2026UpdatedAt: nowIso,
                updatedAt: nowIso
              }
            });
            booking2026UpdatedPtcCount += 1;
          } else if (txDoc.isMixedBooking2026) {
            const nextPtcRem2027 = Math.max(0, txDoc.allocatable2027Vnd - target.existingAlloc);
            ptcUpdatesToWrite.push({
              col: OPS_COLLECTIONS.VOUCHERS_CASH,
              id: pNo,
              data: {
                ...pDoc,
                status: 'pending',
                booking2026Classification: 'MIXED_2026_2027',
                isBooking2026: true,
                isPureBooking2026: false,
                isMixedBooking2026: true,
                booking2026AmountVnd: txDoc.booking2026AmountVnd,
                allocatable2027Vnd: txDoc.allocatable2027Vnd,
                bookingYear: null,
                amount: txAmount,
                remainingAmount: nextPtcRem2027,
                signedAmount: isOut ? -nextPtcRem2027 : nextPtcRem2027,
                booking2026UpdatedBy: 'gas_bridge',
                booking2026UpdatedAt: nowIso,
                updatedAt: nowIso
              }
            });
            booking2026UpdatedPtcCount += 1;
          } else if (pStatus === 'classified_booking_2026' || pDoc.isBooking2026 === true || Number(pDoc.booking2026AmountVnd || 0) > 0) {
            const restoredRem = Math.max(0, txAmount - target.existingAlloc);
            ptcUpdatesToWrite.push({
              col: OPS_COLLECTIONS.VOUCHERS_CASH,
              id: pNo,
              data: {
                ...pDoc,
                status: 'pending',
                booking2026Classification: 'NONE_2027',
                isBooking2026: false,
                isPureBooking2026: false,
                isMixedBooking2026: false,
                booking2026AmountVnd: 0,
                allocatable2027Vnd: txAmount,
                bookingYear: null,
                amount: txAmount,
                remainingAmount: restoredRem,
                signedAmount: isOut ? -restoredRem : restoredRem,
                booking2026OrderRef: '',
                booking2026Reason: 'Mở lại từ Sheet AN:AO (bỏ đánh dấu 2026)',
                booking2026UpdatedBy: 'gas_bridge',
                booking2026UpdatedAt: nowIso,
                updatedAt: nowIso
              }
            });
            booking2026UpdatedPtcCount += 1;
          }
        }
      }
    }
  }

  const wipeCheck = await checkZeroWipeGuard({
    env,
    saToken,
    domain: 'reconcile_2027_v23',
    incomingValidCount: validTxs.length + reviewQueueItems.length,
    forceAllowShrink: forceAllowShrink || forceUpsert,
    fetcher
  });
  if (wipeCheck.blocked) {
    return { status: 409, payload: { ok: false, error: 'ABORT_SUSPECTED_WIPE', domain: 'reconcile_2027_v23', ...wipeCheck } };
  }

  const writeOps = [
    ...txsToWrite.map((item) => ({ col: OPS_COLLECTIONS.BANK_TRANSACTIONS, id: item.txId, data: item })),
    ...ptcUpdatesToWrite,
    ...lockUpdatesToWrite,
    ...reviewQueueItems.map((item) => ({ col: OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, id: item.itemId, data: item }))
  ];
  const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
  for (let i = 0; i < writeOps.length; i += chunkLimit) {
    const chunk = writeOps.slice(i, i + chunkLimit);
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
    domain: 'reconcile_2027_v23',
    workbookId,
    validCount: validTxs.length + reviewQueueItems.length,
    nonce,
    detail: {
      txCount: txsToWrite.length,
      queuedReviewCount: reviewQueueItems.length,
      skippedExistingLockCount,
      rejectedCount: rejectedRows.length,
      tabRowCounts,
      offsetRowsCount,
      officeIncomeCount,
      normalizedLegacyDirectorCategoryCount,
      suggestionOnlySkippedAutoIssueCount,
      booking2026PureCount,
      booking2026MixedCount,
      booking2026ConflictCount,
      booking2026UpdatedPtcCount,
      autoIssuedVouchersCount: 0
    },
    dataEnv,
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'reconcile_2027_v23',
      workbookId,
      dataEnv,
      txCount: txsToWrite.length,
      queuedReviewCount: reviewQueueItems.length,
      skippedExistingLockCount,
      rejectedCount: rejectedRows.length,
      rejectedRows: rejectedRows.slice(0, 100),
      tabRowCounts,
      offsetRowsCount,
      officeIncomeCount,
      normalizedLegacyDirectorCategoryCount,
      suggestionOnlySkippedAutoIssueCount,
      booking2026PureCount,
      booking2026MixedCount,
      booking2026ConflictCount,
      booking2026UpdatedPtcCount,
      autoIssuedVouchersCount: 0,
      direct4TabsOnly: true,
      dependsOnLegacySummaryTabs: false,
      previousRowCount: wipeCheck.previousRowCount
    }
  };
}

const FORBIDDEN_STAFF_ROW_KEY_TOKENS = Object.freeze([
  'commissionrulecolf',
  'cachtinhhoahong',
  'commissionrule',
  'commissionformula',
  'commissioncolf',
  'hoahong',
  'colf',
  'cccd',
  'cmnd',
  'idcardnumber',
  'personalphone',
  'salary',
  'bankaccountnumber',
  'sensitivenotes',
  'thongtinpii',
  'personaladdress',
  'dateofbirth'
]);

const FORBIDDEN_STAFF_HEADER_SUBSTRINGS = Object.freeze([
  'cach tinh hoa hong',
  'hoa hong',
  'commissionrulecolf',
  'cachtinhhoahong',
  'cccd',
  'cmnd',
  'so tai khoan',
  'tai khoan ngan hang',
  'ngay sinh',
  'dia chi thuong tru',
  'luong co ban',
  'muc luong'
]);

function isForbiddenStaffTabName(rawName) {
  const f = foldVi(rawName || '').replace(/\s+/g, ' ');
  if (!f) return false;
  return f === 'thong tin' || f.includes('cach tinh hoa hong') || f.includes('hoa hong');
}

export function detectForbiddenStaffPayload(body) {
  if (!body || typeof body !== 'object') return null;

  const tabCandidates = [
    ['sheetName', body.sheetName],
    ['tabName', body.tabName],
    ['sourceTab', body.sourceTab],
    ['meta.sheetName', body.meta?.sheetName],
    ['meta.tabName', body.meta?.tabName],
    ['meta.sourceTab', body.meta?.sourceTab]
  ];
  for (const [field, val] of tabCandidates) {
    if (isForbiddenStaffTabName(val)) {
      return { reason: 'FORBIDDEN_STAFF_TAB', field, value: sanitizeOpsText(val, 80) };
    }
  }

  if (Array.isArray(body.headers)) {
    for (const h of body.headers) {
      const f = foldVi(h || '').replace(/\s+/g, ' ');
      if (FORBIDDEN_STAFF_HEADER_SUBSTRINGS.some((tok) => f.includes(tok))) {
        return { reason: 'FORBIDDEN_STAFF_HEADER', field: 'headers', value: sanitizeOpsText(h, 80) };
      }
    }
  }

  const checkObjKeys = (obj, prefix) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    for (const key of Object.keys(obj)) {
      if (prefix === 'meta' && (key === 'excludedCommissionColF' || key === 'excludedTabs')) continue;
      const normKey = foldVi(key).replace(/[^a-z0-9]/g, '');
      if (FORBIDDEN_STAFF_ROW_KEY_TOKENS.includes(normKey)) {
        return { reason: 'FORBIDDEN_STAFF_FIELD', field: `${prefix}.${key}`, value: key };
      }
      if ((normKey === 'tabname' || normKey === 'sheetname' || normKey === 'sourcetab') && isForbiddenStaffTabName(obj[key])) {
        return { reason: 'FORBIDDEN_STAFF_TAB', field: `${prefix}.${key}`, value: sanitizeOpsText(obj[key], 80) };
      }
    }
    return null;
  };

  const topHit = checkObjKeys(body, 'body');
  if (topHit) return topHit;
  const metaHit = checkObjKeys(body.meta, 'meta');
  if (metaHit) return metaHit;

  const rows = Array.isArray(body.rows) ? body.rows : [];
  for (let i = 0; i < rows.length; i++) {
    const rowHit = checkObjKeys(rows[i], `rows[${i}]`);
    if (rowHit) return rowHit;
  }
  return null;
}

const PHAN_QUYEN_GROUP_COL_SET = new Set(PHAN_QUYEN_GROUP_COLS.map((g) => g.col));
const PHAN_QUYEN_DETAIL_COL_MAP = new Map(PHAN_QUYEN_DETAIL_FLAGS.map((d) => [d.col, d]));
const PHAN_QUYEN_DETAIL_KEY_MAP = new Map(PHAN_QUYEN_DETAIL_FLAGS.map((d) => [d.key.toLowerCase(), d]));

function colIndexToLetter(idx) {
  let n = Math.floor(Number(idx) || 0);
  if (n < 0) return '';
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function parseOptionalSheetBool(val) {
  if (val === true) return true;
  if (val === false) return false;
  if (val === null || val === undefined || val === '') return undefined;
  const s = foldVi(val);
  if (['true', '1', 'yes', 'x', 'co'].includes(s)) return true;
  if (['false', '0', 'no', 'khong'].includes(s)) return false;
  return undefined;
}

function isHistoricalStableKey(key) {
  return /^HIST:/i.test(String(key || '').trim());
}

/**
 * Enforces single source tab `PHÂN QUYỀN` (gid=2026122219) for staff_roster_staging.
 * Rejects legacy / vertical / hidden tabs with 400 LEGACY_STAFF_TAB_DISABLED while
 * remaining backward-compatible when both sourceTabGid and sourceTabName are omitted.
 */
export function validatePhanQuyenSourceTab(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const meta = b.meta && typeof b.meta === 'object' ? b.meta : {};
  const rawGid = b.sourceTabGid ?? b.tabGid ?? b.gid ?? meta.sourceTabGid ?? meta.tabGid ?? meta.gid;
  const rawName = b.sourceTabName ?? b.tabName ?? b.sheetName ?? b.sourceTab
    ?? meta.sourceTabName ?? meta.tabName ?? meta.sheetName ?? meta.sourceTab;

  const gidStr = rawGid !== undefined && rawGid !== null ? String(rawGid).trim() : '';
  const nameStr = rawName !== undefined && rawName !== null ? sanitizeOpsText(rawName, 120) : '';

  if (!gidStr && !nameStr) {
    return { ok: true, omitted: true, sourceTabGid: PHAN_QUYEN_TAB_GID, sourceTabName: PHAN_QUYEN_TAB_NAME };
  }

  if (gidStr && gidStr !== PHAN_QUYEN_TAB_GID) {
    return {
      ok: false,
      error: 'LEGACY_STAFF_TAB_DISABLED',
      message: `Chỉ chấp nhận nguồn duy nhất tab ${PHAN_QUYEN_TAB_NAME} (gid=${PHAN_QUYEN_TAB_GID}); các tab cũ/dọc/ẩn đã khóa.`,
      expectedTabGid: PHAN_QUYEN_TAB_GID,
      expectedTabName: PHAN_QUYEN_TAB_NAME,
      receivedTabGid: gidStr,
      receivedTabName: nameStr
    };
  }

  if (nameStr) {
    const folded = foldVi(nameStr).replace(/\s+/g, ' ');
    if (folded !== foldVi(PHAN_QUYEN_TAB_NAME)) {
      return {
        ok: false,
        error: 'LEGACY_STAFF_TAB_DISABLED',
        message: `Tab nguồn "${nameStr}" đã ngừng dùng; chỉ chấp nhận tab chuẩn ${PHAN_QUYEN_TAB_NAME} (gid=${PHAN_QUYEN_TAB_GID}).`,
        expectedTabGid: PHAN_QUYEN_TAB_GID,
        expectedTabName: PHAN_QUYEN_TAB_NAME,
        receivedTabGid: gidStr,
        receivedTabName: nameStr
      };
    }
  }

  return {
    ok: true,
    omitted: false,
    sourceTabGid: gidStr || PHAN_QUYEN_TAB_GID,
    sourceTabName: nameStr || PHAN_QUYEN_TAB_NAME
  };
}

function mapPhanQuyenHeaderToField(headerText, colLetter) {
  const f = foldVi(headerText || '').replace(/[^a-z0-9]+/g, ' ').trim();
  const upperCol = String(colLetter || '').toUpperCase();

  // Exact column-letter group & detail flags take highest precision
  if (PHAN_QUYEN_GROUP_COL_SET.has(upperCol)) return { kind: 'group', col: upperCol };
  if (PHAN_QUYEN_DETAIL_COL_MAP.has(upperCol)) return { kind: 'detail', col: upperCol, def: PHAN_QUYEN_DETAIL_COL_MAP.get(upperCol) };
  if (upperCol === 'R' || f === 'r' || f.includes('chot quyen') || f === 'approvedr') return { kind: 'field', field: 'approvedR' };
  if (upperCol === 'AK' || f === 'ak' || f.includes('stable key') || f.includes('khoa on dinh') || f.includes('ma khoa')) return { kind: 'field', field: 'stableKey' };

  // Header-name matching for flexible A:BJ column resolution
  if (f === 'ma nv' || f === 'ma nhan vien' || f === 'staffid' || upperCol === 'B') return { kind: 'field', field: 'staffId' };
  if (f === 'ho ten' || f === 'ho va ten' || f === 'fullname' || f === 'name' || upperCol === 'C') return { kind: 'field', field: 'fullName' };
  if (f === 'van phong' || f === 'chi nhanh' || f === 'branch' || f === 'branchcode' || upperCol === 'D') return { kind: 'field', field: 'branch' };
  if (f === 'trang thai' || f === 'status' || upperCol === 'E') return { kind: 'field', field: 'status' };
  if (f.includes('chuc vu') || f === 'title' || f === 'position') return { kind: 'field', field: 'title' };
  if (f.includes('vai tro') || f === 'role' || f === 'staffrole') return { kind: 'field', field: 'role' };
  if (f.includes('email cong viec') || f.includes('email cong ty') || f === 'workemail' || f === 'companyemail') return { kind: 'field', field: 'workEmail' };
  if (f.includes('email dang nhap') || f === 'loginemail' || f === 'email') return { kind: 'field', field: 'email' };
  if (f.includes('sdt cong viec') || f.includes('dien thoai cong viec') || f === 'workphone' || f === 'companyphone') return { kind: 'field', field: 'workPhone' };
  if (f.includes('zalo cong viec') || f === 'workzalo' || f === 'companyzalo') return { kind: 'field', field: 'workZalo' };
  if (f.includes('ma gioi thieu') || f === 'referralcode' || f === 'staffcode') return { kind: 'field', field: 'referralCode' };
  if (f.includes('cho duyet vai tro') || f.includes('pending role') || f === 'pendingroleverification') return { kind: 'field', field: 'pendingRoleVerification' };

  const compact = f.replace(/\s+/g, '');
  if (PHAN_QUYEN_DETAIL_KEY_MAP.has(compact)) {
    const def = PHAN_QUYEN_DETAIL_KEY_MAP.get(compact);
    return { kind: 'detail', col: def.col, def };
  }
  return null;
}

/**
 * Parses and normalizes a 62-column horizontal PHÂN QUYỀN (A:BJ) row (object or array + headers)
 * using header name + column letter + stable key AK (preserving HIST:NV024:29), and evaluates
 * all 19 granular detail flags AL:BD via resolveEffectivePhanQuyenPermissions.
 */
export function parsePhanQuyenHorizontalRow(rawRow, { headers = null, rowNumber = 4 } = {}) {
  const groups = {};
  const detailFlags = {};
  const extracted = {};

  if (Array.isArray(rawRow)) {
    const hdrList = Array.isArray(headers) ? headers : [];
    const maxLen = Math.max(rawRow.length, hdrList.length);
    for (let i = 0; i < maxLen; i++) {
      const colLetter = colIndexToLetter(i);
      const val = rawRow[i];
      const mapped = mapPhanQuyenHeaderToField(hdrList[i] || '', colLetter);
      if (!mapped) continue;
      if (mapped.kind === 'group') {
        const b = parseOptionalSheetBool(val);
        if (b !== undefined) groups[mapped.col] = b;
      } else if (mapped.kind === 'detail') {
        const b = parseOptionalSheetBool(val);
        if (b !== undefined) detailFlags[mapped.col] = b;
      } else if (mapped.kind === 'field') {
        if (extracted[mapped.field] === undefined || extracted[mapped.field] === '') {
          extracted[mapped.field] = val;
        }
      }
    }
  } else if (rawRow && typeof rawRow === 'object') {
    Object.assign(extracted, rawRow);
    if (rawRow.groups && typeof rawRow.groups === 'object') {
      for (const [k, v] of Object.entries(rawRow.groups)) {
        const col = String(k || '').trim().toUpperCase();
        const b = parseOptionalSheetBool(v);
        if (PHAN_QUYEN_GROUP_COL_SET.has(col) && b !== undefined) groups[col] = b;
      }
    }
    if (rawRow.detailFlags && typeof rawRow.detailFlags === 'object') {
      for (const [k, v] of Object.entries(rawRow.detailFlags)) {
        const col = String(k || '').trim().toUpperCase();
        const b = parseOptionalSheetBool(v);
        if (b === undefined) continue;
        if (PHAN_QUYEN_DETAIL_COL_MAP.has(col)) {
          detailFlags[col] = b;
        } else {
          const byKey = PHAN_QUYEN_DETAIL_KEY_MAP.get(String(k || '').trim().toLowerCase());
          if (byKey) detailFlags[byKey.col] = b;
        }
      }
    }
    for (const [k, v] of Object.entries(rawRow)) {
      const upper = String(k || '').trim().toUpperCase();
      if (PHAN_QUYEN_GROUP_COL_SET.has(upper)) {
        const b = parseOptionalSheetBool(v);
        if (b !== undefined) groups[upper] = b;
      } else if (PHAN_QUYEN_DETAIL_COL_MAP.has(upper)) {
        const b = parseOptionalSheetBool(v);
        if (b !== undefined) detailFlags[upper] = b;
      } else if (upper.startsWith('COL_') && PHAN_QUYEN_GROUP_COL_SET.has(upper.slice(4))) {
        const b = parseOptionalSheetBool(v);
        if (b !== undefined) groups[upper.slice(4)] = b;
      } else if (upper.startsWith('COL_') && PHAN_QUYEN_DETAIL_COL_MAP.has(upper.slice(4))) {
        const b = parseOptionalSheetBool(v);
        if (b !== undefined) detailFlags[upper.slice(4)] = b;
      } else {
        const byKey = PHAN_QUYEN_DETAIL_KEY_MAP.get(String(k || '').trim().toLowerCase());
        if (byKey) {
          const b = parseOptionalSheetBool(v);
          if (b !== undefined) detailFlags[byKey.col] = b;
        } else {
          const mapped = mapPhanQuyenHeaderToField(k, '');
          if (mapped?.kind === 'field' && (extracted[mapped.field] === undefined || extracted[mapped.field] === '')) {
            extracted[mapped.field] = v;
          }
        }
      }
    }
  }

  const rawStaffId = sanitizeOpsText(extracted.staffId ?? extracted.maNv ?? extracted.maNV ?? extracted.B ?? '', 40);
  const canonicalStaffId = normalizeCanonicalStaffId(rawStaffId);
  const staffIdValid = isCanonicalStaffId(rawStaffId);
  const fullName = sanitizeOpsText(extracted.fullName ?? extracted.name ?? extracted.hoTen ?? extracted.C ?? '', 120);
  const loginEmail = normalizeEmail(extracted.email ?? extracted.loginEmail ?? '');
  const workEmail = normalizeEmail(extracted.workEmail ?? extracted.companyEmail ?? '');
  const primaryEmail = loginEmail || workEmail;
  const branchRaw = sanitizeOpsText(extracted.branch ?? extracted.office ?? extracted.branchCode ?? extracted.D ?? '', 60);
  const branchCode = formatCanonicalBranchCode(extracted.branchCode || branchRaw);
  const statusRaw = sanitizeOpsText(extracted.status ?? extracted.trangThai ?? extracted.E ?? 'ACTIVE', 40);
  const title = sanitizeOpsText(extracted.title ?? extracted.position ?? extracted.chucVu ?? '', 100);
  const role = sanitizeOpsText(extracted.role ?? extracted.staffRole ?? 'sales', 40).toLowerCase() || 'sales';
  const workPhone = sanitizeOpsText(extracted.workPhone ?? extracted.companyPhone ?? '', 40);
  const workZalo = sanitizeOpsText(extracted.workZalo ?? extracted.companyZalo ?? '', 60);
  const referralCode = sanitizeOpsText(extracted.referralCode ?? extracted.staffCode ?? '', 16).toUpperCase().replace(/[^A-Z0-9]/g, '');

  const rawStableKey = sanitizeOpsText(
    extracted.stableKey ?? extracted.colAK ?? extracted.AK ?? canonicalStaffId ?? rawStaffId,
    80
  );
  const stableKey = rawStableKey || canonicalStaffId || rawStaffId.toUpperCase() || primaryEmail;
  const isHistoricalKey = isHistoricalStableKey(stableKey);

  const rawApprovedR = extracted.approvedR !== undefined
    ? extracted.approvedR
    : (extracted.R !== undefined ? extracted.R : extracted.chotQuyen);
  const approvedRBool = parseOptionalSheetBool(rawApprovedR);
  const hasExplicitPhanQuyenCols = Object.keys(groups).length > 0
    || Object.keys(detailFlags).length > 0
    || rawApprovedR !== undefined
    || extracted.AK !== undefined
    || extracted.colAK !== undefined
    || extracted.stableKey !== undefined
    || extracted.pendingRoleVerification !== undefined;

  const permEval = resolveEffectivePhanQuyenPermissions({
    staffId: canonicalStaffId || rawStaffId,
    stableKey,
    email: primaryEmail,
    workEmail,
    status: statusRaw,
    approvedR: approvedRBool === true,
    pendingRoleVerification: parseOptionalSheetBool(extracted.pendingRoleVerification) === true,
    groups,
    detailFlags
  });

  // Safety guard: never allow non-@timestravel.vn email to hold canSendSupplierEmail
  if (!isTimesCompanyDomainEmail(primaryEmail)) {
    permEval.effective.canSendSupplierEmail = false;
  }

  return {
    rowNumber: Math.max(1, Math.floor(Number(extracted.sheetRowNumber ?? extracted.rowNumber ?? rowNumber) || 4)),
    staffId: canonicalStaffId || rawStaffId.toUpperCase(),
    rawStaffId,
    canonicalStaffId,
    staffIdValid,
    stableKey,
    isHistoricalKey,
    fullName,
    title,
    role,
    branch: branchRaw || branchCode,
    branchCode,
    email: primaryEmail,
    workEmail: workEmail || (isTimesCompanyDomainEmail(primaryEmail) ? primaryEmail : ''),
    workPhone,
    workZalo,
    referralCode,
    status: statusRaw.toUpperCase(),
    statusRaw,
    isWorking: permEval.isWorking,
    approvedR: permEval.isApprovedR,
    isPendingRole: permEval.isPendingRole,
    hasExplicitPhanQuyenCols,
    groups,
    detailFlags,
    effectivePermissions: permEval.effective,
    explicitFalseKeys: permEval.explicitFalseKeys
  };
}

/**
 * Clean 6-field Work Directory builder for File Chuẩn > THÔNG TIN LIÊN HỆ (gid=2026072701).
 * Includes ONLY active (ĐANG LÀM) non-historical staff with strictly 6 fields:
 * name, title, branch, workEmail, workPhone, workZalo.
 * Preserves top hotline/Zalo block metadata and strips permissions, salary, personal login emails & PII.
 */
export function buildWorkDirectorySnapshot(staffRows = [], options = {}) {
  const list = Array.isArray(staffRows) ? staffRows : [];
  const entries = [];
  let excludedInactiveCount = 0;

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const stableKey = String(raw.stableKey || raw.AK || raw.colAK || '').trim();
    if (isHistoricalStableKey(stableKey) || raw.isHistoricalKey === true || raw.loginLocked === true) {
      excludedInactiveCount += 1;
      continue;
    }
    const clean = buildCleanWorkDirectoryEntry(raw);
    if (!clean) {
      excludedInactiveCount += 1;
      continue;
    }
    // Strictly enforce exact 6-field whitelist (0 PII, 0 permissions, 0 salary, 0 personal login email)
    const strictEntry = {};
    for (const field of PHAN_QUYEN_WORK_DIRECTORY_FIELDS) {
      strictEntry[field] = clean[field] || '';
    }
    if (!strictEntry.name && !strictEntry.workEmail && !strictEntry.workPhone) continue;
    entries.push(strictEntry);
  }

  const topBlockIn = options?.topHotlineBlock && typeof options.topHotlineBlock === 'object'
    ? options.topHotlineBlock
    : {};
  const topHotlineBlock = {
    preserveTopBlock: true,
    startRow: Math.max(2, Math.floor(Number(topBlockIn.startRow) || 6)),
    hotlineLabel: sanitizeOpsText(topBlockIn.hotlineLabel || 'Hotline & Zalo CSKH Times Travel (giữ nguyên đầu bảng)', 160),
    hotlines: Array.isArray(topBlockIn.hotlines)
      ? topBlockIn.hotlines.map((x) => sanitizeOpsText(x, 80)).filter(Boolean)
      : [],
    officialZalo: sanitizeOpsText(topBlockIn.officialZalo || '', 120)
  };

  return {
    ok: true,
    targetTabGid: FILE_CHUAN_CONTACT_TAB_GID,
    targetTabName: FILE_CHUAN_CONTACT_TAB_NAME,
    fields: [...PHAN_QUYEN_WORK_DIRECTORY_FIELDS],
    preserveTopHotlineBlock: true,
    topHotlineBlock,
    activeCount: entries.length,
    excludedInactiveCount,
    entries,
    generatedAt: new Date().toISOString()
  };
}

async function processStaffRosterStagingDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher }) {
  // 1. Hard-block PII tab "THÔNG TIN" and Col F commission ("Cách tính hoa hồng" / commissionRuleColF / cachTinhHoaHong)
  const forbiddenHit = detectForbiddenStaffPayload(body);
  if (forbiddenHit) {
    return {
      status: 403,
      payload: {
        ok: false,
        error: 'FORBIDDEN_STAFF_PII_OR_COMMISSION_PAYLOAD',
        domain: 'staff_roster_staging',
        ...forbiddenHit
      }
    };
  }

  // 1b. Enforce single source tab PHÂN QUYỀN (gid=2026122219); reject legacy/vertical/hidden tabs
  const sourceTabCheck = validatePhanQuyenSourceTab(body);
  if (!sourceTabCheck.ok) {
    return {
      status: 400,
      payload: {
        ok: false,
        domain: 'staff_roster_staging',
        ...sourceTabCheck
      }
    };
  }

  const rows = Array.isArray(body.rows) ? body.rows : [];
  const headers = Array.isArray(body.headers) ? body.headers : null;

  // 2. Fail-Closed HTTP 413 if row count exceeds 1000 (NEVER silently slice/truncate!)
  if (rows.length > MAX_STAFF_ROSTER_STAGING_ROWS) {
    return {
      status: 413,
      payload: {
        ok: false,
        error: 'STAFF_ROSTER_TOO_LARGE',
        domain: 'staff_roster_staging',
        maxRows: MAX_STAFF_ROSTER_STAGING_ROWS,
        actualRows: rows.length
      }
    };
  }

  const staged = [];
  const missingStaffIdRows = [];
  const invalidStaffIdRows = [];
  const validStaffIdCounts = new Map();

  let currentSectionBranch = null;
  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    if (!r || (typeof r !== 'object' && !Array.isArray(r))) continue;
    const secHdr = detectOfficeSectionHeader(r);
    if (secHdr) {
      currentSectionBranch = secHdr;
      continue;
    }
    const parsed = parsePhanQuyenHorizontalRow(r, { headers, rowNumber: idx + 4 });
    if (!parsed.fullName && !parsed.email && !parsed.rawStaffId && !parsed.isHistoricalKey) continue;
    if (!parsed.branchCode && currentSectionBranch?.branchCode) {
      parsed.branchCode = currentSectionBranch.branchCode;
      parsed.branch = currentSectionBranch.branchLabel;
    }

    const reconcileReasons = [];

    if (!parsed.isHistoricalKey) {
      if (!parsed.rawStaffId) {
        reconcileReasons.push('MISSING_STAFF_ID');
        missingStaffIdRows.push({
          rowNumber: parsed.rowNumber,
          staffId: '',
          fullName: parsed.fullName,
          email: parsed.email,
          reason: 'MISSING_STAFF_ID'
        });
      } else if (!parsed.staffIdValid) {
        reconcileReasons.push('INVALID_STAFF_ID_FORMAT');
        invalidStaffIdRows.push({
          rowNumber: parsed.rowNumber,
          staffId: parsed.rawStaffId,
          fullName: parsed.fullName,
          email: parsed.email,
          reason: 'INVALID_STAFF_ID_FORMAT'
        });
      } else {
        validStaffIdCounts.set(parsed.canonicalStaffId, (validStaffIdCounts.get(parsed.canonicalStaffId) || 0) + 1);
      }
    }

    staged.push({
      rowNumber: parsed.rowNumber,
      staffId: parsed.staffId,
      rawStaffId: parsed.rawStaffId,
      staffIdValid: parsed.isHistoricalKey ? true : parsed.staffIdValid,
      stableKey: parsed.stableKey,
      isHistoricalKey: parsed.isHistoricalKey,
      isDuplicateStaffId: false,
      needsReconcile: reconcileReasons.length > 0,
      reconcileReasons,
      fullName: parsed.fullName,
      title: parsed.title,
      email: parsed.email,
      workEmail: parsed.workEmail,
      workPhone: parsed.workPhone,
      workZalo: parsed.workZalo,
      referralCode: parsed.referralCode,
      branchCode: parsed.branchCode,
      branch: parsed.branch,
      role: parsed.role,
      status: parsed.status,
      isWorking: parsed.isWorking,
      approvedR: parsed.approvedR,
      isPendingRole: parsed.isPendingRole,
      groups: parsed.groups,
      detailFlags: parsed.detailFlags,
      effectivePermissions: parsed.effectivePermissions,
      explicitFalseKeys: parsed.explicitFalseKeys
    });
  }

  if (staged.length > MAX_STAFF_ROSTER_STAGING_ROWS) {
    return {
      status: 413,
      payload: {
        ok: false,
        error: 'STAFF_ROSTER_TOO_LARGE',
        domain: 'staff_roster_staging',
        maxRows: MAX_STAFF_ROSTER_STAGING_ROWS,
        actualRows: staged.length
      }
    };
  }

  // Second pass: mark duplicate canonical staffIds across active (non-HIST) rows in the batch
  const duplicateStaffIdRows = [];
  for (const item of staged) {
    if (!item.isHistoricalKey && item.staffIdValid && (validStaffIdCounts.get(item.staffId) || 0) > 1) {
      item.isDuplicateStaffId = true;
      item.needsReconcile = true;
      if (!item.reconcileReasons.includes('DUPLICATE_STAFF_ID')) {
        item.reconcileReasons.push('DUPLICATE_STAFF_ID');
      }
      duplicateStaffIdRows.push({
        rowNumber: item.rowNumber,
        staffId: item.staffId,
        fullName: item.fullName,
        email: item.email,
        reason: 'DUPLICATE_STAFF_ID'
      });
    }
  }

  const validStaffIdCount = staged.filter((item) => item.staffIdValid && !item.isDuplicateStaffId).length;
  const reconcileRequiredCount = staged.filter((item) => item.needsReconcile).length;
  const pendingRoleCount = staged.filter((item) => !item.isHistoricalKey && item.isPendingRole).length;
  const verifiedActiveCount = staged.filter((item) => !item.isHistoricalKey && item.isWorking && item.approvedR).length;
  const departedCount = staged.filter((item) => !item.isWorking || item.isHistoricalKey).length;
  const historicalKeyCount = staged.filter((item) => item.isHistoricalKey).length;

  // 3. Zero-Wipe guard on empty / structurally invalid payloads (keeps last good snapshot intact!)
  const wipeCheck = await checkZeroWipeGuard({
    env,
    saToken,
    domain: 'staff_roster_staging',
    incomingValidCount: validStaffIdCount,
    forceAllowShrink,
    fetcher
  });
  if (staged.length === 0) {
    if (wipeCheck.previousRowCount > 0 && !forceAllowShrink) {
      return {
        status: 409,
        payload: {
          ok: false,
          error: 'ABORT_SUSPECTED_WIPE',
          domain: 'staff_roster_staging',
          preservedExisting: true,
          ...wipeCheck
        }
      };
    }
    if (rows.length > 0) {
      return {
        status: 400,
        payload: {
          ok: false,
          error: 'INVALID_STAFF_ROSTER_STRUCTURE',
          domain: 'staff_roster_staging',
          preservedExisting: true,
          actualRows: rows.length
        }
      };
    }
    return {
      status: 200,
      payload: {
        ok: true,
        domain: 'staff_roster_staging',
        workbookId,
        sourceTabGid: sourceTabCheck.sourceTabGid,
        sourceTabName: sourceTabCheck.sourceTabName,
        stagedCount: 0,
        validStaffIdCount: 0,
        preservedExisting: true,
        strictRequireStaffId: true,
        requiresAdmin4BucketApproval: true,
        previousRowCount: wipeCheck.previousRowCount
      }
    };
  }
  if (wipeCheck.blocked) {
    return {
      status: 409,
      payload: {
        ok: false,
        error: 'ABORT_SUSPECTED_WIPE',
        domain: 'staff_roster_staging',
        preservedExisting: true,
        invalidStaffIdRows,
        duplicateStaffIdRows,
        missingStaffIdRows,
        ...wipeCheck
      }
    };
  }

  const nowIso = new Date().toISOString();
  const workDirectorySnapshot = buildWorkDirectorySnapshot(staged, {
    topHotlineBlock: body?.meta?.topHotlineBlock
  });

  // Strictly stage for Admin 4-bucket approval (<= 1000 rows, ZERO silent truncation); NEVER mutate portal_admins directly
  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'staff_roster_staging', {
      dataEnv,
      workbookId,
      sourceTabGid: sourceTabCheck.sourceTabGid,
      sourceTabName: sourceTabCheck.sourceTabName,
      schemaVersion: 'phan_quyen_62col_a_bj',
      rowCount: staged.length,
      validStaffIdCount,
      reconcileRequiredCount,
      verifiedActiveCount,
      pendingRoleCount,
      departedCount,
      historicalKeyCount,
      strictRequireStaffId: true,
      staffIdPattern: STAFF_ID_CANONICAL_RE.source,
      invalidStaffIdRows,
      duplicateStaffIdRows,
      missingStaffIdRows,
      excludedTabs: ['THÔNG TIN', 'Cách tính hoa hồng'],
      excludedCommissionColF: true,
      rows: staged,
      workDirectoryMeta: {
        targetTabGid: workDirectorySnapshot.targetTabGid,
        targetTabName: workDirectorySnapshot.targetTabName,
        activeCount: workDirectorySnapshot.activeCount,
        excludedInactiveCount: workDirectorySnapshot.excludedInactiveCount
      },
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
    validCount: validStaffIdCount,
    nonce,
    detail: {
      sourceTabGid: sourceTabCheck.sourceTabGid,
      sourceTabName: sourceTabCheck.sourceTabName,
      stagedCount: staged.length,
      validStaffIdCount,
      reconcileRequiredCount,
      verifiedActiveCount,
      pendingRoleCount,
      departedCount,
      historicalKeyCount,
      invalidStaffIdCount: invalidStaffIdRows.length,
      duplicateStaffIdCount: duplicateStaffIdRows.length,
      missingStaffIdCount: missingStaffIdRows.length
    },
    dataEnv,
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'staff_roster_staging',
      workbookId,
      sourceTabGid: sourceTabCheck.sourceTabGid,
      sourceTabName: sourceTabCheck.sourceTabName,
      schemaVersion: 'phan_quyen_62col_a_bj',
      stagedCount: staged.length,
      validStaffIdCount,
      reconcileRequiredCount,
      verifiedActiveCount,
      pendingRoleCount,
      departedCount,
      historicalKeyCount,
      strictRequireStaffId: true,
      maxRows: MAX_STAFF_ROSTER_STAGING_ROWS,
      invalidStaffIdRows,
      duplicateStaffIdRows,
      missingStaffIdRows,
      workDirectorySnapshot,
      requiresAdmin4BucketApproval: true,
      previousRowCount: wipeCheck.previousRowCount
    }
  };
}

async function processWorkDirectorySnapshotDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher }) {
  const inputRows = Array.isArray(body?.rows) && body.rows.length > 0 ? body.rows : null;
  let sourceStaff = inputRows;
  if (!sourceStaff) {
    const docs = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_PROFILES,
      { pageSize: 250, maxDocs: 2000, maxPages: 12 },
      fetcher
    ).catch(() => []);
    sourceStaff = (Array.isArray(docs) ? docs : [])
      .map((d) => ({ staffId: d?.id || d?.data?.staffId || '', ...(d?.data || {}) }))
      .filter((s) => (s.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv);
  }

  const snapshot = buildWorkDirectorySnapshot(sourceStaff, {
    topHotlineBlock: body?.meta?.topHotlineBlock || body?.topHotlineBlock
  });

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: 'bridge_cursor_work_directory_snapshot',
    domain: 'work_directory_snapshot',
    workbookId,
    validCount: snapshot.activeCount,
    nonce,
    detail: {
      targetTabGid: snapshot.targetTabGid,
      targetTabName: snapshot.targetTabName,
      activeCount: snapshot.activeCount,
      excludedInactiveCount: snapshot.excludedInactiveCount,
      preserveTopHotlineBlock: snapshot.preserveTopHotlineBlock
    },
    dataEnv,
    fetcher
  });

  return {
    status: 200,
    payload: {
      ...snapshot,
      domain: 'work_directory_snapshot',
      workbookId
    }
  };
}

async function processNguonHangLiveSyncDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher }) {
  if (dataEnv !== 'live') {
    return {
      status: 403,
      payload: {
        ok: false,
        error: 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED',
        domain: 'nguon_hang_live_sync',
        dataEnv,
        message: 'Chặn cứng đồng bộ ngược Nguồn hàng từ môi trường Pilot/nháp sang Sheet thật.'
      }
    };
  }

  const supplierDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  );
  const suppliers = (Array.isArray(supplierDocs) ? supplierDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));

  const built = buildNguonHangLiveSyncPayload({
    dataEnv: 'live',
    suppliers,
    catalogByFacilityId: body?.meta?.catalogByFacilityId || body?.catalogByFacilityId || null,
    catalogHotels: body?.meta?.catalogHotels || body?.catalogHotels || null,
    nowIso: body?.meta?.nowIso || ''
  });
  if (!built.ok) {
    return {
      status: built.status,
      payload: {
        ...built,
        domain: 'nguon_hang_live_sync',
        workbookId
      }
    };
  }

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: 'bridge_cursor_nguon_hang_live_sync',
    domain: 'nguon_hang_live_sync',
    workbookId,
    validCount: built.totalSuppliers,
    nonce,
    detail: {
      writeMode: built.writeMode,
      protectedColU: true,
      targetTabs: NGUON_HANG_LIVE_SYNC_SPEC.tabs,
      ksToanQuocCount: built.tabs['KS TOÀN QUỐC'].rowCount,
      commitVoucherTopCount: built.tabs['COMMIT - VOUCHER - TOP ACCOUNT'].rowCount
    },
    dataEnv: 'live',
    fetcher
  });

  return {
    status: 200,
    payload: {
      ...built,
      domain: 'nguon_hang_live_sync',
      workbookId
    }
  };
}

async function processUnpricedSuppliersSheetDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher }) {
  if (dataEnv !== 'live') {
    return {
      status: 403,
      payload: {
        ok: false,
        error: 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED',
        domain: 'unpriced_suppliers_sheet',
        dataEnv,
        message: 'Chặn cứng đồng bộ tab NCC CHƯA CÓ GIÁ từ môi trường Pilot/nháp.'
      }
    };
  }

  const supplierDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  );
  const suppliers = (Array.isArray(supplierDocs) ? supplierDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));

  const built = buildUnpricedSuppliersSheetPayload({
    dataEnv: 'live',
    suppliers,
    catalogByFacilityId: body?.meta?.catalogByFacilityId || body?.catalogByFacilityId || null,
    catalogHotels: body?.meta?.catalogHotels || body?.catalogHotels || null,
    existingUnpricedRows: Array.isArray(body?.rows) ? body.rows : [],
    nowIso: body?.meta?.nowIso || ''
  });
  if (!built.ok) {
    return {
      status: built.status,
      payload: {
        ...built,
        domain: 'unpriced_suppliers_sheet',
        workbookId
      }
    };
  }

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: 'bridge_cursor_unpriced_suppliers_sheet',
    domain: 'unpriced_suppliers_sheet',
    workbookId,
    validCount: built.totalSuppliers,
    nonce,
    detail: {
      tabName: built.tabName,
      gid: built.gid,
      pendingCount: built.pendingCount,
      removedResolvedCount: built.removedResolvedCount,
      preservedHistoryCount: built.preservedHistoryCount
    },
    dataEnv: 'live',
    fetcher
  });

  return {
    status: 200,
    payload: {
      ...built,
      domain: 'unpriced_suppliers_sheet',
      workbookId
    }
  };
}

function supplierMatchesHiddenVisibility(supplier = {}, hiddenGidsSet = new Set(), hiddenFacIdsSet = new Set()) {
  const gid = String(supplier.gid ?? supplier.sheetGid ?? '').trim();
  if (gid && hiddenGidsSet.has(gid)) return true;
  const facId = cleanOpsDocId(supplier.facilityId || '', 96);
  const catId = cleanOpsDocId(supplier.catalogHotelId || '', 96);
  if (facId && hiddenFacIdsSet.has(facId)) return true;
  if (catId && hiddenFacIdsSet.has(catId)) return true;
  const candidates = [facId, catId].filter(Boolean);
  for (const idStr of candidates) {
    for (const hGid of hiddenGidsSet) {
      if (idStr === hGid || idStr.endsWith(`-${hGid}`) || idStr.endsWith(`_${hGid}`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * v6.8.37 (#3.6): Inbound catalog visibility sync from File Chuẩn.
 * - Filters active hidden price rows via filterActiveHiddenRowsExcludingGroups
 *   (collapsed '+' SunWorld rowGroups & personal filter views are NEVER marked hidden!)
 * - Updates portal_public/stamp hiddenTabGids + hiddenPriceRowsByGid
 * - Marks matching ops_suppliers catalogHidden: true while PRESERVING supplierCode, commit/allotment funds & history
 * - Invalidates Cloudflare Edge cache & global epoch immediately
 */
async function processCatalogVisibilitySyncDomain({ env, saToken, body, workbookId, nonce, dataEnv, edgeCache = null, fetcher }) {
  const nowIso = new Date().toISOString();
  const rawHiddenTabGids = Array.isArray(body?.hiddenTabGids) ? body.hiddenTabGids : [];
  const hiddenTabGids = Array.from(
    new Set(rawHiddenTabGids.map((g) => String(g ?? '').trim()).filter(Boolean))
  ).sort();
  const hiddenGidsSet = new Set(hiddenTabGids);

  const rawHiddenFacIds = Array.isArray(body?.hiddenFacilityIds) ? body.hiddenFacilityIds : [];
  const hiddenFacIdsSet = new Set(
    rawHiddenFacIds.map((f) => cleanOpsDocId(f || '', 96)).filter(Boolean)
  );

  const rawPriceRowsMap = (body?.hiddenPriceRowsByGid && typeof body.hiddenPriceRowsByGid === 'object')
    ? body.hiddenPriceRowsByGid
    : {};
  const hiddenPriceRowsAudit = {};
  const activeHiddenPriceRowsByGid = {};
  for (const [rawGid, cfg] of Object.entries(rawPriceRowsMap)) {
    const cleanGid = String(rawGid || '').trim();
    if (!cleanGid || !cfg || typeof cfg !== 'object') continue;
    const filtered = filterActiveHiddenRowsExcludingGroups(
      Array.isArray(cfg.rowMetadata) ? cfg.rowMetadata : [],
      Array.isArray(cfg.rowGroups) ? cfg.rowGroups : []
    );
    hiddenPriceRowsAudit[cleanGid] = filtered;
    activeHiddenPriceRowsByGid[cleanGid] = filtered.activeHiddenRows;
  }

  // 1. Update portal_public/stamp (preserving all existing fields)
  await runFirestoreTransaction(env, saToken, async (tx) => {
    const stampName = fsDocName(env, 'portal_public', 'stamp');
    const snapMap = await tx.batchGet([stampName]);
    const existing = snapMap.get(stampName)?.data || {};
    tx.set('portal_public', 'stamp', {
      ...existing,
      hiddenTabGids,
      hiddenPriceRowsByGid: activeHiddenPriceRowsByGid,
      visibilityUpdatedAt: nowIso,
      updatedAt: nowIso,
      publicHash: `vis_${Date.now()}`
    });
  }, { fetcher });

  // 2. Mark matching ops_suppliers with catalogHidden: true (and unhide restored tabs) WITHOUT deleting codes/funds/history
  const [supplierDocs, facilityDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
  ]);

  const existingFacilityIdSet = new Set(
    (Array.isArray(facilityDocs) ? facilityDocs : [])
      .map((d) => cleanOpsDocId(d?.id || d?.data?.facilityId || '', 96))
      .filter(Boolean)
  );

  const toUpdateSuppliers = [];
  const markedHiddenSupplierCodes = [];
  const unhiddenSupplierCodes = [];
  const reconcileUnhidden = body?.reconcileUnhidden !== false;

  for (const d of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
    const data = d?.data || {};
    if (data.isAliasRedirect === true) continue;
    const code = cleanOpsDocId(d?.id || data.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    const shouldHide = supplierMatchesHiddenVisibility(data, hiddenGidsSet, hiddenFacIdsSet);
    const currentlyHidden = data.catalogHidden === true;

    if (shouldHide) {
      markedHiddenSupplierCodes.push(code);
      if (!currentlyHidden) {
        toUpdateSuppliers.push({
          supplierCode: code,
          facilityId: cleanOpsDocId(data.facilityId || '', 96),
          catalogHidden: true
        });
      }
    } else if (currentlyHidden && reconcileUnhidden) {
      unhiddenSupplierCodes.push(code);
      toUpdateSuppliers.push({
        supplierCode: code,
        facilityId: cleanOpsDocId(data.facilityId || '', 96),
        catalogHidden: false
      });
    }
  }

  const chunkLimit = Math.min(85, Math.floor(BRIDGE_CHUNK_SIZE / 2)); // max 2 writes/supplier <= 170 writes/tx
  for (let i = 0; i < toUpdateSuppliers.length; i += chunkLimit) {
    const chunk = toUpdateSuppliers.slice(i, i + chunkLimit);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const item of chunk) {
        tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
          catalogHidden: item.catalogHidden,
          catalogHiddenAt: item.catalogHidden ? nowIso : '',
          catalogHiddenReason: item.catalogHidden ? 'SHEET_TAB_HIDDEN' : '',
          updatedAt: nowIso
        }, {
          updateMask: ['catalogHidden', 'catalogHiddenAt', 'catalogHiddenReason', 'updatedAt']
        });
        if (item.facilityId && existingFacilityIdSet.has(item.facilityId)) {
          tx.set(OPS_COLLECTIONS.FACILITIES, item.facilityId, {
            catalogHidden: item.catalogHidden,
            catalogHiddenAt: item.catalogHidden ? nowIso : '',
            updatedAt: nowIso
          }, {
            updateMask: ['catalogHidden', 'catalogHiddenAt', 'updatedAt']
          });
        }
      }
    }, { fetcher });
  }

  // 3. Trigger Edge cache invalidation immediately
  const invRes = await invalidateCatalogEdgeForVisibilitySync({
    env,
    edgeCache,
    nowMs: Date.now()
  });

  // 4. Save cursor & audit log
  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: 'bridge_cursor_catalog_visibility_sync',
    domain: 'catalog_visibility_sync',
    workbookId,
    validCount: hiddenTabGids.length,
    nonce,
    detail: {
      hiddenTabGidsCount: hiddenTabGids.length,
      markedHiddenCount: markedHiddenSupplierCodes.length,
      unhiddenCount: unhiddenSupplierCodes.length,
      priceRowGidsProcessed: Object.keys(hiddenPriceRowsAudit).length,
      edgeEpoch: invRes.edgeEpoch
    },
    dataEnv: dataEnv || 'shared',
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'catalog_visibility_sync',
      workbookId,
      hiddenTabGids,
      hiddenPriceRowsByGid: hiddenPriceRowsAudit,
      activeHiddenPriceRowsByGid,
      markedHiddenSupplierCodes,
      unhiddenSupplierCodes,
      markedHiddenCount: markedHiddenSupplierCodes.length,
      unhiddenCount: unhiddenSupplierCodes.length,
      preservedSupplierFundsAndHistory: true,
      edgeCacheInvalidated: true,
      edgeEpoch: invRes.edgeEpoch,
      clearedKeys: invRes.clearedKeys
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

  // 5b. Forbidden template sheet wall for reconcile_2027_v23 / reconcile_import
  if (domain === 'reconcile_2027_v23' || domain === 'reconcile_import') {
    try {
      assertNotForbiddenTemplateSheet(workbookId, env);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err?.message || 'FORBIDDEN_TEMPLATE_SHEET_WRITE',
          domain,
          workbookId,
          message: 'Bảng tính bị chặn bởi tường lửa mẫu gốc hoặc chưa khớp RECONCILE_2027_SHEET_ID.'
        },
        Number(err?.status) || 403,
        corsHeaders
      );
    }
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
    const allowlistMap = parseWorkbookAllowlist(env?.OPS_BRIDGE_WORKBOOK_ALLOWLIST, rawSysDoc?.data || null, env);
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
    if (domain !== 'work_directory_snapshot' && domain !== 'catalog_visibility_sync' && !Array.isArray(body.rows)) {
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
    } else if (domain === 'reconcile_2027_v23') {
      result = await processReconcile2027V23Domain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher });
    } else if (domain === 'nguon_hang_live_sync') {
      result = await processNguonHangLiveSyncDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher });
    } else if (domain === 'unpriced_suppliers_sheet') {
      result = await processUnpricedSuppliersSheetDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher });
    } else if (domain === 'work_directory_snapshot') {
      result = await processWorkDirectorySnapshotDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher });
    } else if (domain === 'catalog_visibility_sync') {
      result = await processCatalogVisibilitySyncDomain({
        env,
        saToken,
        body,
        workbookId,
        nonce,
        dataEnv,
        edgeCache: context.edgeCache || null,
        fetcher
      });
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
