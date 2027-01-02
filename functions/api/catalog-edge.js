/**
 * Times Travel CTV v6.2 — High-Scale Edge Read-Through Cache Gateway (functions/api/catalog-edge.js)
 * Serves 2,000–20,000+ concurrent CTVs with 99.5%+ Cache HIT at Cloudflare Edge PoPs (15–40ms)
 * while reducing Firestore reads by >97% and keeping private data strictly behind Auth!
 *
 * Endpoints (GET /api/catalog-edge?type=... & POST /api/catalog-edge action=invalidate):
 *   - type=stamp         : Unified stamp { metaStamp, publicStamp, allotmentSync, allotmentVisCount } (TTL 5s, SWR 10s)
 *   - type=public_bundle : Design, deals, inventory, landtours, tickets, incentives (+ directory & allotment if authed)
 *   - type=index         : 321-hotel catalog index (STRICT Auth required, TTL 300s / 3600s when keyed by rev)
 *   - type=hotel_full    : Combined hotel detail + portal_media in 1 round-trip (STRICT Auth, TTL 3600s by hash)
 *   - POST invalidate    : Authenticated bridge webhook (HMAC-SHA256 X-TT-Signature or X-TT-Webhook-Key) for 0s sheet sync
 */
import {
  authenticateEdgeReader,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  readPilotPersonaHeader,
  sha256HexEdge,
  hmacSha256HexEdge,
  timingSafeEqualStr,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  buildAllotmentVisibilityDocId,
  resolveAllotmentVisibilityEntry,
  normalizeAllotmentOccasion,
  filterCtvSellableAllotment
} from '../../src/AllotmentEngine.js';
import {
  isStaffActiveForPublicDirectory,
  normalizeDirectoryStaffList
} from '../../src/utils/StaffDirectoryRules.js';
import { dedupeLandtoursById as baseDedupeLandtoursById } from '../../src/FirestoreCatalog.js';
import { isLandtourDiscontinued } from '../../src/utils/LandtourPricingSchema.js';
import {
  evaluateTicketRowAvailability,
  isTicketHeaderRowTitle,
  parseTicketValidityWindow,
  dedupeTicketNotesList
} from '../../src/utils/TicketCatalogNormalizer.js';

export { dedupeTicketNotesList };

/**
 * T23-M18 (v6.9.3): Consistent Landtour deduplication at Edge layer, backed by Wave 0
 * `FirestoreCatalog.dedupeLandtoursById`, while also preserving WebP cover/itinerary URLs & docSource.
 */
export function dedupeLandtoursById(list = []) {
  if (!Array.isArray(list)) return [];
  const winners = baseDedupeLandtoursById(list);
  const siblingsById = new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const rawId = String(raw.id || raw.tourId || '').trim().toLowerCase();
    if (!rawId) continue;
    if (!siblingsById.has(rawId)) siblingsById.set(rawId, []);
    siblingsById.get(rawId).push(raw);
  }
  return winners.map((w) => {
    const key = String(w?.id || w?.tourId || '').trim().toLowerCase();
    const sibs = key ? (siblingsById.get(key) || []) : [];
    const merged = { ...w };
    if (sibs.length > 1) {
      for (const s of sibs) {
        if (!merged.coverUrl && s.coverUrl) merged.coverUrl = s.coverUrl;
        if (!merged.thumbnail && s.thumbnail) merged.thumbnail = s.thumbnail;
        if (!merged.scheduleImageUrl && s.scheduleImageUrl) merged.scheduleImageUrl = s.scheduleImageUrl;
        if (!merged.docSource && s.docSource) merged.docSource = s.docSource;
      }
    }
    if (isLandtourDiscontinued(merged)) {
      merged.active = false;
      merged.status = 'INACTIVE';
      merged.discontinued = true;
      merged.sellable = false;
      if (!merged.discontinuedReason) {
        merged.discontinuedReason = 'Hết hiệu lực – Ngừng bán';
      }
    }
    return merged;
  });
}

function todayVnIsoEdge() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

const ISO_DATE_RX = /^\d{4}-\d{2}-\d{2}$/;

const EXPIRED_TICKET_BLOCKED_ROLES_EDGE = new Set([
  'ctv', 'ctv_pilot', 'pilot_ctv', 'quick', 'general', 'partner',
  'sales', 'sales_staff', 'sales_executive', 'sales_pilot', 'telesales',
  'accountant', 'accountant_tax', 'accountant_payment', 'ke_toan', 'ketoan',
  'ops', 'ops_staff', 'operator', 'tour_operator', 'dieu_hanh', 'dieuhanh', 'op',
  'readonly', 'read_only', 'readonly_pilot', 'viewer', 'guest', 'customer', 'client'
]);
const EXPIRED_TICKET_ALLOWED_ROLES_EDGE = new Set([
  'founder', 'admin', 'superadmin', 'super_admin',
  'manager', 'agm', 'director',
  'product', 'product_staff', 'ops_product'
]);

/**
 * T28-M02: Strict fail-closed API RBAC gate for expired tickets.
 * Only Founder / Admin / Manager (manager, agm, director) / Product (product, product_staff, ops_product)
 * may inspect expired tickets (and only when explicitly requesting includeExpired=1).
 * CTV, Sales, Accountant, Operator, ReadOnly, Public/Anon ALWAYS return false.
 * Security invariant: `pilotPersona` can ONLY narrow permissions of an already-authorized SuperAdmin/Founder;
 * it can NEVER escalate a CTV, Sales, or unauthorized caller.
 */
export function canViewExpiredTicketsInternal(actor = null) {
  if (typeof actor === 'string') {
    const r = actor.trim().toLowerCase();
    if (!r || EXPIRED_TICKET_BLOCKED_ROLES_EDGE.has(r)) return false;
    return EXPIRED_TICKET_ALLOWED_ROLES_EDGE.has(r);
  }
  if (!actor || typeof actor !== 'object') return false;
  if (actor.ok === false || actor.readOnly === true || actor.user?.readOnly === true) return false;

  const candidates = [
    actor.staffRole,
    actor.role,
    actor.group,
    actor.user?.staffRole,
    actor.user?.role,
    actor.user?.group
  ].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);

  if (candidates.some((r) => EXPIRED_TICKET_BLOCKED_ROLES_EDGE.has(r))) return false;
  const baseAllowed = Boolean(
    candidates.some((r) => EXPIRED_TICKET_ALLOWED_ROLES_EDGE.has(r))
    || actor.isSuperAdmin === true
    || actor.isAdmin === true
    || actor.user?.isSuperAdmin === true
    || actor.user?.isAdmin === true
  );
  if (!baseAllowed) return false;

  // Persona impersonation is strictly monotonic-downward (narrowing only, never escalation)
  const persona = String(actor.pilotPersona || actor.user?.pilotPersona || '').trim().toLowerCase();
  if (persona) {
    if (EXPIRED_TICKET_BLOCKED_ROLES_EDGE.has(persona)) return false;
    return EXPIRED_TICKET_ALLOWED_ROLES_EDGE.has(persona);
  }

  return true;
}

function isParkRecordExpiredEdge(park, todayIso) {
  if (!park || typeof park !== 'object') return false;
  if (park.expired === true || park.isExpired === true || park.isExpiredSource === true) return true;
  const vTo = String(park.validTo || '').slice(0, 10);
  if (ISO_DATE_RX.test(vTo) && ISO_DATE_RX.test(todayIso) && todayIso > vTo) return true;
  return false;
}

/**
 * T28-M02: Filters tickets payload at Edge API layer.
 * - Unauthorized callers (CTV / Sales / Public / ReadOnly / Accountant / Ops) NEVER receive expired ticket rows or 100%-expired parks,
 *   even if they pass `?includeExpired=1`.
 * - Authorized callers (Founder / Admin / Manager / Product) ONLY receive expired tickets when `includeExpired === true`,
 *   marked explicitly with `{ expired: true, sellable: false }`.
 */
export function filterTicketsPayloadForActor(rawTickets, {
  actor = null,
  includeExpired = false,
  todayIso = todayVnIsoEdge()
} = {}) {
  if (rawTickets === null || rawTickets === undefined) return rawTickets;
  const safeToday = ISO_DATE_RX.test(String(todayIso || '').slice(0, 10))
    ? String(todayIso).slice(0, 10)
    : todayVnIsoEdge();
  const allowExpired = Boolean(includeExpired && canViewExpiredTicketsInternal(actor));

  const filterList = (list) => {
    const out = [];
    for (const park of list) {
      if (!park || typeof park !== 'object') continue;
      const parkLevelExpired = isParkRecordExpiredEdge(park, safeToday);
      const rawPrices = Array.isArray(park.prices) ? park.prices : null;

      if (!rawPrices) {
        if (parkLevelExpired) {
          if (allowExpired) out.push({ ...park, expired: true, sellable: false });
        } else {
          out.push(park);
        }
        continue;
      }

      const nextPrices = [];
      let activeCount = 0;
      let minActivePrice = Infinity;

      for (const row of rawPrices) {
        if (!row || typeof row !== 'object') continue;
        const av = evaluateTicketRowAvailability(row, '', safeToday);
        const rowExpired = Boolean(parkLevelExpired || av.isExpired || row.expired === true);
        if (rowExpired) {
          if (allowExpired) {
            nextPrices.push({ ...row, expired: true, sellable: false });
          }
          continue;
        }
        activeCount += 1;
        const effPrice = Number(row.ctvPrice ?? row.agencyPrice ?? 0);
        if (Number.isFinite(effPrice) && effPrice > 0 && effPrice < minActivePrice) {
          minActivePrice = effPrice;
        }
        nextPrices.push(row);
      }

      const parkAllExpired = parkLevelExpired || (rawPrices.length > 0 && activeCount === 0);
      if (parkAllExpired) {
        if (allowExpired) {
          out.push({
            ...park,
            prices: nextPrices,
            expired: true,
            sellable: false
          });
        }
        continue;
      }

      const nextPark = { ...park, prices: nextPrices };
      if (!allowExpired && Number.isFinite(minActivePrice) && nextPark.cardFromPrice !== undefined) {
        const curCardFrom = Number(nextPark.cardFromPrice || 0);
        if (curCardFrom <= 0 || curCardFrom < minActivePrice) {
          nextPark.cardFromPrice = minActivePrice;
        }
      }
      out.push(nextPark);
    }
    return out;
  };

  if (Array.isArray(rawTickets)) return filterList(rawTickets);
  if (typeof rawTickets === 'object') {
    if (Array.isArray(rawTickets.tickets)) {
      return { ...rawTickets, tickets: filterList(rawTickets.tickets) };
    }
    if (Array.isArray(rawTickets.items)) {
      return { ...rawTickets, items: filterList(rawTickets.items) };
    }
  }
  return rawTickets;
}

/**
 * T30-M07 (Chốt 23:40 ICT): Public supplier fund-group membership sync (`portal_public/supplier_memberships`)
 * - Strict allow-list: ONLY public `{ fundGroups, publicEligible, updatedAt }` (+ optional `facilityId`/`supplierCode`).
 * - Zero-Wipe fallback `{}` when doc is missing/corrupt/unreadable.
 * - Strictly strips all sensitive fields (`net*`, `fundBalance*`, `costVnd`, `buyPrice*`, internal emails/notes/bank).
 */
export const PUBLIC_SUPPLIER_FUND_GROUP_KEYS = Object.freeze(['commit', 'voucher', 'top_account']);

const SENSITIVE_CATALOG_KEY_RX = /^(?:net(?:[A-Z0-9_].*)?$|costVnd$|cost(?:Price|Rate|Amount|Total|Vnd)|buyPrice|purchasePrice|fundBalance|fund_balance|balanceVnd|creditLimit|credit_limit|creditOpening|credit_opening|openingBalance|walletBalance|bankAccount|bank_account|bankNumber|stk$|internalEmail|internal_email|internalNote|internal_note|staffEmail|staff_email|supplierEmail|supplier_email|updatedByEmail|createdByEmail|actualPaid|actual_paid|payableVnd|netPayable|marginVnd|profitVnd|commissionInternal)/i;

function normalizeSinglePublicFundGroupToken(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!s) return '';
  if (s === 'commit') return 'commit';
  if (s === 'voucher') return 'voucher';
  if (s === 'top_account' || s === 'topaccount') return 'top_account';
  return '';
}

export function normalizePublicSupplierFundGroups(raw) {
  const tokens = new Set();
  const collect = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const item of val) collect(item);
      return;
    }
    if (typeof val === 'string') {
      const k = normalizeSinglePublicFundGroupToken(val);
      if (k) tokens.add(k);
      return;
    }
    if (typeof val === 'object') {
      if (Array.isArray(val.fundGroups)) collect(val.fundGroups);
      if (Array.isArray(val.supplierFundGroups)) collect(val.supplierFundGroups);
      if (typeof val.fundGroup === 'string') collect(val.fundGroup);
      if (val.commit === true || val.hasCommit === true || val.isCommit === true) tokens.add('commit');
      if (val.voucher === true || val.hasVoucher === true || val.isVoucher === true) tokens.add('voucher');
      if (val.top_account === true || val.topAccount === true || val.hasTopAccount === true || val.isTopAccount === true) tokens.add('top_account');
    }
  };
  collect(raw);
  return PUBLIC_SUPPLIER_FUND_GROUP_KEYS.filter((k) => tokens.has(k));
}

export function stripSensitiveCatalogFields(obj, depth = 0) {
  if (obj === null || obj === undefined || typeof obj !== 'object' || depth > 5) return obj;
  if (Array.isArray(obj)) {
    return obj.map((el) => stripSensitiveCatalogFields(el, depth + 1));
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_CATALOG_KEY_RX.test(k)) continue;
    out[k] = (v && typeof v === 'object') ? stripSensitiveCatalogFields(v, depth + 1) : v;
  }
  return out;
}

function sanitizeSingleMembershipEntry(rawEntry, keyHint = '') {
  if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) return null;
  const fundGroups = normalizePublicSupplierFundGroups(
    rawEntry.fundGroups !== undefined
      ? rawEntry.fundGroups
      : (rawEntry.supplierFundGroups !== undefined ? rawEntry.supplierFundGroups : rawEntry)
  );
  let publicEligible = true;
  if (typeof rawEntry.publicEligible === 'boolean') {
    publicEligible = rawEntry.publicEligible;
  } else if (
    rawEntry.ctvVisible === false
    || rawEntry.published === false
    || rawEntry.isPublished === false
    || rawEntry.active === false
    || rawEntry.hidden === true
  ) {
    publicEligible = false;
  }
  const updatedAt = typeof rawEntry.updatedAt === 'string' ? rawEntry.updatedAt.trim().slice(0, 64) : '';
  const facilityId = String(rawEntry.facilityId || rawEntry.catalogHotelId || '').trim().slice(0, 96);
  const supplierCode = String(rawEntry.supplierCode || '').trim().toUpperCase().slice(0, 40);
  const entry = {
    fundGroups,
    publicEligible,
    updatedAt
  };
  if (facilityId) entry.facilityId = facilityId;
  else if (keyHint && !supplierCode) {
    const cleanKey = String(keyHint).trim().slice(0, 96);
    if (cleanKey) entry.facilityId = cleanKey;
  }
  if (supplierCode) entry.supplierCode = supplierCode;
  return entry;
}

const MEMBERSHIP_DOC_META_KEYS = new Set([
  'updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'version', 'schemaVersion',
  'hash', 'publicHash', 'ok', 'json', 'membershipsJson', 'memberships', 'byFacilityId', 'bySupplierCode', 'items', 'entries'
]);

export function sanitizeSupplierMembershipMap(rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object') return {};
  let source = rawDoc;
  if (typeof rawDoc.json === 'string' && rawDoc.json.trim()) {
    try {
      const parsed = JSON.parse(rawDoc.json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) source = parsed;
      else return {};
    } catch {
      return {};
    }
  } else if (typeof rawDoc.membershipsJson === 'string' && rawDoc.membershipsJson.trim()) {
    try {
      const parsed = JSON.parse(rawDoc.membershipsJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) source = parsed;
      else return {};
    } catch {
      return {};
    }
  }

  const out = {};
  const ingestObjectMap = (mapObj) => {
    if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return;
    for (const [rawKey, rawVal] of Object.entries(mapObj)) {
      if (MEMBERSHIP_DOC_META_KEYS.has(rawKey)) continue;
      const cleanKey = String(rawKey || '').trim().slice(0, 96);
      if (!cleanKey) continue;
      const cleanEntry = sanitizeSingleMembershipEntry(rawVal, cleanKey);
      if (!cleanEntry) continue;
      out[cleanKey] = cleanEntry;
      if (cleanEntry.facilityId && !out[cleanEntry.facilityId]) {
        out[cleanEntry.facilityId] = cleanEntry;
      }
      if (cleanEntry.supplierCode && !out[cleanEntry.supplierCode]) {
        out[cleanEntry.supplierCode] = cleanEntry;
      }
    }
  };

  if (source.memberships && typeof source.memberships === 'object' && !Array.isArray(source.memberships)) {
    ingestObjectMap(source.memberships);
  }
  if (source.byFacilityId && typeof source.byFacilityId === 'object' && !Array.isArray(source.byFacilityId)) {
    ingestObjectMap(source.byFacilityId);
  }
  if (source.bySupplierCode && typeof source.bySupplierCode === 'object' && !Array.isArray(source.bySupplierCode)) {
    ingestObjectMap(source.bySupplierCode);
  }
  if (source.items && typeof source.items === 'object' && !Array.isArray(source.items)) {
    ingestObjectMap(source.items);
  }
  if (Array.isArray(source.entries)) {
    for (const row of source.entries) {
      if (!row || typeof row !== 'object') continue;
      const k = String(row.facilityId || row.catalogHotelId || row.id || row.supplierCode || '').trim().slice(0, 96);
      if (!k) continue;
      const cleanEntry = sanitizeSingleMembershipEntry(row, k);
      if (!cleanEntry) continue;
      out[k] = cleanEntry;
      if (cleanEntry.facilityId) out[cleanEntry.facilityId] = cleanEntry;
      if (cleanEntry.supplierCode) out[cleanEntry.supplierCode] = cleanEntry;
    }
  }
  ingestObjectMap(source);
  return out;
}

export function resolveSupplierMembershipForItem(item, membershipMap = null) {
  if (!item || typeof item !== 'object' || !membershipMap || typeof membershipMap !== 'object') return null;
  const candidateKeys = [];
  const pushKey = (v) => {
    const s = String(v || '').trim();
    if (s && !candidateKeys.includes(s)) candidateKeys.push(s);
  };
  pushKey(item.facilityId);
  pushKey(item.catalogHotelId);
  pushKey(item.id);
  pushKey(item.hotelId);
  if (item.supplierCode) {
    const code = String(item.supplierCode).trim();
    pushKey(code);
    pushKey(code.toUpperCase());
    pushKey(code.toLowerCase());
  }
  for (const key of candidateKeys) {
    const hit = membershipMap instanceof Map ? membershipMap.get(key) : membershipMap[key];
    if (hit && typeof hit === 'object') return hit;
  }
  return null;
}

export function mergeSupplierMembershipsIntoItems(items = [], membershipMap = null) {
  if (!Array.isArray(items)) return [];
  const hasMap = Boolean(
    membershipMap
    && typeof membershipMap === 'object'
    && (membershipMap instanceof Map ? membershipMap.size > 0 : Object.keys(membershipMap).length > 0)
  );
  return items.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const clean = stripSensitiveCatalogFields(raw);
    if (!hasMap) return clean;
    const entry = resolveSupplierMembershipForItem(clean, membershipMap);
    if (!entry) return clean;
    const groups = normalizePublicSupplierFundGroups(entry.fundGroups);
    return {
      ...clean,
      supplierFundGroups: groups,
      fundGroups: groups,
      supplierMembershipManaged: true,
      supplierPublicEligible: entry.publicEligible !== false,
      ...(entry.updatedAt ? { supplierMembershipUpdatedAt: entry.updatedAt } : {})
    };
  });
}

export function mergeSupplierMembershipIntoProduct(product, membershipMap = null) {
  if (!product || typeof product !== 'object') return product;
  const merged = mergeSupplierMembershipsIntoItems([product], membershipMap);
  return merged[0] || product;
}

/**
 * T30-M07 (Chốt 22:20): KKDAY CTV Ticket Pricing Normalizer
 * - True sources:
 *   * VÉ SUNWORLD (gid=1577846474): F:H = NL / TE / NCT (NEVER rewrite NCT to TE/EB)
 *   * VÉ VIN      (gid=590596868) : F:H = >=140cm / 100-<140cm / >=60 tuổi
 * - NEVER infer free (0đ) from blank cells (blank -> null PENDING_PRICE_VERIFY; 0 ONLY with explicit source free confirmation).
 * - NEVER use 0 price from `_WEB_TICKETS_SYNC` (gid=426931927) as CTV sell price.
 * - NEVER substitute Public price (C:E) for Agency CTV price (F:H).
 * - NEVER extrapolate 2026 prices into 2027 without verified 2027 period.
 * - Preserves productId/ticketId + priceId/period/audience, filters out `LOẠI VÉ` header rows,
 *   and retains all existing parks (Fansipan, Bà Nà Hills, Hòn Thơm, Ký ức Hội An, Sun World Hạ Long,
 *   Bà Đen, VinWonders Phú Quốc, Grand World Phú Quốc, VinWonders Nha Trang, VinWonders Nam Hội An, ...).
 */
export const KKDAY_CTV_TICKET_SOURCES = Object.freeze({
  SUNWORLD: Object.freeze({
    key: 'SUNWORLD',
    tabName: 'VÉ SUNWORLD',
    gid: '1577846474',
    audienceColumns: Object.freeze({
      F: Object.freeze({ key: 'adult', label: 'NL' }),
      G: Object.freeze({ key: 'child', label: 'TE' }),
      H: Object.freeze({ key: 'senior', label: 'NCT' })
    })
  }),
  VINWONDERS: Object.freeze({
    key: 'VINWONDERS',
    tabName: 'VÉ VIN',
    gid: '590596868',
    audienceColumns: Object.freeze({
      F: Object.freeze({ key: 'adult', label: '>=140cm' }),
      G: Object.freeze({ key: 'child', label: '100-<140cm' }),
      H: Object.freeze({ key: 'senior', label: '>=60 tuổi' })
    })
  }),
  FORBIDDEN_WEB_SYNC_GID: '426931927',
  FORBIDDEN_WEB_SYNC_TAB: '_WEB_TICKETS_SYNC'
});

function stripDiacriticsEdge(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isWebTicketsSyncOrigin(rowOrPark = {}) {
  const gid = String(rowOrPark.sourceGid ?? rowOrPark.gid ?? rowOrPark.sheetGid ?? '').trim();
  const tab = String(rowOrPark.sourceTab ?? rowOrPark.sheetTab ?? rowOrPark.source ?? '').trim().toUpperCase();
  return gid === KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_GID || tab === KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_TAB;
}

function detectKkdaySourceFamily(park = {}, row = {}) {
  const gid = String(row.sourceGid ?? row.gid ?? row.sheetGid ?? park.sourceGid ?? park.gid ?? park.sheetGid ?? '').trim();
  if (gid === KKDAY_CTV_TICKET_SOURCES.VINWONDERS.gid) return KKDAY_CTV_TICKET_SOURCES.VINWONDERS;
  if (gid === KKDAY_CTV_TICKET_SOURCES.SUNWORLD.gid) return KKDAY_CTV_TICKET_SOURCES.SUNWORLD;

  const tabNorm = stripDiacriticsEdge(row.sourceTab || row.sheetTab || park.sourceTab || park.sheetTab || '');
  if (/\bve\s*vin\b|\bvinwonders?\b/.test(tabNorm)) return KKDAY_CTV_TICKET_SOURCES.VINWONDERS;
  if (/\bve\s*sun\s*world\b|\bsun\s*world\b|\bsunworld\b/.test(tabNorm)) return KKDAY_CTV_TICKET_SOURCES.SUNWORLD;

  const hay = stripDiacriticsEdge([park.title, park.name, park.destination, row.label, row.group].filter(Boolean).join(' '));
  if (/\bvinwonders?\b|\bvinpearl\b|\bgrand\s*world\b|\bsafari\b/.test(hay)) {
    return KKDAY_CTV_TICKET_SOURCES.VINWONDERS;
  }
  return KKDAY_CTV_TICKET_SOURCES.SUNWORLD;
}

function parseKkdayVndCell(raw) {
  if (raw === null || raw === undefined) return { kind: 'BLANK', amount: null };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { kind: 'BLANK', amount: null };
    const rounded = Math.round(raw);
    if (rounded === 0) return { kind: 'ZERO', amount: 0 };
    if (rounded > 0) return { kind: 'PRICE', amount: rounded };
    return { kind: 'BLANK', amount: null };
  }
  const s = String(raw).trim();
  if (!s || /^[-–—]+$/.test(s) || /^(?:n\/a|na|null|undefined|chưa có|chua co|liên hệ|lien he|chờ xác minh|cho xac minh)$/i.test(s)) {
    return { kind: 'BLANK', amount: null };
  }
  const norm = stripDiacriticsEdge(s);
  if (/\b(?:mien\s*phi|free|foc)\b/.test(norm)) {
    return { kind: 'EXPLICIT_FREE', amount: 0 };
  }
  const digitsOnly = s.replace(/[^\d]/g, '');
  if (!digitsOnly) return { kind: 'BLANK', amount: null };
  const num = Number(digitsOnly);
  if (!Number.isSafeInteger(num)) return { kind: 'BLANK', amount: null };
  if (num === 0) return { kind: 'ZERO', amount: 0 };
  return { kind: 'PRICE', amount: num };
}

function parseKkdayPeriodWindow(rawPeriod = '', explicitFrom = '', explicitTo = '') {
  const fromClean = ISO_DATE_RX.test(String(explicitFrom || '').slice(0, 10)) ? String(explicitFrom).slice(0, 10) : '';
  const toClean = ISO_DATE_RX.test(String(explicitTo || '').slice(0, 10)) ? String(explicitTo).slice(0, 10) : '';
  const periodStr = String(rawPeriod || '').trim();
  const normalizedPeriod = periodStr.replace(/[—–~]/g, '-');
  const parsed = parseTicketValidityWindow(normalizedPeriod, '', '');
  let validFrom = fromClean || parsed.validFrom || '';
  let validTo = toClean || parsed.validTo || '';

  if ((!validFrom || !validTo) && normalizedPeriod) {
    const mShort = /\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])\s*-\s*(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](20\d{2})\b/.exec(normalizedPeriod);
    if (mShort) {
      const y = mShort[5];
      validFrom = validFrom || `${y}-${String(mShort[2]).padStart(2, '0')}-${String(mShort[1]).padStart(2, '0')}`;
      validTo = validTo || `${y}-${String(mShort[4]).padStart(2, '0')}-${String(mShort[3]).padStart(2, '0')}`;
    }
  }
  return { validFrom, validTo, periodRaw: periodStr };
}

function inferKkdayAudienceSlot(rawAudience, label, sourceFamily) {
  const rawStr = String(rawAudience || '').trim();
  const combined = stripDiacriticsEdge(`${rawStr} ${label || ''}`);
  const cols = sourceFamily.audienceColumns;

  // NEVER rewrite NCT to TE/EB — check senior / NCT / >=60 FIRST!
  if (/\bnct\b|\bnguoi\s*(?:cao|lon)\s*tuoi\b|>=?\s*60\s*(?:tuoi|t\b)|\bsenior\b|\belderly\b/.test(combined)) {
    return { slot: 'H', key: cols.H.key, label: cols.H.label };
  }
  if (/\b100\s*[-–~]\s*<?\s*140\s*cm\b|\b1m\s*[-–~]\s*1m4\b|\btre\s*em\b|\bte\b|\bchild\b/.test(combined)) {
    return { slot: 'G', key: cols.G.key, label: cols.G.label };
  }
  if (/>=?\s*140\s*cm\b|>=?\s*1m4\b|\bnguoi\s*lon\b|\bnl\b|\badult\b/.test(combined)) {
    return { slot: 'F', key: cols.F.key, label: cols.F.label };
  }
  return { slot: 'F', key: cols.F.key, label: rawStr || cols.F.label };
}

function evaluateKkdayDateVerification(validFrom, validTo, useDateIso, row = {}) {
  const cleanUse = ISO_DATE_RX.test(String(useDateIso || '').slice(0, 10)) ? String(useDateIso).slice(0, 10) : '';
  if (!cleanUse) {
    return { verified: true, reason: '' };
  }
  const useYear = Number(cleanUse.slice(0, 4));
  const verifiedYears = Array.isArray(row.verifiedYears) ? row.verifiedYears.map(Number) : [];
  const explicitlyVerifiedForYear = verifiedYears.includes(useYear)
    || (useYear === 2027 && row.verifiedFor2027 === true);

  if (validTo && cleanUse > validTo) {
    const validToYear = Number(validTo.slice(0, 4));
    if (useYear >= 2027 && validToYear <= 2026 && !explicitlyVerifiedForYear) {
      return { verified: false, reason: 'YEAR_2027_UNVERIFIED' };
    }
    return { verified: false, reason: 'OUTSIDE_VALID_PERIOD' };
  }
  if (validFrom && cleanUse < validFrom) {
    return { verified: false, reason: 'BEFORE_VALID_FROM' };
  }
  if (useYear >= 2027 && !validTo && !explicitlyVerifiedForYear) {
    return { verified: false, reason: 'YEAR_2027_UNVERIFIED' };
  }
  return { verified: true, reason: '' };
}

function buildNormalizedKkdayRow({
  park,
  row,
  sourceFamily,
  slotMeta,
  rawAgencyCell,
  rawPublicCell,
  periodInfo,
  fromWebSync,
  useDateIso
}) {
  const cleanRow = stripSensitiveCatalogFields(row);
  const agencyParsed = parseKkdayVndCell(rawAgencyCell);
  const publicParsed = parseKkdayVndCell(rawPublicCell);
  const publicPrice = publicParsed.kind === 'PRICE' ? publicParsed.amount : null;

  const explicitSourceFree = !fromWebSync && (
    cleanRow.freeConfirmedBySource === true
    || cleanRow.explicitFree === true
    || cleanRow.isFree === true
    || agencyParsed.kind === 'EXPLICIT_FREE'
  );

  const dateEval = evaluateKkdayDateVerification(periodInfo.validFrom, periodInfo.validTo, useDateIso, cleanRow);

  let ctvPrice = null;
  let priceStatus = 'PENDING_PRICE_VERIFY';
  let sellable = false;
  let priceVerifyReason = '';
  let isFree = false;

  if (!dateEval.verified) {
    ctvPrice = null;
    priceStatus = 'PENDING_PRICE_VERIFY';
    sellable = false;
    priceVerifyReason = dateEval.reason;
  } else if (fromWebSync && (agencyParsed.kind === 'ZERO' || agencyParsed.kind === 'BLANK' || agencyParsed.amount === 0)) {
    ctvPrice = null;
    priceStatus = 'PENDING_PRICE_VERIFY';
    sellable = false;
    priceVerifyReason = 'WEB_SYNC_ZERO_PRICE_BLOCKED';
  } else if (explicitSourceFree && (agencyParsed.amount === 0 || agencyParsed.kind === 'EXPLICIT_FREE')) {
    ctvPrice = 0;
    priceStatus = 'FREE';
    sellable = true;
    isFree = true;
  } else if (agencyParsed.kind === 'PRICE' && agencyParsed.amount > 0) {
    ctvPrice = agencyParsed.amount;
    priceStatus = 'CONFIRMED';
    sellable = true;
  } else {
    ctvPrice = null;
    priceStatus = 'PENDING_PRICE_VERIFY';
    sellable = false;
    priceVerifyReason = agencyParsed.kind === 'ZERO'
      ? 'UNVERIFIED_ZERO_PRICE'
      : 'BLANK_AGENCY_PRICE';
  }

  const basePriceId = String(cleanRow.priceId || cleanRow.id || '').trim();
  const audienceSuffix = slotMeta.slot.toLowerCase();
  const resolvedPriceId = basePriceId
    ? (cleanRow._expandedWideSlot ? `${basePriceId}_${audienceSuffix}` : basePriceId)
    : '';

  const baseLabel = String(cleanRow.label || cleanRow.ticketName || '').trim();
  const normalizedLabel = cleanRow._expandedWideSlot
    ? (baseLabel ? `${baseLabel} (${slotMeta.label})` : slotMeta.label)
    : baseLabel;

  const out = {
    ...cleanRow,
    ...(resolvedPriceId ? { priceId: resolvedPriceId } : {}),
    label: normalizedLabel,
    audienceKey: slotMeta.key,
    audienceLabel: slotMeta.label,
    audienceColumn: slotMeta.slot,
    sourceGid: fromWebSync ? KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_GID : sourceFamily.gid,
    sourceTab: fromWebSync ? KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_TAB : sourceFamily.tabName,
    sourceFamily: sourceFamily.key,
    ctvPrice,
    agencyPrice: ctvPrice,
    publicPrice,
    retailPrice: publicPrice !== null ? publicPrice : (Number(cleanRow.retailPrice) > 0 ? Number(cleanRow.retailPrice) : 0),
    priceStatus,
    sellable,
    isFree,
    periodVerified: dateEval.verified,
    requiresPriceVerification: priceStatus === 'PENDING_PRICE_VERIFY'
  };
  delete out._expandedWideSlot;
  delete out.F; delete out.G; delete out.H;
  delete out.C; delete out.D; delete out.E;
  delete out.colF; delete out.colG; delete out.colH;
  delete out.colC; delete out.colD; delete out.colE;
  delete out.agencyPrices; delete out.publicPrices;

  if (periodInfo.periodRaw) out.applyPeriodRaw = periodInfo.periodRaw;
  if (periodInfo.validFrom) out.validFrom = periodInfo.validFrom;
  if (periodInfo.validTo) out.validTo = periodInfo.validTo;
  if (priceVerifyReason) out.priceVerifyReason = priceVerifyReason;
  if (park?.id && !out.ticketId) out.ticketId = String(park.id);
  if (park?.productId && !out.productId) out.productId = String(park.productId);
  return out;
}

function hasWideAgencyColumns(row) {
  if (!row || typeof row !== 'object') return false;
  return (
    row.F !== undefined || row.G !== undefined || row.H !== undefined
    || row.colF !== undefined || row.colG !== undefined || row.colH !== undefined
    || (row.agencyPrices && typeof row.agencyPrices === 'object')
  );
}

export function normalizeKkdayCtvTicketPricing(rawTickets, opts = {}) {
  if (rawTickets === null || rawTickets === undefined) return rawTickets;
  const useDateIso = ISO_DATE_RX.test(String(opts?.useDate || '').slice(0, 10))
    ? String(opts.useDate).slice(0, 10)
    : '';

  const normalizeParkList = (list) => {
    const outParks = [];
    for (const rawPark of list) {
      if (!rawPark || typeof rawPark !== 'object') continue;
      const cleanPark = stripSensitiveCatalogFields(rawPark);
      const parkTitle = String(cleanPark.title || cleanPark.name || '').trim();
      if (parkTitle && isTicketHeaderRowTitle(parkTitle)) continue;

      const sourceFamily = detectKkdaySourceFamily(cleanPark, {});
      const parkFromWebSync = isWebTicketsSyncOrigin(cleanPark);
      const parkId = String(cleanPark.id || cleanPark.ticketId || cleanPark.productId || '').trim();
      const productId = String(cleanPark.productId || cleanPark.id || cleanPark.ticketId || '').trim();
      const ticketId = String(cleanPark.ticketId || cleanPark.id || cleanPark.productId || '').trim();

      const cleanedNotesFields = {
        ...(Array.isArray(cleanPark.notes) ? { notes: dedupeTicketNotesList(cleanPark.notes) } : {}),
        ...(Array.isArray(cleanPark.conditions) ? { conditions: dedupeTicketNotesList(cleanPark.conditions) } : {}),
        ...(Array.isArray(cleanPark.generalNotes) ? { generalNotes: dedupeTicketNotesList(cleanPark.generalNotes) } : {})
      };

      const rawPrices = Array.isArray(cleanPark.prices)
        ? cleanPark.prices
        : (hasWideAgencyColumns(cleanPark) ? [cleanPark] : null);
      if (!rawPrices) {
        outParks.push({
          ...cleanPark,
          ...cleanedNotesFields,
          ...(parkId ? { id: parkId } : {}),
          ...(productId ? { productId } : {}),
          ...(ticketId ? { ticketId } : {}),
          sourceFamily: sourceFamily.key,
          sourceGid: parkFromWebSync ? KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_GID : sourceFamily.gid,
          sourceTab: parkFromWebSync ? KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_TAB : sourceFamily.tabName
        });
        continue;
      }

      const nextPrices = [];
      for (const rawRow of rawPrices) {
        if (!rawRow || typeof rawRow !== 'object') continue;
        const rowTitle = String(rawRow.label || rawRow.ticketName || '').trim();
        if (rowTitle && isTicketHeaderRowTitle(rowTitle)) continue;

        const rowFamily = detectKkdaySourceFamily(cleanPark, rawRow);
        const rowFromWebSync = isWebTicketsSyncOrigin(rawRow) || (parkFromWebSync && !rawRow.sourceGid && !rawRow.gid && !rawRow.sourceTab);
        const periodInfo = parseKkdayPeriodWindow(
          rawRow.applyPeriodRaw || rawRow.period || rawRow.applyPeriod || cleanPark.applyPeriodRaw || cleanPark.period || '',
          rawRow.validFrom || cleanPark.validFrom || '',
          rawRow.validTo || cleanPark.validTo || ''
        );

        if (hasWideAgencyColumns(rawRow)) {
          const agMap = (rawRow.agencyPrices && typeof rawRow.agencyPrices === 'object') ? rawRow.agencyPrices : {};
          const pubMap = (rawRow.publicPrices && typeof rawRow.publicPrices === 'object') ? rawRow.publicPrices : {};
          const wideSlots = [
            {
              slot: 'F',
              ag: rawRow.F !== undefined ? rawRow.F : (rawRow.colF !== undefined ? rawRow.colF : (agMap.F ?? agMap.adult ?? agMap.NL ?? agMap['>=140cm'])),
              pub: rawRow.C !== undefined ? rawRow.C : (rawRow.colC !== undefined ? rawRow.colC : (pubMap.C ?? pubMap.adult ?? pubMap.NL ?? pubMap['>=140cm']))
            },
            {
              slot: 'G',
              ag: rawRow.G !== undefined ? rawRow.G : (rawRow.colG !== undefined ? rawRow.colG : (agMap.G ?? agMap.child ?? agMap.TE ?? agMap['100-<140cm'])),
              pub: rawRow.D !== undefined ? rawRow.D : (rawRow.colD !== undefined ? rawRow.colD : (pubMap.D ?? pubMap.child ?? pubMap.TE ?? pubMap['100-<140cm']))
            },
            {
              slot: 'H',
              ag: rawRow.H !== undefined ? rawRow.H : (rawRow.colH !== undefined ? rawRow.colH : (agMap.H ?? agMap.senior ?? agMap.NCT ?? agMap['>=60 tuổi'])),
              pub: rawRow.E !== undefined ? rawRow.E : (rawRow.colE !== undefined ? rawRow.colE : (pubMap.E ?? pubMap.senior ?? pubMap.NCT ?? pubMap['>=60 tuổi']))
            }
          ];
          for (const ws of wideSlots) {
            const colDef = rowFamily.audienceColumns[ws.slot];
            nextPrices.push(buildNormalizedKkdayRow({
              park: { id: parkId, productId, ticketId },
              row: { ...rawRow, _expandedWideSlot: true },
              sourceFamily: rowFamily,
              slotMeta: { slot: ws.slot, key: colDef.key, label: colDef.label },
              rawAgencyCell: ws.ag,
              rawPublicCell: ws.pub,
              periodInfo,
              fromWebSync: rowFromWebSync,
              useDateIso
            }));
          }
        } else {
          const slotMeta = inferKkdayAudienceSlot(
            rawRow.audienceLabel || rawRow.audience || rawRow.audienceKey || '',
            rowTitle,
            rowFamily
          );
          const rawAgencyVal = rawRow.ctvPrice !== undefined
            ? rawRow.ctvPrice
            : (rawRow.agencyPrice !== undefined ? rawRow.agencyPrice : undefined);
          const rawPublicVal = rawRow.publicPrice !== undefined
            ? rawRow.publicPrice
            : (rawRow.retailPrice !== undefined ? rawRow.retailPrice : undefined);
          nextPrices.push(buildNormalizedKkdayRow({
            park: { id: parkId, productId, ticketId },
            row: rawRow,
            sourceFamily: rowFamily,
            slotMeta,
            rawAgencyCell: rawAgencyVal,
            rawPublicCell: rawPublicVal,
            periodInfo,
            fromWebSync: rowFromWebSync,
            useDateIso
          }));
        }
      }

      const confirmedPrices = nextPrices
        .filter((r) => r.sellable && typeof r.ctvPrice === 'number' && r.ctvPrice > 0)
        .map((r) => r.ctvPrice);
      const nextPark = {
        ...cleanPark,
        ...cleanedNotesFields,
        ...(parkId ? { id: parkId } : {}),
        ...(productId ? { productId } : {}),
        ...(ticketId ? { ticketId } : {}),
        sourceFamily: sourceFamily.key,
        sourceGid: parkFromWebSync ? KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_GID : sourceFamily.gid,
        sourceTab: parkFromWebSync ? KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_TAB : sourceFamily.tabName,
        prices: nextPrices
      };
      if (confirmedPrices.length > 0) {
        const minConfirmed = Math.min(...confirmedPrices);
        if (nextPark.cardFromPrice === undefined || Number(nextPark.cardFromPrice) <= 0) {
          nextPark.cardFromPrice = minConfirmed;
        }
      }
      outParks.push(nextPark);
    }
    return outParks;
  };

  if (Array.isArray(rawTickets)) return normalizeParkList(rawTickets);
  if (typeof rawTickets === 'object') {
    if (Array.isArray(rawTickets.tickets)) {
      return { ...rawTickets, tickets: normalizeParkList(rawTickets.tickets) };
    }
    if (Array.isArray(rawTickets.items)) {
      return { ...rawTickets, items: normalizeParkList(rawTickets.items) };
    }
  }
  return rawTickets;
}

/**
 * Pure CTV total quote calculator on top of normalized KKDAY ticket pricing:
 * - Uses ONLY verified F:H CTV agency prices (ZERO extra markup added on top).
 * - Returns PENDING_PRICE_VERIFY (totalCtvVnd: null) if any selected guest falls on an unverified date (e.g. 2027) or blank/blocked row.
 */
export function calculateKkdayCtvTicketQuote(parkOrPrices, guests = [], opts = {}) {
  const useDateIso = ISO_DATE_RX.test(String(opts?.useDate || '').slice(0, 10))
    ? String(opts.useDate).slice(0, 10)
    : '';
  const normalizedList = Array.isArray(parkOrPrices)
    ? normalizeKkdayCtvTicketPricing([{ id: 'quote-park', title: 'Ticket Quote', prices: parkOrPrices }], { useDate: useDateIso })
    : normalizeKkdayCtvTicketPricing([parkOrPrices], { useDate: useDateIso });
  const rows = Array.isArray(normalizedList?.[0]?.prices) ? normalizedList[0].prices : [];

  const guestItems = Array.isArray(guests) ? guests : [];
  let totalCtvVnd = 0;
  let pendingReason = '';
  const lines = [];

  for (const g of guestItems) {
    if (!g || typeof g !== 'object') continue;
    const qty = Math.max(0, Math.floor(Number(g.qty || 0)));
    if (qty <= 0) continue;
    const wantAudience = String(g.audienceLabel || g.audience || g.audienceKey || '').trim();
    const wantPriceId = String(g.priceId || '').trim();
    const matched = rows.find((r) => {
      if (wantPriceId && r.priceId === wantPriceId) return true;
      if (!wantAudience) return false;
      return r.audienceLabel === wantAudience
        || r.audienceKey === wantAudience
        || stripDiacriticsEdge(r.audienceLabel) === stripDiacriticsEdge(wantAudience);
    }) || null;

    if (!matched || matched.priceStatus === 'PENDING_PRICE_VERIFY' || matched.ctvPrice === null || !matched.sellable) {
      pendingReason = pendingReason || matched?.priceVerifyReason || 'PENDING_PRICE_VERIFY';
      lines.push({
        audienceLabel: matched?.audienceLabel || wantAudience,
        qty,
        unitCtvVnd: null,
        lineTotalVnd: null,
        priceStatus: 'PENDING_PRICE_VERIFY',
        reason: matched?.priceVerifyReason || 'PENDING_PRICE_VERIFY'
      });
      continue;
    }

    const unit = Number(matched.ctvPrice);
    const lineTotal = unit * qty;
    totalCtvVnd += lineTotal;
    lines.push({
      priceId: matched.priceId || '',
      audienceLabel: matched.audienceLabel,
      audienceKey: matched.audienceKey,
      qty,
      unitCtvVnd: unit,
      lineTotalVnd: lineTotal,
      priceStatus: matched.priceStatus
    });
  }

  const hasPending = Boolean(pendingReason) || lines.some((l) => l.priceStatus === 'PENDING_PRICE_VERIFY');
  return {
    ok: !hasPending,
    status: hasPending ? 'PENDING_PRICE_VERIFY' : 'CONFIRMED',
    requiresPriceVerification: hasPending,
    reason: hasPending ? (pendingReason || 'PENDING_PRICE_VERIFY') : '',
    useDate: useDateIso,
    totalCtvVnd: hasPending ? null : totalCtvVnd,
    lines
  };
}

/**
 * The 20 (#6): Hidden/deprecated sheet tab GIDs that must NEVER be served from stale Firestore/Edge cache.
 * - 1806463916: Deprecated hidden tab for Four Points by Sheraton Da Nang (replaced by active Commit 2027 gid=1026729019).
 */
export const IGNORED_HIDDEN_HOTEL_GIDS = Object.freeze(new Set(['1806463916']));

function toHiddenGidsSet(raw) {
  const out = new Set();
  if (!raw) return out;
  const iter = raw instanceof Set ? raw : (Array.isArray(raw) ? raw : []);
  for (const val of iter) {
    const g = String(val ?? '').trim();
    if (g) out.add(g);
  }
  return out;
}

function extractHiddenTabGidsFromDocs(...docs) {
  const out = new Set();
  for (const doc of docs) {
    if (!doc || typeof doc !== 'object') continue;
    const list = Array.isArray(doc.hiddenTabGids) ? doc.hiddenTabGids : [];
    for (const g of list) {
      const clean = String(g ?? '').trim();
      if (clean) out.add(clean);
    }
  }
  return out;
}

/**
 * v6.8.37 (#3.6): Unified visibility predicate combining static IGNORED_HIDDEN_HOTEL_GIDS,
 * dynamic hiddenTabGids (from portal_public/stamp & metaStamp), and item.sheetHidden / hidden flags.
 */
export function isHotelHiddenByVisibility(item, dynamicHiddenGidsSet = null) {
  if (!item || typeof item !== 'object') return false;
  if (
    item.hidden === true
    || item.isHidden === true
    || item.sheetHidden === true
    || item.catalogHidden === true
  ) {
    return true;
  }
  const combinedGids = new Set(IGNORED_HIDDEN_HOTEL_GIDS);
  if (dynamicHiddenGidsSet) {
    for (const g of toHiddenGidsSet(dynamicHiddenGidsSet)) combinedGids.add(g);
  }
  const gid = String(item.gid ?? item.sheetGid ?? '').trim();
  if (gid && combinedGids.has(gid)) return true;
  const idCandidates = [
    String(item.id ?? '').trim(),
    String(item.hotelId ?? '').trim(),
    String(item.facilityId ?? '').trim()
  ].filter(Boolean);
  for (const idStr of idCandidates) {
    for (const badGid of combinedGids) {
      if (idStr === badGid || idStr.endsWith(`-${badGid}`) || idStr.endsWith(`_${badGid}`)) {
        return true;
      }
    }
  }
  return false;
}

export function isIgnoredHiddenHotelItem(item, dynamicHiddenGidsSet = null) {
  return isHotelHiddenByVisibility(item, dynamicHiddenGidsSet);
}

/**
 * The 19 (#18 P1) + The 20 (#6) + v6.8.37 (#3.6): Filter out deprecated/hidden tabs (static + dynamic),
 * normalize compact effectiveRateWindows on index items, and align minPrice with active non-expired windows.
 */
/**
 * Times Travel CTV v6.10.0 — Merge Isolated Media Lane (`meta/media_thumbs`) on top of `meta/index`.
 * Strictly additive & Zero-Wipe: never blanks an existing non-empty thumbnail; falls back cleanly to `meta/index`.
 */
export function mergeMediaThumbsIntoIndexItems(items = [], thumbsMap = null) {
  if (!Array.isArray(items) || !thumbsMap || typeof thumbsMap !== 'object' || Array.isArray(thumbsMap)) {
    return Array.isArray(items) ? items : [];
  }
  return items.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const id = String(item.id || item.publicId || '').trim();
    const ov = id ? thumbsMap[id] : null;
    if (!ov || typeof ov !== 'object') return item;
    const nextThumb = String(ov.cardThumbUrl || ov.thumbnail || item.thumbnail || '').trim() || item.thumbnail || null;
    const nextCount = Number.isFinite(Number(ov.albumCount ?? ov.ac))
      ? Math.max(0, Math.floor(Number(ov.albumCount ?? ov.ac)))
      : (item.albumCount ?? item.ac ?? 0);
    return {
      ...item,
      thumbnail: nextThumb,
      ...(ov.cardThumbUrl ? { cardThumbUrl: String(ov.cardThumbUrl) } : {}),
      albumCount: nextCount,
      ac: nextCount,
      hasAlbum: ov.hasAlbum !== undefined ? Boolean(ov.hasAlbum) : (item.hasAlbum || nextCount > 0),
      ms: ov.ms ? String(ov.ms) : item.ms,
      mh: ov.mh ? String(ov.mh) : item.mh
    };
  });
}

export function normalizeIndexItemsWithEffectiveWindows(items = [], todayIso = todayVnIsoEdge(), dynamicHiddenGidsSet = null) {
  if (!Array.isArray(items)) return [];
  const today = ISO_DATE_RX.test(String(todayIso || '').slice(0, 10)) ? String(todayIso).slice(0, 10) : todayVnIsoEdge();
  return items.filter((item) => !isHotelHiddenByVisibility(item, dynamicHiddenGidsSet)).map((item) => {
    if (!item || typeof item !== 'object') return item;
    const rawWin = Array.isArray(item.effectiveRateWindows) && item.effectiveRateWindows.length
      ? item.effectiveRateWindows
      : (Array.isArray(item.erw) && item.erw.length
        ? item.erw
        : (Array.isArray(item.pw) && item.pw.length ? item.pw : null));
    if (!rawWin) return item;

    const compact = [];
    for (const w of rawWin) {
      if (!w || typeof w !== 'object') continue;
      const p = Math.round(Number(w.p ?? w.minPrice ?? w.price));
      if (!Number.isFinite(p) || p < 150000 || p > 500000000) continue;
      const f = String(w.f || w.stayFrom || w.validFrom || w.from || '').slice(0, 10);
      const t = String(w.t || w.stayTo || w.validTo || w.to || '').slice(0, 10);
      const b = String(w.b || w.bookTo || w.bookingTo || '').slice(0, 10);
      const bf = String(w.bf || w.bookFrom || w.bookingFrom || '').slice(0, 10);
      const entry = {
        f: ISO_DATE_RX.test(f) ? f : '',
        t: ISO_DATE_RX.test(t) ? t : '',
        b: ISO_DATE_RX.test(b) ? b : '',
        p
      };
      if (ISO_DATE_RX.test(bf)) entry.bf = bf;
      if (w.k) entry.k = String(w.k).slice(0, 24);
      if (w.m || w.market) entry.m = String(w.m || w.market).slice(0, 24);
      if (w.seg || w.segment) entry.seg = String(w.seg || w.segment).slice(0, 16);
      const leadNum = Number(w.lead ?? w.minLeadDays ?? 0);
      if (Number.isFinite(leadNum) && leadNum > 0) entry.lead = Math.round(leadNum);
      const mrNum = Number(w.mr ?? w.minRooms ?? 0);
      if (Number.isFinite(mrNum) && mrNum >= 2) entry.mr = Math.round(mrNum);
      const mnNum = Number(w.mn ?? w.minNights ?? 0);
      if (Number.isFinite(mnNum) && mnNum >= 2) entry.mn = Math.round(mnNum);
      if (w.cond) entry.cond = String(w.cond).slice(0, 120);
      if (w.bookingWindowUnverified === true) entry.bookingWindowUnverified = true;
      if (w.bookingReason) entry.bookingReason = String(w.bookingReason).slice(0, 120);
      compact.push(entry);
      if (compact.length >= 16) break;
    }
    if (!compact.length) return item;

    const active = compact.filter((w) => (!w.b || w.b >= today) && (!w.t || w.t >= today));
    if (active.length) {
      // Thẻ 32 M12 [12.1] Phương án A: lấy giá thấp nhất mọi kỳ mở bán hợp lệ (bỏ w.f <= today),
      // loại GIT / minRooms >= 2 / Early Bird / Inbound-only / chưa rõ ngày mở đặt, ưu tiên minNights <= 1.
      const standardFit = active.filter((w) => {
        if (w.bookingWindowUnverified === true) return false;
        if (w.bf && w.bf > today) return false;
        if (String(w.seg || '').toUpperCase() === 'GIT') return false;
        if (Number(w.mr || 0) >= 2) return false;
        if (Number(w.lead || 0) > 0) return false;
        if (String(w.m || '').toLowerCase() === 'inbound') return false;
        return true;
      });
      if (standardFit.length) {
        const noMinNights = standardFit.filter((w) => !(Number(w.mn || 0) >= 2));
        const pool = noMinNights.length ? noMinNights : standardFit;
        let bestWin = null;
        for (const w of pool) {
          if (!bestWin || w.p < bestWin.p) bestWin = w;
        }
        const bestMn = bestWin && Number(bestWin.mn || 0) >= 2 ? Number(bestWin.mn) : null;
        return {
          ...item,
          effectiveRateWindows: compact,
          minPrice: bestWin ? bestWin.p : item.minPrice,
          ...(bestMn ? { fromPriceMinNights: bestMn, minNightsLabel: `Tối thiểu ${bestMn} đêm` } : {})
        };
      }
      return {
        ...item,
        effectiveRateWindows: compact,
        minPrice: null
      };
    }
    const hasExplicitErw = Array.isArray(item.effectiveRateWindows) && item.effectiveRateWindows.length > 0;
    return {
      ...item,
      effectiveRateWindows: compact,
      ...(hasExplicitErw ? { minPrice: null } : {})
    };
  });
}

const MEM_CACHE = new Map();
const MAX_MEM_ENTRIES = 160;
const IN_FLIGHT = new Map();
const INVALIDATE_NONCE_CACHE = new Map();
const INVALIDATE_REPLAY_WINDOW_SEC = 300;
const MAX_NONCE_CACHE_ENTRIES = 500;
const STAFF_FRESH_GROUPS = new Set(['super_admin', 'admin', 'product_staff', 'sales']);
const GLOBAL_EPOCH_KV_KEY = 'catalog_edge_epoch:v1';
const GLOBAL_EPOCH_RAM_TTL_MS = 2000;
let GLOBAL_EPOCH_RAM = { value: '0', expMs: 0 };

async function readGlobalCatalogEpoch(kv) {
  const now = Date.now();
  if (now < GLOBAL_EPOCH_RAM.expMs) return GLOBAL_EPOCH_RAM.value;
  if (kv && typeof kv.get === 'function') {
    try {
      const val = String((await kv.get(GLOBAL_EPOCH_KV_KEY)) || '0').trim() || '0';
      GLOBAL_EPOCH_RAM = { value: val, expMs: now + GLOBAL_EPOCH_RAM_TTL_MS };
      return val;
    } catch {}
  }
  GLOBAL_EPOCH_RAM = { value: '0', expMs: now + GLOBAL_EPOCH_RAM_TTL_MS };
  return '0';
}

export async function bumpCatalogEdgeEpoch(kv, nowMs = Date.now()) {
  const nextEpoch = String(Math.max(1, Math.floor(Number(nowMs) || Date.now())));
  GLOBAL_EPOCH_RAM = { value: nextEpoch, expMs: Date.now() + GLOBAL_EPOCH_RAM_TTL_MS };
  if (kv && typeof kv.put === 'function') {
    try {
      await kv.put(GLOBAL_EPOCH_KV_KEY, nextEpoch);
    } catch {}
  }
  return nextEpoch;
}

const bumpGlobalCatalogEpoch = bumpCatalogEdgeEpoch;

function buildSyntheticCacheRequest(cacheKey) {
  return new Request(`https://tt-edge-cache.internal/v62/${encodeURIComponent(cacheKey)}`);
}

export function clearCatalogEdgeCacheForTest() {
  MEM_CACHE.clear();
  IN_FLIGHT.clear();
  INVALIDATE_NONCE_CACHE.clear();
  GLOBAL_EPOCH_RAM = { value: '0', expMs: 0 };
}

export async function invalidatePublicEdgeCaches({ edgeCache = null, vaultKey = '', hotelId = '', allIndex = false, allHotels = false } = {}) {
  const vk8 = String(vaultKey || '').trim().slice(0, 8);
  const stampAuthedKey = `stamp:authed:${vk8}`;
  const stampAnonKey = 'stamp:anon';
  const cleanHotelId = cleanId(hotelId);
  const indexLatestKey = `index:${vk8}:latest`;

  const clearedSet = new Set([
    stampAuthedKey,
    stampAnonKey,
    'public_bundle:authed:latest',
    'public_bundle:anon:latest'
  ]);
  if (allIndex) {
    clearedSet.add(indexLatestKey);
  }
  if (cleanHotelId) {
    clearedSet.add(`hotel_full:${cleanHotelId}:0:0`);
    clearedSet.add(`hotel:${cleanHotelId}:0:0`);
    clearedSet.add(`media:${cleanHotelId}:0:0`);
  }

  MEM_CACHE.delete(stampAuthedKey);
  MEM_CACHE.delete(stampAnonKey);
  MEM_CACHE.delete(indexLatestKey);

  for (const key of Array.from(MEM_CACHE.keys())) {
    const isStampKey = key.startsWith('stamp:');
    const isHiddenGidsKey = key.startsWith('hidden_gids:');
    const isPublicBundleKey = key.startsWith('public_bundle:');
    const isTicketsKey = key.startsWith('tickets:');
    const isAllotmentKey = key.startsWith('allotment_v2:');
    const isIndexKey = Boolean(allIndex && key.startsWith('index:'));
    const isAnyHotelKey = Boolean(
      allHotels && (
        key.startsWith('hotel_full:')
        || key.startsWith('hotel:')
        || key.startsWith('media:')
      )
    );
    const isHotelKey = Boolean(
      cleanHotelId && (
        key.startsWith(`hotel_full:${cleanHotelId}:`)
        || key.startsWith(`hotel:${cleanHotelId}:`)
        || key.startsWith(`media:${cleanHotelId}:`)
      )
    );
    if (isStampKey || isHiddenGidsKey || isPublicBundleKey || isTicketsKey || isAllotmentKey || isIndexKey || isHotelKey || isAnyHotelKey) {
      MEM_CACHE.delete(key);
      if (allIndex || isHotelKey || isAllotmentKey || isTicketsKey || isAnyHotelKey) clearedSet.add(key);
    }
  }

  let targetEdgeCache = edgeCache;
  if (!targetEdgeCache) {
    try {
      if (typeof caches !== 'undefined' && caches && caches.default) {
        targetEdgeCache = caches.default;
      }
    } catch {}
  }

  const clearedKeys = Array.from(clearedSet);

  if (targetEdgeCache && typeof targetEdgeCache.delete === 'function') {
    await Promise.all(clearedKeys.map(async (key) => {
      try {
        await targetEdgeCache.delete(buildSyntheticCacheRequest(key));
      } catch {}
    }));
  }

  return { clearedKeys };
}

export async function invalidateCatalogEdgeForVisibilitySync({ env = null, edgeCache = null, nowMs = Date.now() } = {}) {
  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();
  const [{ clearedKeys }, edgeEpoch] = await Promise.all([
    invalidatePublicEdgeCaches({
      edgeCache,
      vaultKey,
      allIndex: true,
      allHotels: true
    }),
    bumpGlobalCatalogEpoch(env?.TT_SEC_KV, nowMs)
  ]);
  return { clearedKeys, edgeEpoch };
}

function getMemCache(key) {
  const hit = MEM_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expMs) {
    MEM_CACHE.delete(key);
    return null;
  }
  return hit.body;
}

function setMemCache(key, body, ttlSec) {
  if (MEM_CACHE.size >= MAX_MEM_ENTRIES) {
    const firstKey = MEM_CACHE.keys().next().value;
    if (firstKey !== undefined) MEM_CACHE.delete(firstKey);
  }
  MEM_CACHE.set(key, { body, expMs: Date.now() + ttlSec * 1000 });
}

function getDefaultEdgeCache(context) {
  if (context?.edgeCache) return context.edgeCache;
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) return caches.default;
  } catch {}
  return null;
}

async function readWithEdgeCache({ cacheKey, ttlSec, swrSec = 120, edgeCache, loader, bypassRead = false }) {
  const syntheticReq = buildSyntheticCacheRequest(cacheKey);

  if (!bypassRead) {
    // 1. L1 In-Isolate RAM Cache (0ms, works on both custom domain & preview)
    const memHit = getMemCache(cacheKey);
    if (memHit !== null) {
      return { body: memHit, cacheState: 'HIT-MEM' };
    }

    // 2. L2 Cloudflare PoP caches.default (shared across isolates on custom domain ctv.timestravel.vn)
    if (edgeCache) {
      try {
        const matched = await edgeCache.match(syntheticReq);
        if (matched) {
          const text = await matched.text();
          setMemCache(cacheKey, text, Math.min(ttlSec, 60));
          return { body: text, cacheState: 'HIT' };
        }
      } catch {}
    }

    // 3. Single-flight deduplication: if 200 concurrent requests miss at once, only 1 hits Firestore!
    if (IN_FLIGHT.has(cacheKey)) {
      const sharedBody = await IN_FLIGHT.get(cacheKey);
      return { body: sharedBody, cacheState: 'HIT-COALESCED' };
    }
  }

  const populate = async () => {
    const data = await loader();
    const body = JSON.stringify(data);
    setMemCache(cacheKey, body, Math.min(ttlSec, 90));
    if (edgeCache) {
      try {
        const cacheResp = new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=${ttlSec}, s-maxage=${ttlSec}, stale-while-revalidate=${swrSec}`
          }
        });
        await edgeCache.put(syntheticReq, cacheResp);
      } catch {}
    }
    return body;
  };

  if (bypassRead) {
    const body = await populate();
    return { body, cacheState: 'BYPASS' };
  }

  const p = populate();
  IN_FLIGHT.set(cacheKey, p);
  try {
    const body = await p;
    return { body, cacheState: 'MISS' };
  } finally {
    IN_FLIGHT.delete(cacheKey);
  }
}

async function fsGetDoc(base, docPath, saToken, fetcher) {
  const res = await fetcher(`${base}/${docPath}`, {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + saToken }
  });
  if (res.status === 404) return null;
  if (!res.ok) throw Object.assign(new Error(`FS_GET_FAILED_${res.status}`), { status: res.status });
  return parseFirestoreDoc(await res.json());
}

async function fsListCollection(base, colPath, saToken, fetcher, pageSize = 100, { maxPages = 1 } = {}) {
  const safePageSize = Math.max(1, Math.min(300, Math.floor(Number(pageSize) || 100)));
  const safeMaxPages = Math.max(1, Math.min(5, Math.floor(Number(maxPages) || 1)));
  const out = [];
  let pageToken = '';

  for (let page = 0; page < safeMaxPages; page++) {
    const qs = pageToken
      ? `pageSize=${safePageSize}&pageToken=${encodeURIComponent(pageToken)}`
      : `pageSize=${safePageSize}`;
    const res = await fetcher(`${base}/${colPath}?${qs}`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + saToken }
    });
    if (res.status === 404) break;
    if (!res.ok) break;
    const data = await res.json().catch(() => null);
    const docs = Array.isArray(data?.documents) ? data.documents : [];
    for (const d of docs) {
      out.push({
        id: String(d.name || '').split('/').pop() || '',
        fields: parseFirestoreDoc(d) || {}
      });
    }
    pageToken = String(data?.nextPageToken || '').trim();
    if (!pageToken) break;
  }

  return out;
}

function parseJsonField(doc, fallback) {
  if (!doc || typeof doc.json !== 'string') return fallback;
  try {
    return JSON.parse(doc.json);
  } catch {
    return fallback;
  }
}

const DANANG_CANONICAL_ADDRESS = '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng';

function normalizeEdgeDirectory(dir) {
  if (!dir || typeof dir !== 'object') return dir;
  const next = { ...dir };
  if (Array.isArray(dir.offices)) {
    next.offices = dir.offices.map((off) => {
      if (!off || typeof off !== 'object') return off;
      const city = String(off.city || '').trim();
      const addr = String(off.address || '').trim();
      const isDaNang = /đà\s*nẵng|da\s*nang/i.test(city) || /trần\s*hưng\s*đạo|tran\s*hung\s*dao/i.test(addr);
      if (!isDaNang) return { ...off };
      if (/^465\s+trần\s*hưng\s*đạo/i.test(addr) || /^465\s+tran\s*hung\s*dao/i.test(addr)) {
        return { ...off, address: DANANG_CANONICAL_ADDRESS };
      }
      return { ...off };
    });
  }
  if (Array.isArray(dir.staff)) {
    next.staff = normalizeDirectoryStaffList(dir.staff, { ensureVerifiedActiveStaff: true });
  }
  return next;
}

export function buildPublicSalesDirectory(rawDir) {
  const rawStaff = Array.isArray(rawDir?.staff) ? rawDir.staff : [];
  const normalized = normalizeDirectoryStaffList(rawStaff, {
    includeInactive: false,
    ensureVerifiedActiveStaff: true
  });
  const out = [];
  const seen = new Set();
  for (const s of normalized) {
    if (!s || typeof s !== 'object') continue;
    if (!isStaffActiveForPublicDirectory(s)) continue;
    if (s.active === false || s.departed === true) continue;
    if (s.acceptingOrders === false) continue;
    const isSales = s.groupKey === 'sales_product' || s.acceptingOrders === true;
    if (!isSales) continue;
    const email = String(s.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push({
      staffId: String(s.staffId || '').trim().toUpperCase(),
      displayName: String(s.displayName || s.name || '').trim(),
      email,
      office: String(s.office || s.branch || s.area || '').trim(),
      roleLabel: String(s.roleLabel || s.roleDisplay || s.role || 'Sales').trim()
    });
  }
  return out;
}

function cleanRev(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 64);
}

function cleanId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
}

export function sanitizeAllotmentFundForCtv(fund = {}, visMeta = {}) {
  if (!fund || typeof fund !== 'object') return null;
  const rawNights = Array.isArray(fund.nights) ? fund.nights : [];
  const nights = rawNights
    .filter((n) => n && typeof n === 'object' && n.date)
    .map((n) => {
      const avail = (n.available !== null && n.available !== undefined && n.available !== '' && Number.isFinite(Number(n.available)))
        ? Math.max(0, Math.floor(Number(n.available)))
        : null;
      const ctvPriceRaw = n.ctvPriceVnd ?? n.ctvPrice ?? n.sellPrice ?? null;
      const ctvPriceVnd = (ctvPriceRaw !== null && ctvPriceRaw !== undefined && ctvPriceRaw !== '' && Number.isFinite(Number(ctvPriceRaw)) && Number(ctvPriceRaw) > 0)
        ? Math.round(Number(ctvPriceRaw))
        : null;
      let status = String(n.status || '').toUpperCase();
      if (!status) {
        if (avail === null) status = 'NEED_SALES_CHECK';
        else if (avail <= 0) status = 'SOLD_OUT';
        else status = 'AVAILABLE';
      }
      const isInquiryOnly = status === 'NEED_SALES_CHECK' || avail === null || (status === 'AVAILABLE' && ctvPriceVnd === null);
      const isDirectSellable = status === 'AVAILABLE' && avail !== null && avail > 0 && ctvPriceVnd !== null;
      return {
        date: String(n.date).slice(0, 10),
        roomType: String(n.roomType || fund.roomType || '').trim(),
        available: status === 'NEED_SALES_CHECK' ? null : avail,
        status,
        ctvPriceVnd,
        directSellable: isDirectSellable,
        inquiryOnly: isInquiryOnly
      };
    });
  const ctvNote = String(visMeta?.ctvNote ?? fund.ctvNote ?? '').trim();
  const resolvedOccasionRaw = String(visMeta?.occasionLabel || fund.occasionLabel || fund.occasion || '').trim();
  const occ = normalizeAllotmentOccasion(resolvedOccasionRaw);
  const hotelId = String(fund.hotelId || visMeta?.hotelId || '').trim();
  const fundId = String(fund.fundId || visMeta?.fundId || '').trim();
  return {
    compositeKey: buildAllotmentVisibilityDocId(hotelId, fundId),
    fundId,
    hotelId,
    hotelName: String(fund.hotelName || fund.fundName || '').trim(),
    fundName: String(fund.fundName || fund.hotelName || '').trim(),
    roomType: String(fund.roomType || (Array.isArray(fund.roomTypes) ? fund.roomTypes[0] : '') || '').trim(),
    roomTypes: Array.isArray(fund.roomTypes) ? fund.roomTypes.map((r) => String(r || '').trim()).filter(Boolean) : [],
    occasionLabel: occ.occasionLabel,
    occasionType: occ.occasionType,
    checkIn: String(fund.checkIn || nights[0]?.date || '').slice(0, 10),
    checkOut: String(fund.checkOut || '').slice(0, 10),
    nights,
    ctvNote,
    ctvVisible: true,
    updatedAt: String(fund.updatedAt || visMeta?.updatedAt || '')
  };
}

async function loadDynamicHiddenTabGids({ fsBase, vaultKey, epochSuffix, sa, edgeCache, fetcher, bypassRead = false }) {
  const vk8 = String(vaultKey || '').trim().slice(0, 8);
  const cacheKey = `hidden_gids:${vk8}${epochSuffix}`;
  const res = await readWithEdgeCache({
    cacheKey,
    ttlSec: 15,
    swrSec: 30,
    edgeCache,
    bypassRead,
    loader: async () => {
      const pubStampDoc = await fsGetDoc(fsBase, 'portal_public/stamp', sa, fetcher).catch(() => null);
      let metaStampDoc = null;
      if (vaultKey && (!pubStampDoc || !Array.isArray(pubStampDoc.hiddenTabGids))) {
        metaStampDoc = await fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/stamp`, sa, fetcher).catch(() => null);
      }
      return { hiddenTabGids: Array.from(extractHiddenTabGidsFromDocs(pubStampDoc, metaStampDoc)) };
    }
  });
  try {
    const parsed = JSON.parse(res.body);
    return toHiddenGidsSet(parsed?.hiddenTabGids);
  } catch {
    return new Set();
  }
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const edgeCache = getDefaultEdgeCache(context);
  const url = new URL(request.url);
  const type = String(url.searchParams.get('type') || '').toLowerCase();
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();

  if (!['stamp', 'public_bundle', 'tickets', 'index', 'hotel_full', 'hotel', 'media', 'allotment_v2'].includes(type)) {
    return jsonResponse({ ok: false, error: 'INVALID_TYPE' }, 400);
  }

  const auth = await authenticateEdgeReader(request, env, fetcher);
  if (auth.error === 'QUICK_CODE_REVOKED') {
    return jsonResponse(
      { ok: false, error: 'QUICK_CODE_REVOKED' },
      401,
      auth.clearCookieHeader ? { 'Set-Cookie': auth.clearCookieHeader } : {}
    );
  }
  if (auth.error === 'AUTH_LOCK_CHECK_UNAVAILABLE') {
    return jsonResponse(
      { ok: false, error: 'AUTH_LOCK_CHECK_UNAVAILABLE', message: auth.reason || 'Không thể xác minh trạng thái tài khoản lúc này.' },
      503
    );
  }
  if (auth.error === 'ACCOUNT_LOGIN_LOCKED') {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: auth.reason || 'Tài khoản đã bị khóa đăng nhập.' },
      403,
      auth.clearCookieHeader ? { 'Set-Cookie': auth.clearCookieHeader } : {}
    );
  }
  const requiresStrictAuth = ['index', 'hotel_full', 'hotel', 'media', 'allotment_v2'].includes(type);
  if (requiresStrictAuth && !auth.ok) {
    const isPending = auth.status === 403;
    return jsonResponse(
      { ok: false, error: isPending ? 'ACCOUNT_PENDING_APPROVAL' : 'AUTH_REQUIRED' },
      isPending ? 403 : 401
    );
  }
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503);
  }

  const getSa = () => getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const rev = cleanRev(url.searchParams.get('rev'));
  const wantsFresh = url.searchParams.get('fresh') === '1';
  const allowFreshBypass = wantsFresh
    && auth.ok
    && STAFF_FRESH_GROUPS.has(String(auth.group || ''));
  const reqIncludeExpired = ['1', 'true', 'yes'].includes(String(url.searchParams.get('includeExpired') || '').trim().toLowerCase());
  const rawPilotPersona = readPilotPersonaHeader(request);
  const isRealFounderOrSuperAdmin = Boolean(
    auth.ok
    && (
      auth.isSuperAdmin === true
      || ['super_admin', 'superadmin', 'founder', 'admin'].includes(String(auth.group || auth.role || '').trim().toLowerCase())
    )
  );
  const effectivePilotPersona = isRealFounderOrSuperAdmin ? rawPilotPersona : '';
  const ticketActor = { ...auth, pilotPersona: effectivePilotPersona };
  const canIncludeExpired = Boolean(reqIncludeExpired && auth.ok && canViewExpiredTicketsInternal(ticketActor));
  const ticketExpScope = canIncludeExpired ? 'exp1' : 'exp0';
  const globalEpoch = await readGlobalCatalogEpoch(env?.TT_SEC_KV);
  const epochSuffix = globalEpoch && globalEpoch !== '0' ? `:e${globalEpoch}` : '';

  try {
    let result;

    if (type === 'stamp') {
      const cacheKey = (auth.ok ? `stamp:authed:${vaultKey.slice(0, 8)}` : 'stamp:anon') + epochSuffix;
      result = await readWithEdgeCache({
        cacheKey,
        ttlSec: 5,
        swrSec: 10,
        edgeCache,
        bypassRead: allowFreshBypass,
        loader: async () => {
          const sa = await getSa();
          const tasks = [fsGetDoc(fsBase, 'portal_public/stamp', sa, fetcher)];
          if (auth.ok && vaultKey) {
            tasks.push(
              fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/stamp`, sa, fetcher),
              fsGetDoc(fsBase, 'portal_public/allotment_sync_status', sa, fetcher),
              fsListCollection(fsBase, 'portal_allotment_visibility', sa, fetcher, 300, { maxPages: 2 })
            );
          }
          const [pubDoc, metaDoc, alSyncDoc, alVisDocs] = await Promise.all(tasks);
          const alVisMap = {};
          for (const d of (alVisDocs || [])) {
            const docKey = String(d.id || buildAllotmentVisibilityDocId(d.fields?.hotelId, d.fields?.fundId) || '').trim();
            if (docKey) {
              alVisMap[docKey] = {
                docId: docKey,
                hotelId: String(d.fields?.hotelId || '').trim(),
                fundId: String(d.fields?.fundId || d.id || '').trim(),
                ctvVisible: d.fields?.ctvVisible === true,
                occasionLabel: String(d.fields?.occasionLabel || '').trim(),
                updatedBy: String(d.fields?.updatedBy || ''),
                updatedAt: String(d.fields?.updatedAt || '')
              };
            }
          }
          const hiddenTabGids = Array.from(extractHiddenTabGidsFromDocs(pubDoc, metaDoc));
          setMemCache(`hidden_gids:${vaultKey.slice(0, 8)}${epochSuffix}`, JSON.stringify({ hiddenTabGids }), 15);
          return {
            ok: true,
            authed: auth.ok,
            hiddenTabGids,
            publicStamp: pubDoc ? {
              publicHash: String(pubDoc.publicHash || pubDoc.updatedAt || ''),
              updatedAt: String(pubDoc.updatedAt || ''),
              ...(Array.isArray(pubDoc.hiddenTabGids) ? { hiddenTabGids: pubDoc.hiddenTabGids.map((g) => String(g).trim()).filter(Boolean) } : {})
            } : null,
            metaStamp: metaDoc ? {
              schemaVersion: Number(metaDoc.schemaVersion || 0),
              indexHash: String(metaDoc.indexHash || ''),
              metaUpdatedAt: Number(metaDoc.metaUpdatedAt || 0),
              hotelCount: Number(metaDoc.hotelCount || 0),
              updatedAt: metaDoc.updatedAt || null,
              ...(Array.isArray(metaDoc.hiddenTabGids) ? { hiddenTabGids: metaDoc.hiddenTabGids.map((g) => String(g).trim()).filter(Boolean) } : {})
            } : null,
            allotmentSync: alSyncDoc ? {
              ok: alSyncDoc.ok === true ? true : (alSyncDoc.ok === false ? false : null),
              lastSuccessAt: String(alSyncDoc.lastSuccessAt || ''),
              lastAttemptAt: String(alSyncDoc.lastAttemptAt || ''),
              fundCount: Number(alSyncDoc.fundCount || 0),
              lastError: String(alSyncDoc.lastError || '')
            } : null,
            allotmentVisibility: auth.ok ? alVisMap : null
          };
        }
      });
    } else if (type === 'public_bundle') {
      const cacheKey = `public_bundle:${auth.ok ? 'authed' : 'anon'}:${ticketExpScope}:${rev || 'latest'}${epochSuffix}`;
      result = await readWithEdgeCache({
        cacheKey,
        ttlSec: rev ? 1800 : 120,
        swrSec: 300,
        edgeCache,
        bypassRead: allowFreshBypass,
        loader: async () => {
          const sa = await getSa();
          const reads = [
            fsGetDoc(fsBase, 'portal_public/design', sa, fetcher),
            fsGetDoc(fsBase, 'portal_public/deals_index', sa, fetcher),
            fsGetDoc(fsBase, 'portal_public/inventory_index', sa, fetcher),
            fsGetDoc(fsBase, 'portal_public/landtours_index', sa, fetcher),
            fsGetDoc(fsBase, 'portal_public/tickets_index', sa, fetcher),
            fsGetDoc(fsBase, 'portal_public/incentives_index', sa, fetcher),
            fsGetDoc(fsBase, 'portal_public/supplier_memberships', sa, fetcher).catch(() => null),
            fsGetDoc(fsBase, 'portal_public/directory', sa, fetcher).catch(() => null)
          ];
          if (auth.ok) {
            reads.push(
              fsGetDoc(fsBase, 'portal_private/directory', sa, fetcher),
              fsGetDoc(fsBase, 'portal_public/allotment_sync_status', sa, fetcher),
              fsListCollection(fsBase, 'portal_allotment_visibility', sa, fetcher, 300, { maxPages: 2 })
            );
          }
          const [designDoc, dealsDoc, invDoc, ltDoc, tkDoc, incDoc, membershipDoc, pubDirDoc, privDirDoc, alSyncDoc, alVisDocs] = await Promise.all(reads);
          const privDir = auth.ok ? parseJsonField(privDirDoc, null) : null;
          const pubDir = parseJsonField(pubDirDoc, null);
          const rawDirectory = (privDir && Array.isArray(privDir.staff) && privDir.staff.length) ? privDir : pubDir;
          const directory = auth.ok ? normalizeEdgeDirectory(rawDirectory) : null;
          const publicSales = buildPublicSalesDirectory(rawDirectory);
          const supplierMemberships = sanitizeSupplierMembershipMap(membershipDoc);
          const hasSupplierMemberships = Object.keys(supplierMemberships).length > 0;
          const parsedDesign = parseJsonField(designDoc, null);
          const safeDesign = (parsedDesign && typeof parsedDesign === 'object' && !Array.isArray(parsedDesign))
            ? (hasSupplierMemberships ? { ...stripSensitiveCatalogFields(parsedDesign), supplierMemberships } : parsedDesign)
            : parsedDesign;
          const alVisMap = {};
          for (const d of (alVisDocs || [])) {
            const docKey = String(d.id || buildAllotmentVisibilityDocId(d.fields?.hotelId, d.fields?.fundId) || '').trim();
            if (docKey) {
              alVisMap[docKey] = {
                docId: docKey,
                hotelId: String(d.fields?.hotelId || '').trim(),
                fundId: String(d.fields?.fundId || d.id || '').trim(),
                ctvVisible: d.fields?.ctvVisible === true,
                occasionLabel: String(d.fields?.occasionLabel || '').trim(),
                updatedBy: String(d.fields?.updatedBy || ''),
                updatedAt: String(d.fields?.updatedAt || '')
              };
            }
          }
          const normalizedTickets = normalizeKkdayCtvTicketPricing(parseJsonField(tkDoc, null));
          const filteredTickets = filterTicketsPayloadForActor(normalizedTickets, {
            actor: ticketActor,
            includeExpired: canIncludeExpired,
            todayIso: todayVnIsoEdge()
          });
          return {
            ok: true,
            authed: auth.ok,
            design: safeDesign,
            deals: mergeSupplierMembershipsIntoItems(parseJsonField(dealsDoc, []), supplierMemberships),
            inventory: mergeSupplierMembershipsIntoItems(parseJsonField(invDoc, []), supplierMemberships),
            landtours: dedupeLandtoursById(parseJsonField(ltDoc, [])),
            tickets: filteredTickets,
            incentives: parseJsonField(incDoc, null),
            supplierMemberships,
            directory: auth.ok ? directory : null,
            publicSales,
            allotmentSync: alSyncDoc ? {
              ok: alSyncDoc.ok === true ? true : (alSyncDoc.ok === false ? false : null),
              lastSuccessAt: String(alSyncDoc.lastSuccessAt || ''),
              fundCount: Number(alSyncDoc.fundCount || 0)
            } : null,
            allotmentVisibility: auth.ok ? alVisMap : null
          };
        }
      });
    } else if (type === 'tickets') {
      const cacheKey = `tickets:${ticketExpScope}:${rev || 'latest'}${epochSuffix}`;
      result = await readWithEdgeCache({
        cacheKey,
        ttlSec: rev ? 1800 : 120,
        swrSec: 300,
        edgeCache,
        bypassRead: allowFreshBypass,
        loader: async () => {
          const sa = await getSa();
          const tkDoc = await fsGetDoc(fsBase, 'portal_public/tickets_index', sa, fetcher);
          const normalizedTickets = normalizeKkdayCtvTicketPricing(parseJsonField(tkDoc, []));
          const filteredTickets = filterTicketsPayloadForActor(normalizedTickets, {
            actor: ticketActor,
            includeExpired: canIncludeExpired,
            todayIso: todayVnIsoEdge()
          });
          return {
            ok: true,
            authed: auth.ok,
            includeExpired: canIncludeExpired,
            tickets: filteredTickets
          };
        }
      });
    } else if (type === 'allotment_v2') {
      const isStaff = STAFF_FRESH_GROUPS.has(String(auth.group || ''));
      const roleScope = isStaff ? 'staff' : 'ctv';
      const cacheKey = `allotment_v2:${roleScope}:${rev || 'latest'}${epochSuffix}`;
      result = await readWithEdgeCache({
        cacheKey,
        ttlSec: 30,
        swrSec: 60,
        edgeCache,
        bypassRead: allowFreshBypass,
        loader: async () => {
          const sa = await getSa();
          const [alSyncDoc, alVisDocs, fundDocs] = await Promise.all([
            fsGetDoc(fsBase, 'portal_public/allotment_sync_status', sa, fetcher),
            fsListCollection(fsBase, 'portal_allotment_visibility', sa, fetcher, 300, { maxPages: 2 }),
            fsListCollection(fsBase, isStaff ? 'portal_allotment_staff' : 'portal_allotment_ctv', sa, fetcher, 300, { maxPages: 2 })
          ]);
          const visByKey = new Map();
          for (const d of (alVisDocs || [])) {
            const docId = String(d.id || '').trim();
            const hotelId = String(d.fields?.hotelId || '').trim();
            const fundId = String(d.fields?.fundId || docId || '').trim();
            const compositeKey = String(d.fields?.compositeKey || buildAllotmentVisibilityDocId(hotelId, fundId) || docId).trim();
            const meta = {
              docId: docId || compositeKey,
              compositeKey,
              hotelId,
              fundId,
              hotelName: String(d.fields?.hotelName || '').trim(),
              fundName: String(d.fields?.fundName || '').trim(),
              ctvVisible: d.fields?.ctvVisible === true,
              occasionLabel: String(d.fields?.occasionLabel || '').trim(),
              ctvNote: String(d.fields?.ctvNote || '').trim(),
              updatedBy: String(d.fields?.updatedBy || ''),
              updatedAt: String(d.fields?.updatedAt || '')
            };
            if (docId) visByKey.set(docId, meta);
            if (hotelId && compositeKey && !visByKey.has(compositeKey)) {
              visByKey.set(compositeKey, meta);
            }
          }

          // Separate actual fund documents from note-only staff overlays (written under compositeKey)
          const parsedFunds = [];
          const staffNoteOverlays = new Map();
          for (const d of (fundDocs || [])) {
            const parsed = parseJsonField(d.fields, null);
            const hasPayload = Boolean(
              (parsed && typeof parsed === 'object')
              || Array.isArray(d.fields?.nights)
            );
            if (!hasPayload) {
              if (isStaff && typeof d.fields?.internalNote === 'string') {
                const nKey = String(d.id || d.fields?.compositeKey || buildAllotmentVisibilityDocId(d.fields?.hotelId, d.fields?.fundId) || '').trim();
                if (nKey) staffNoteOverlays.set(nKey, String(d.fields.internalNote).trim());
              }
              continue;
            }
            const rawFund = parsed && typeof parsed === 'object' ? parsed : d.fields;
            const fid = String(rawFund?.fundId || d.fields?.fundId || d.id || '').trim();
            if (!fid) continue;
            const hid = String(rawFund?.hotelId || d.fields?.hotelId || '').trim();
            parsedFunds.push({
              rawFund: { ...rawFund, fundId: fid, hotelId: hid },
              docFields: d.fields || {},
              docId: String(d.id || '').trim()
            });
          }

          // Dedupe legacy docId=fundId vs new docId=hotelId__fundId by compositeKey (prefer compositeKey doc, preserve ctvPriceVnd)
          const dedupByComposite = new Map();
          for (const entry of parsedFunds) {
            const cKey = buildAllotmentVisibilityDocId(entry.rawFund.hotelId, entry.rawFund.fundId) || entry.rawFund.fundId;
            const prev = dedupByComposite.get(cKey);
            if (!prev) {
              dedupByComposite.set(cKey, entry);
              continue;
            }
            const prevIsComposite = prev.docId === cKey;
            const currIsComposite = entry.docId === cKey;
            const primary = currIsComposite && !prevIsComposite ? entry : prev;
            const secondary = primary === entry ? prev : entry;
            const secPriceMap = new Map();
            for (const sn of (Array.isArray(secondary.rawFund.nights) ? secondary.rawFund.nights : [])) {
              if (!sn?.date) continue;
              const pVal = Number(sn.ctvPriceVnd);
              if (Number.isFinite(pVal) && pVal > 0) {
                secPriceMap.set(`${String(sn.date).slice(0, 10)}|${String(sn.roomType || '').trim().toUpperCase()}`, Math.round(pVal));
              }
            }
            const mergedNights = (Array.isArray(primary.rawFund.nights) ? primary.rawFund.nights : []).map((pn) => {
              const pVal = Number(pn?.ctvPriceVnd);
              if (Number.isFinite(pVal) && pVal > 0) return pn;
              const k = `${String(pn?.date || '').slice(0, 10)}|${String(pn?.roomType || '').trim().toUpperCase()}`;
              const backfilled = secPriceMap.get(k);
              return backfilled ? { ...pn, ctvPriceVnd: backfilled } : pn;
            });
            dedupByComposite.set(cKey, {
              ...primary,
              rawFund: { ...secondary.rawFund, ...primary.rawFund, nights: mergedNights }
            });
          }
          const uniqueParsedFunds = Array.from(dedupByComposite.values());

          const allFundHeaders = uniqueParsedFunds.map((x) => x.rawFund);
          const rawFunds = [];
          for (const { rawFund, docFields } of uniqueParsedFunds) {
            const fid = rawFund.fundId;
            const hid = rawFund.hotelId;
            const compositeKey = buildAllotmentVisibilityDocId(hid, fid);
            // Dual-Read Fail-Closed: NO fallback to rawFund.ctvVisible === true (new funds default OFF)
            const vis = resolveAllotmentVisibilityEntry(rawFund, visByKey, allFundHeaders);
            const resolvedOcc = normalizeAllotmentOccasion(
              vis.occasionLabel || rawFund.occasionLabel || rawFund.occasion || ''
            );

            if (!isStaff) {
              if (vis.ctvVisible !== true) continue;
              const safe = sanitizeAllotmentFundForCtv({
                ...rawFund,
                fundId: fid,
                hotelId: hid,
                occasionLabel: resolvedOcc.occasionLabel,
                occasionType: resolvedOcc.occasionType
              }, vis);
              if (safe) rawFunds.push(safe);
            } else {
              const overlayNote = staffNoteOverlays.get(compositeKey) ?? staffNoteOverlays.get(fid);
              const resolvedInternalNote = overlayNote !== undefined
                ? overlayNote
                : String(docFields?.internalNote ?? rawFund?.internalNote ?? '').trim();
              rawFunds.push({
                ...rawFund,
                compositeKey,
                fundId: fid,
                hotelId: hid,
                occasionLabel: resolvedOcc.occasionLabel,
                occasionType: resolvedOcc.occasionType,
                ctvVisible: vis.ctvVisible === true,
                ctvNote: String(vis.ctvNote || rawFund?.ctvNote || '').trim(),
                internalNote: resolvedInternalNote
              });
            }
          }
          const funds = !isStaff
            ? (alSyncDoc?.ok === false
              ? []
              : filterCtvSellableAllotment(rawFunds, { todayIso: todayVnIsoEdge(), roomsNeeded: 1, keepInquiryOnly: false }))
            : rawFunds;
          funds.sort((a, b) => String(a.hotelName || a.fundName || '').localeCompare(String(b.hotelName || b.fundName || ''), 'vi'));
          return {
            ok: true,
            roleScope,
            syncStatus: alSyncDoc ? {
              ok: alSyncDoc.ok === true ? true : (alSyncDoc.ok === false ? false : null),
              lastSuccessAt: String(alSyncDoc.lastSuccessAt || ''),
              fundCount: Number(alSyncDoc.fundCount || 0)
            } : null,
            funds
          };
        }
      });
      if (!isStaff) {
        const qCheckIn = String(url.searchParams.get('checkIn') || '').slice(0, 10);
        const qCheckOut = String(url.searchParams.get('checkOut') || '').slice(0, 10);
        const qRooms = Math.max(1, Math.floor(Number(url.searchParams.get('roomsNeeded') || 1) || 1));
        if ((ISO_DATE_RX.test(qCheckIn) && ISO_DATE_RX.test(qCheckOut)) || qRooms > 1) {
          try {
            const parsedRes = JSON.parse(result.body);
            if (parsedRes && Array.isArray(parsedRes.funds)) {
              parsedRes.funds = filterCtvSellableAllotment(parsedRes.funds, {
                checkIn: ISO_DATE_RX.test(qCheckIn) ? qCheckIn : '',
                checkOut: ISO_DATE_RX.test(qCheckOut) ? qCheckOut : '',
                roomsNeeded: qRooms,
                todayIso: todayVnIsoEdge(),
                keepInquiryOnly: false
              });
              result = { ...result, body: JSON.stringify(parsedRes) };
            }
          } catch {}
        }
      }
    } else if (type === 'index') {
      if (!vaultKey) return jsonResponse({ ok: false, error: 'VAULT_NOT_CONFIGURED' }, 503);
      const cacheKey = `index:${vaultKey.slice(0, 8)}:${rev || 'latest'}${epochSuffix}`;
      result = await readWithEdgeCache({
        cacheKey,
        ttlSec: rev ? 3600 : 30,
        swrSec: rev ? 600 : 60,
        edgeCache,
        bypassRead: allowFreshBypass,
        loader: async () => {
          const sa = await getSa();
          const [doc, mediaThumbsDoc, dynamicGids, membershipDoc] = await Promise.all([
            fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/index`, sa, fetcher),
            fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/meta/media_thumbs`, sa, fetcher).catch(() => null),
            loadDynamicHiddenTabGids({
              fsBase,
              vaultKey,
              epochSuffix,
              sa,
              edgeCache,
              fetcher,
              bypassRead: allowFreshBypass
            }),
            fsGetDoc(fsBase, 'portal_public/supplier_memberships', sa, fetcher).catch(() => null)
          ]);
          if (!doc || typeof doc.itemsJson !== 'string') return { ok: false, error: 'INDEX_EMPTY' };
          const rawItems = JSON.parse(doc.itemsJson);
          let mediaThumbsMap = null;
          if (mediaThumbsDoc && typeof mediaThumbsDoc.thumbsJson === 'string' && mediaThumbsDoc.thumbsJson.trim()) {
            try { mediaThumbsMap = JSON.parse(mediaThumbsDoc.thumbsJson); } catch { mediaThumbsMap = null; }
          }
          const supplierMemberships = sanitizeSupplierMembershipMap(membershipDoc);
          const mergedItems = mergeMediaThumbsIntoIndexItems(rawItems, mediaThumbsMap);
          const dynamicHiddenGidsSet = new Set([...dynamicGids, ...extractHiddenTabGidsFromDocs(doc)]);
          const normalizedIndexItems = normalizeIndexItemsWithEffectiveWindows(mergedItems, todayVnIsoEdge(), dynamicHiddenGidsSet);
          return {
            ok: true,
            revision: String(doc.revision || doc.updatedAt || 'fs-1'),
            indexHash: String(doc.indexHash || doc.revision || doc.updatedAt || ''),
            mediaThumbsRevision: String(mediaThumbsDoc?.revision || ''),
            schemaVersion: Number(doc.schemaVersion || 0),
            updatedAt: doc.updatedAt || null,
            hiddenTabGids: Array.from(dynamicHiddenGidsSet),
            supplierMemberships,
            items: mergeSupplierMembershipsIntoItems(normalizedIndexItems, supplierMemberships)
          };
        }
      });
    } else {
      const hotelId = cleanId(url.searchParams.get('id'));
      if (!hotelId) return jsonResponse({ ok: false, error: 'MISSING_ID' }, 400);
      if ((type === 'hotel' || type === 'hotel_full') && !vaultKey) {
        return jsonResponse({ ok: false, error: 'VAULT_NOT_CONFIGURED' }, 503);
      }
      const isStaffReader = STAFF_FRESH_GROUPS.has(String(auth.group || '').toLowerCase());
      const roleScope = isStaffReader ? 'staff' : 'ctv';
      const hHash = cleanRev(url.searchParams.get('h'));
      const mhHash = cleanRev(url.searchParams.get('mh'));
      const cacheKey = `${type}:${hotelId}:${hHash || '0'}:${mhHash || '0'}:${roleScope}${epochSuffix}`;
      result = await readWithEdgeCache({
        cacheKey,
        ttlSec: (hHash || mhHash) ? 3600 : 180,
        swrSec: 600,
        edgeCache,
        bypassRead: allowFreshBypass,
        loader: async () => {
          const sa = await getSa();
          const [hotelDoc, mediaDoc, dynamicHiddenGidsSet, membershipDoc] = await Promise.all([
            (type === 'hotel' || type === 'hotel_full')
              ? fsGetDoc(fsBase, `portal_vault/${encodeURIComponent(vaultKey)}/hotels/${encodeURIComponent(hotelId)}`, sa, fetcher)
              : Promise.resolve(null),
            (type === 'media' || type === 'hotel_full')
              ? fsGetDoc(fsBase, `portal_media/${encodeURIComponent(hotelId)}`, sa, fetcher)
              : Promise.resolve(null),
            (type === 'hotel' || type === 'hotel_full')
              ? loadDynamicHiddenTabGids({
                  fsBase,
                  vaultKey,
                  epochSuffix,
                  sa,
                  edgeCache,
                  fetcher,
                  bypassRead: allowFreshBypass
                })
              : Promise.resolve(new Set()),
            (type === 'hotel' || type === 'hotel_full')
              ? fsGetDoc(fsBase, 'portal_public/supplier_memberships', sa, fetcher).catch(() => null)
              : Promise.resolve(null)
          ]);
          const rawProduct = hotelDoc && typeof hotelDoc.productJson === 'string' ? JSON.parse(hotelDoc.productJson) : null;
          const visibilityProbe = rawProduct
            ? { ...rawProduct, id: rawProduct.id || hotelId, gid: rawProduct.gid || mediaDoc?.gid || '' }
            : { id: hotelId, gid: mediaDoc?.gid || '' };
          const isHidden = (type === 'hotel' || type === 'hotel_full')
            && isHotelHiddenByVisibility(visibilityProbe, dynamicHiddenGidsSet);
          if (isHidden && !isStaffReader) {
            return {
              ok: false,
              error: 'HOTEL_HIDDEN',
              _httpStatus: 404,
              hotelId,
              gid: String(visibilityProbe.gid || ''),
              message: 'Cơ sở lưu trú này hiện đang tạm ẩn trên File Chuẩn.'
            };
          }
          const supplierMemberships = sanitizeSupplierMembershipMap(membershipDoc);
          const rawVisibleProduct = rawProduct && (isStaffReader || !isHidden) ? rawProduct : null;
          const product = rawVisibleProduct
            ? mergeSupplierMembershipIntoProduct(rawVisibleProduct, supplierMemberships)
            : null;
          const media = mediaDoc ? {
            hotelId: String(mediaDoc.hotelId || hotelId),
            gid: String(mediaDoc.gid || ''),
            tabName: String(mediaDoc.tabName || ''),
            mediaHash: String(mediaDoc.mediaHash || ''),
            mediaStatus: String(mediaDoc.mediaStatus || 'NO_LINK'),
            sourceType: String(mediaDoc.sourceType || 'NONE'),
            sourceUrl: String(mediaDoc.sourceUrl || ''),
            lastScanAt: Number(mediaDoc.lastScanAt || 0),
            lastScanHttp: Number(mediaDoc.lastScanHttp || 0),
            drivePhotos: Array.isArray(mediaDoc.drivePhotos) ? mediaDoc.drivePhotos : [],
            customUploads: Array.isArray(mediaDoc.customUploads) ? mediaDoc.customUploads : [],
            hiddenIds: Array.isArray(mediaDoc.hiddenIds) ? mediaDoc.hiddenIds : [],
            pinnedOrder: Array.isArray(mediaDoc.pinnedOrder) ? mediaDoc.pinnedOrder : [],
            coverId: String(mediaDoc.coverId || ''),
            orderedUrls: Array.isArray(mediaDoc.orderedUrls) ? mediaDoc.orderedUrls : [],
            photoMeta: (mediaDoc.photoMeta && typeof mediaDoc.photoMeta === 'object' && !Array.isArray(mediaDoc.photoMeta)) ? mediaDoc.photoMeta : {},
            coverFit: String(mediaDoc.coverFit || ''),
            coverPosition: String(mediaDoc.coverPosition || ''),
            cardThumbUrl: String(mediaDoc.cardThumbUrl || ''),
            cardThumbUpdatedAt: String(mediaDoc.cardThumbUpdatedAt || ''),
            manualPhotoLock: mediaDoc.manualPhotoLock === true,
            mediaRev: mediaDoc.mediaRev !== undefined && mediaDoc.mediaRev !== null ? String(mediaDoc.mediaRev) : '',
            photoOrderUpdatedAt: String(mediaDoc.photoOrderUpdatedAt || '')
          } : null;
          return {
            ok: true,
            revision: hotelDoc ? String(hotelDoc.revision || hotelDoc.updatedAt || 'fs-1') : null,
            product,
            media,
            ...(isHidden ? { catalogHidden: true } : {})
          };
        }
      });
    }

    let responseStatus = 200;
    let responseBody = result.body;
    if (result.body && result.body.includes('"HOTEL_HIDDEN"')) {
      try {
        const parsedErr = JSON.parse(result.body);
        if (parsedErr && parsedErr.error === 'HOTEL_HIDDEN') {
          responseStatus = 404;
          const { _httpStatus, ...cleanErr } = parsedErr;
          void _httpStatus;
          responseBody = JSON.stringify(cleanErr);
        }
      } catch {}
    }

    return new Response(responseBody, {
      status: responseStatus,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-TT-Edge-Cache': result.cacheState
      }
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err?.message || 'EDGE_READ_FAILED' }, err?.status === 401 ? 401 : 502);
  }
}

async function checkAndRecordInvalidateNonce(kv, nonce, nowMs) {
  const nonceHash = (await sha256HexEdge(`catalog_inv:${nonce}`)).slice(0, 32);
  const ramHit = INVALIDATE_NONCE_CACHE.get(nonceHash);
  if (ramHit && ramHit > nowMs) {
    return false;
  }
  const kvKey = `replay:catalog_inv:${nonceHash}`;
  if (kv && typeof kv.get === 'function') {
    try {
      const existing = await kv.get(kvKey);
      if (existing) return false;
    } catch {
      // Ignore transient KV error and rely on isolate RAM
    }
  }
  if (!INVALIDATE_NONCE_CACHE.has(nonceHash) && INVALIDATE_NONCE_CACHE.size >= MAX_NONCE_CACHE_ENTRIES) {
    const oldest = INVALIDATE_NONCE_CACHE.keys().next().value;
    if (oldest !== undefined) INVALIDATE_NONCE_CACHE.delete(oldest);
  }
  INVALIDATE_NONCE_CACHE.set(nonceHash, nowMs + INVALIDATE_REPLAY_WINDOW_SEC * 1000);
  if (kv && typeof kv.put === 'function') {
    try {
      await kv.put(kvKey, '1', { expirationTtl: INVALIDATE_REPLAY_WINDOW_SEC });
    } catch {
      // Ignore transient KV write error
    }
  }
  return true;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const edgeCache = getDefaultEdgeCache(context);
  const nowMs = Number(context.nowMs || Date.now());
  const nowSec = Math.floor(nowMs / 1000);

  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  let body;
  try {
    body = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const action = String(body.action || '').trim().toLowerCase();
  if (action !== 'invalidate') {
    return jsonResponse({ ok: false, error: 'INVALID_ACTION' }, 400);
  }

  const hmacSecret = String(env?.TT_BRIDGE_HMAC_SECRET || '').trim();
  const expectedWebhookKey = String(env?.GAS_WEBHOOK_KEY || '').trim();
  if (!hmacSecret && !expectedWebhookKey) {
    return jsonResponse({ ok: false, error: 'INVALIDATE_AUTH_NOT_CONFIGURED' }, 503);
  }

  const rawSigHeader = String(request.headers.get('X-TT-Signature') || '').trim();
  const rawWebhookHeader = String(request.headers.get('X-TT-Webhook-Key') || '').trim();

  let authorized = false;
  let authError = 'UNAUTHORIZED';

  if (rawSigHeader && hmacSecret) {
    const cleanSig = rawSigHeader.replace(/^sha256=/i, '').trim().toLowerCase();
    const rawTs = String(
      request.headers.get('X-TT-Timestamp')
      || request.headers.get('X-TT-Ts')
      || body.ts
      || ''
    ).trim();
    const nonce = String(
      request.headers.get('X-TT-Nonce')
      || body.nonce
      || ''
    ).trim();
    const tsNum = Number(rawTs);
    const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : tsNum;

    if (!rawTs || !Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > INVALIDATE_REPLAY_WINDOW_SEC) {
      authError = 'TIMESTAMP_EXPIRED';
    } else if (!nonce || nonce.length < 4 || nonce.length > 128) {
      authError = 'INVALID_NONCE';
    } else {
      const bodyHash = await sha256HexEdge(rawBody);
      const canonical = `${rawTs}\n${nonce}\ncatalog_invalidate\n${bodyHash}`;
      const expectedSig = await hmacSha256HexEdge(canonical, hmacSecret);
      if (!timingSafeEqualStr(cleanSig, expectedSig)) {
        authError = 'INVALID_SIGNATURE';
      } else {
        const freshNonce = await checkAndRecordInvalidateNonce(env?.TT_SEC_KV, nonce, nowMs);
        if (!freshNonce) {
          authError = 'REPLAY_DETECTED';
        } else {
          authorized = true;
        }
      }
    }
  }

  if (!authorized && rawWebhookHeader && expectedWebhookKey) {
    if (timingSafeEqualStr(rawWebhookHeader, expectedWebhookKey)) {
      authorized = true;
    } else if (!rawSigHeader) {
      authError = 'INVALID_WEBHOOK_KEY';
    }
  }

  if (!authorized) {
    return jsonResponse({ ok: false, error: authError }, 401);
  }

  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();
  const hotelId = cleanId(body.hotelId || body.id || '');
  const [{ clearedKeys }, edgeEpoch] = await Promise.all([
    invalidatePublicEdgeCaches({
      edgeCache,
      vaultKey,
      hotelId,
      allIndex: true
    }),
    bumpGlobalCatalogEpoch(env?.TT_SEC_KV, nowMs)
  ]);

  return jsonResponse({
    ok: true,
    invalidated: true,
    edgeEpoch,
    clearedKeys
  });
}
