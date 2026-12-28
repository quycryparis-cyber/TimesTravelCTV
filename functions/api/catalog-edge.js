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
import { normalizeDirectoryStaffList } from '../../src/utils/StaffDirectoryRules.js';
import { dedupeLandtoursById as baseDedupeLandtoursById } from '../../src/FirestoreCatalog.js';
import { evaluateTicketRowAvailability } from '../../src/utils/TicketCatalogNormalizer.js';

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
    if (sibs.length <= 1) return w;
    const merged = { ...w };
    for (const s of sibs) {
      if (!merged.coverUrl && s.coverUrl) merged.coverUrl = s.coverUrl;
      if (!merged.thumbnail && s.thumbnail) merged.thumbnail = s.thumbnail;
      if (!merged.scheduleImageUrl && s.scheduleImageUrl) merged.scheduleImageUrl = s.scheduleImageUrl;
      if (!merged.docSource && s.docSource) merged.docSource = s.docSource;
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
      const entry = {
        f: ISO_DATE_RX.test(f) ? f : '',
        t: ISO_DATE_RX.test(t) ? t : '',
        b: ISO_DATE_RX.test(b) ? b : '',
        p
      };
      if (w.k) entry.k = String(w.k).slice(0, 24);
      compact.push(entry);
      if (compact.length >= 12) break;
    }
    if (!compact.length) return item;

    const active = compact.filter((w) => (!w.b || w.b >= today) && (!w.t || w.t >= today));
    if (active.length) {
      const current = active.filter((w) => !w.f || w.f <= today);
      const pool = current.length ? current : active;
      let bestPrice = Infinity;
      for (const w of pool) {
        if (w.p < bestPrice) bestPrice = w.p;
      }
      return {
        ...item,
        effectiveRateWindows: compact,
        minPrice: Number.isFinite(bestPrice) ? bestPrice : item.minPrice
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

async function bumpGlobalCatalogEpoch(kv, nowMs = Date.now()) {
  const nextEpoch = String(Math.max(1, Math.floor(Number(nowMs) || Date.now())));
  GLOBAL_EPOCH_RAM = { value: nextEpoch, expMs: Date.now() + GLOBAL_EPOCH_RAM_TTL_MS };
  if (kv && typeof kv.put === 'function') {
    try {
      await kv.put(GLOBAL_EPOCH_KV_KEY, nextEpoch);
    } catch {}
  }
  return nextEpoch;
}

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
            fsGetDoc(fsBase, 'portal_public/incentives_index', sa, fetcher)
          ];
          if (auth.ok) {
            reads.push(
              fsGetDoc(fsBase, 'portal_private/directory', sa, fetcher),
              fsGetDoc(fsBase, 'portal_public/directory', sa, fetcher),
              fsGetDoc(fsBase, 'portal_public/allotment_sync_status', sa, fetcher),
              fsListCollection(fsBase, 'portal_allotment_visibility', sa, fetcher, 300, { maxPages: 2 })
            );
          }
          const [designDoc, dealsDoc, invDoc, ltDoc, tkDoc, incDoc, privDirDoc, pubDirDoc, alSyncDoc, alVisDocs] = await Promise.all(reads);
          const privDir = auth.ok ? parseJsonField(privDirDoc, null) : null;
          const pubDir = auth.ok ? parseJsonField(pubDirDoc, null) : null;
          const rawDirectory = (privDir && Array.isArray(privDir.staff) && privDir.staff.length) ? privDir : pubDir;
          const directory = normalizeEdgeDirectory(rawDirectory);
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
          const filteredTickets = filterTicketsPayloadForActor(parseJsonField(tkDoc, null), {
            actor: ticketActor,
            includeExpired: canIncludeExpired,
            todayIso: todayVnIsoEdge()
          });
          return {
            ok: true,
            authed: auth.ok,
            design: parseJsonField(designDoc, null),
            deals: parseJsonField(dealsDoc, []),
            inventory: parseJsonField(invDoc, []),
            landtours: dedupeLandtoursById(parseJsonField(ltDoc, [])),
            tickets: filteredTickets,
            incentives: parseJsonField(incDoc, null),
            directory: auth.ok ? directory : null,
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
          const filteredTickets = filterTicketsPayloadForActor(parseJsonField(tkDoc, []), {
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
          const [doc, mediaThumbsDoc, dynamicGids] = await Promise.all([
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
            })
          ]);
          if (!doc || typeof doc.itemsJson !== 'string') return { ok: false, error: 'INDEX_EMPTY' };
          const rawItems = JSON.parse(doc.itemsJson);
          let mediaThumbsMap = null;
          if (mediaThumbsDoc && typeof mediaThumbsDoc.thumbsJson === 'string' && mediaThumbsDoc.thumbsJson.trim()) {
            try { mediaThumbsMap = JSON.parse(mediaThumbsDoc.thumbsJson); } catch { mediaThumbsMap = null; }
          }
          const mergedItems = mergeMediaThumbsIntoIndexItems(rawItems, mediaThumbsMap);
          const dynamicHiddenGidsSet = new Set([...dynamicGids, ...extractHiddenTabGidsFromDocs(doc)]);
          return {
            ok: true,
            revision: String(doc.revision || doc.updatedAt || 'fs-1'),
            indexHash: String(doc.indexHash || doc.revision || doc.updatedAt || ''),
            mediaThumbsRevision: String(mediaThumbsDoc?.revision || ''),
            schemaVersion: Number(doc.schemaVersion || 0),
            updatedAt: doc.updatedAt || null,
            hiddenTabGids: Array.from(dynamicHiddenGidsSet),
            items: normalizeIndexItemsWithEffectiveWindows(mergedItems, todayVnIsoEdge(), dynamicHiddenGidsSet)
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
          const [hotelDoc, mediaDoc, dynamicHiddenGidsSet] = await Promise.all([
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
              : Promise.resolve(new Set())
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
          const product = rawProduct && (isStaffReader || !isHidden) ? rawProduct : null;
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
