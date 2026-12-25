/* Times Travel CTV v6.9.4 — Wave 0 CTV Request Environment Isolation & Zero-Leak Projection (T23-M06 + [6.1])
 * Single source of truth used across submit-ticket.js, ops-orders.js, loyalty-ledger.js, and quote-share.js.
 * Guarantees:
 *   1. Strict 2-way env normalization on shared collection `portal_support_requests`:
 *      legacy live docs without `dataEnv` ALWAYS normalize to 'live' (Pilot can NEVER read/claim live tickets).
 *   2. Whitelist-only CTV projection (`projectCtvSafeRequestRecord`) guarantees 0 bytes of `internalNotes`,
 *      `opsAudit`, NET cost, profit, or internal staff remarks ever leak to CTV endpoints.
 */

export const FORBIDDEN_CTV_INTERNAL_KEY_RE = /^(?:internal_?notes?|internal_?note|internal_?comments?|internal_?memo|ops_?audit|audit_?log|staff_?notes?|private_?notes?|net_?cost|total_?net|total_?payable|order_?profit|profit_?amount|expected_?profit|actual_?profit|commission|commission_?amount|supplier_?net|supplier_?cost|ctv_?base_?cost|margin_?amount)$/i;

export const ALLOWED_CTV_REQUEST_FIELDS = Object.freeze([
  'id',
  'requestId',
  'requestCode',
  'ticketCode',
  'ticketId',
  'orderCode',
  'quoteCode',
  'relatedOrderCode',
  'relatedQuoteCode',
  'requestType',
  'type',
  'category',
  'topic',
  'priority',
  'status',
  'statusLabel',
  'subject',
  'title',
  'hotelName',
  'hotelId',
  'serviceName',
  'roomName',
  'roomSummary',
  'checkIn',
  'checkOut',
  'useDate',
  'nights',
  'roomsCount',
  'paxSummary',
  'guestCount',
  'adults',
  'children',
  'infants',
  'ctvUid',
  'ctvEmail',
  'ctvName',
  'ctvPhone',
  'requesterName',
  'message',
  'description',
  'customerNote',
  'assignedSalesName',
  'assignedSalesId',
  'salesName',
  'salesReply',
  'latestReply',
  'latestReplyAt',
  'replyTemplateKey',
  'availabilityOutcome',
  'publicReplies',
  'messages',
  'replies',
  'timeline',
  'attachments',
  'channel',
  'source',
  'dataEnv',
  'createdAt',
  'updatedAt',
  'claimedAt',
  'resolvedAt',
  'respondedAt',
  'linkedOrderCode',
  'quotedTotal',
  'estimatedTotal'
]);

const ALLOWED_CTV_FIELD_SET = new Set(ALLOWED_CTV_REQUEST_FIELDS);

/**
 * Canonical data environment classifier for `portal_support_requests` (D5 / T23-M06):
 * Missing `dataEnv` defaults strictly to `'live'` so Pilot actions can NEVER mutate or view legacy Live tickets.
 */
export function normalizeSupportRequestEnv(doc) {
  if (!doc || typeof doc !== 'object') return 'live';
  const envVal = String(doc.dataEnv || '').trim().toLowerCase();
  if (envVal === 'pilot' || doc.isPilotTest === true) return 'pilot';
  return 'live';
}

export function isSupportRequestInEnv(doc, activeDataEnv = 'live') {
  const targetEnv = String(activeDataEnv || 'live').trim().toLowerCase() === 'pilot' ? 'pilot' : 'live';
  return normalizeSupportRequestEnv(doc) === targetEnv;
}

function sanitizeCtvNestedValue(val, depth = 0) {
  if (depth > 5) return null;
  if (val === null || val === undefined) return val;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val
      .filter((entry) => {
        if (!entry || typeof entry !== 'object') return true;
        // Strip internal-only message/timeline entries
        if (entry.isInternal === true || entry.internal === true || entry.visibility === 'internal' || entry.audience === 'internal') {
          return false;
        }
        const kind = String(entry.kind || entry.type || '').trim().toLowerCase();
        if (kind === 'internal_note' || kind === 'internal_comment' || kind === 'ops_audit') return false;
        return true;
      })
      .map((entry) => sanitizeCtvNestedValue(entry, depth + 1));
  }
  const clean = {};
  for (const [k, v] of Object.entries(val)) {
    if (FORBIDDEN_CTV_INTERNAL_KEY_RE.test(k)) continue;
    clean[k] = sanitizeCtvNestedValue(v, depth + 1);
  }
  return clean;
}

/**
 * Whitelist projection for CTV-facing request/booking/support records.
 * Strips 100% of `internalNotes`, `opsAudit`, NET/profit/commission fields and internal-only timeline items.
 */
export function projectCtvSafeRequestRecord(rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(rawDoc)) {
    if (FORBIDDEN_CTV_INTERNAL_KEY_RE.test(k)) continue;
    if (!ALLOWED_CTV_FIELD_SET.has(k)) continue;
    out[k] = sanitizeCtvNestedValue(v, 0);
  }
  return out;
}

/**
 * Utility for tests & runtime assertions: verifies serialized payload has 0 forbidden internal keys or note strings.
 */
export function hasForbiddenCtvInternalLeak(payload, forbiddenSnippets = []) {
  if (!payload || typeof payload !== 'object') return false;
  const text = JSON.stringify(payload);
  if (/"(?:internalNotes|internalNote|opsAudit|staffNotes|privateNotes|totalPayable|orderProfit|netCost)"\s*:/i.test(text)) {
    return true;
  }
  for (const snippet of (Array.isArray(forbiddenSnippets) ? forbiddenSnippets : [])) {
    const s = String(snippet || '').trim();
    if (s && text.includes(s)) return true;
  }
  return false;
}
