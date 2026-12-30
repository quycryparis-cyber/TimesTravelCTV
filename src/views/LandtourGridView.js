/* TimesTravelCTV v6.8.28 | Landtour V2 Compact Catalog Grid & Data Normalizer (#11 + #18 P1)
 * - Desktop: 3-column grid (>= 1200px), 2-column tablet, 16:9 cover (125-150px, ~250px total card height)
 * - Mobile: 1-column compact horizontal rows (90-110px square thumb left, info/price right, 120-140px tall, >= 3 cards in 390x844)
 * - Default cover crops top scenic photo from the 6 official WebP itinerary images via CSS object-fit: cover; object-position: top center
 * - Admin custom cover button isolated from vertical scheduleImageUrl
 * - Ba Na Hills 4-group price splitter (strips 'BÀ NÀ 1.1.25' & glued audience strings from title)
 * - Linh Ung - Ngu Hanh Son - Hoi An (13:30-21:00) cleanly separated from DN - Ngu Hanh Son - Hoi An
 * - Rung Dua - Hoi An strictly shows 'Cần kiểm giá' (never auto-attaches 750.000đ) unless priceVerified === true
 * - Zero Unicode Emoji
 */

import { formatPrice } from '../PortalData.js';
import {
  parseLandtourPriceValue,
  isExplicitFreeLandtourPrice,
  normalizeLandtourPriceRow,
  filterDuplicateLandtourRows,
  isValidLandtourItineraryImageUrl,
  normalizeCanonicalLandtourBlocks,
  isLandtourDiscontinued,
  evaluateLandtourDateAndTetPricing,
  LANDTOUR_TET_2027_BLACKOUT_DATES
} from '../utils/LandtourPricingSchema.js';
import {
  resolveLandtourItineraryKey,
  resolveLandtourItineraryImage,
  resolveLandtourCoverImage,
  getRuntimeLandtourItineraryOverrides,
  getRuntimeLandtourCoverOverrides
} from './LandtourDocViewer.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';
import { buildCanonicalProductUrl } from '../utils/ProductShareLinks.js';
import {
  addServiceToSharedCart,
  resolveServiceCartScopeKey
} from './ServiceCartDrawer.js';

const BLOCKED_COVER_ROLES = new Set(['ctv', 'sales', 'accountant', 'viewer', 'guest', 'ctv_pilot', 'pilot_ctv']);
const ALLOWED_COVER_ROLES = new Set(['admin', 'super_admin', 'product_staff', 'content_editor', 'founder']);

function readActivePilotPersona(options = {}) {
  const explicit = String(options?.pilotPersona || options?.user?.pilotPersona || '').trim().toLowerCase();
  if (explicit) return explicit;
  try {
    return String(globalThis?.sessionStorage?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

/**
 * T21-M04.1: Strictly gates Landtour cover upload/edit button.
 * Always returns false for CTV, Sales, Accountant, CTV Pilot / Sales Pilot personas,
 * read-only contexts, or anyone lacking explicit content-editing authorization.
 */
export function canEditLandtourCover(options = {}) {
  if (!options || typeof options !== 'object') return false;
  if (options.readOnly === true || options.canEditCover === false) return false;
  const persona = readActivePilotPersona(options);
  if (persona && BLOCKED_COVER_ROLES.has(persona)) return false;

  // v6.11.47: 1:1 PHÂN QUYỀN (J=TRUE && AT=TRUE -> design_media) allows editing cover photos for any active staffRole
  if (options.user?.permissions?.design_media === true || options.user?.permissions?.write_content === true) {
    return true;
  }

  const roleCandidates = [
    options.role,
    options.staffRole,
    options.user?.staffRole,
    options.user?.role
  ].map((r) => String(r || '').trim().toLowerCase()).filter(Boolean);

  if (roleCandidates.some((r) => BLOCKED_COVER_ROLES.has(r))) return false;
  if (options.canWriteContent === false && options.canEditCover !== true && options.isAdmin !== true && options.isSuperAdmin !== true) {
    return false;
  }

  const canWriteFn = typeof options.canWriteContent === 'function' ? Boolean(options.canWriteContent()) : Boolean(options.canWriteContent);
  const userCanEdit = Boolean(
    options.user?.isSuperAdmin
    || options.user?.isAdmin
    || options.user?.permissions?.content === true
    || options.user?.permissions?.design_media === true
  );
  const roleAllowed = roleCandidates.some((r) => ALLOWED_COVER_ROLES.has(r));

  return Boolean(
    options.canEditCover === true
    || canWriteFn
    || options.isAdmin === true
    || options.isSuperAdmin === true
    || userCanEdit
    || roleAllowed
  );
}

const VERSION_LABEL_RE = /\b(?:BÀ\s*NÀ|BA\s*NA|NGŨ\s*HÀNH\s*SƠN|NGU\s*HANH\s*SON|NÚI\s*THẦN\s*TÀI|NUI\s*THAN\s*TAI|CÙ\s*LAO\s*CHÀM|CU\s*LAO\s*CHAM|HUẾ|HUE|RỪNG\s*DỪA|RUNG\s*DUA)\s*\d{1,2}\.\d{1,2}\.\d{2,4}\b/giu;
const STANDALONE_VER_DATE_RE = /\s*(?:[-–—|/·]?\s*)?\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g;
const GLUED_AUDIENCE_RE = /\s*(?:[-–—|/·:]*\s*)?(?:Khách\s+Việt\s+Nam|Khách\s+Quốc\s+tế|Khách\s+Đà\s+Nẵng|Khách\s+nước\s+ngoài|Người\s+lớn|Trẻ\s+em|Có\s+buffet|Không\s+buffet)\b[\s\S]*$/iu;
const OLD_NHS_TIME_RE = /\b16(?::00|h00|h)\s*[–—-]\s*21(?::00|h00|h)\b/gi;
const LINH_UNG_TIME = '13:30–21:00';
const LEADING_BULLET_RE = /^(?:\s*(?:[\u2022\u25AA\u25AB\u25CF\u25E6\u25C6\u25C7\u25A0\u25A1\u2713\u2714\u27A4\u27A2\u25B8\u25BA*]+|[-–—]+|\+(?=\s))\s*)+/;

const TOUR_NOTE_SIGNATURES = Object.freeze([
  { key: 'dn-ba-na-hills', rx: /\b(?:BA\s+NA|CAU\s+VANG|SUN\s+WORLD\s+BA\s+NA)\b/i },
  { key: 'dn-cu-lao-cham', rx: /\b(?:CU\s+LAO\s+CHAM|CANO\s+CAO\s+TOC|LAN\s+NGAM\s+SAN\s+HO)\b/i },
  { key: 'dn-nui-than-tai', rx: /\b(?:NUI\s+THAN\s+TAI|THAN\s+TAI|SUOI\s+KHOANG\s+NONG)\b/i },
  { key: 'dn-hue', rx: /\b(?:CO\s+DO\s+HUE|DAI\s+NOI|LANG\s+KHAI\s+DINH|TOUR\s+HUE|DI\s+HUE|CHUA\s+THIEN\s+MU)\b/i },
  { key: 'dn-rung-dua-hoi-an', rx: /\b(?:RUNG\s+DUA|BAY\s+MAU|THUYEN\s+THUNG)\b/i },
  { key: 'dn-ngu-hanh-son-hoi-an', rx: /\b(?:NGU\s+HANH\s+SON|LINH\s+UNG|CHUA\s+LINH\s+UNG)\b/i },
  { key: 'dn-vinpearl', rx: /\b(?:VINPEARL|VINWONDERS?|NAM\s+HOI\s+AN)\b/i }
]);

const BA_NA_GROUP_DEFS = Object.freeze([
  { key: 'vn_buffet', label: 'Khách Việt Nam (Có Buffet)', market: 'vn', buffet: true },
  { key: 'vn_no_buffet', label: 'Khách Việt Nam (Không Buffet)', market: 'vn', buffet: false },
  { key: 'intl_buffet', label: 'Khách Quốc tế (Có Buffet)', market: 'intl', buffet: true },
  { key: 'intl_no_buffet', label: 'Khách Quốc tế (Không Buffet)', market: 'intl', buffet: false }
]);

function foldAscii(raw) {
  return String(raw || '')
    .normalize('NFC')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripVersionLabels(raw) {
  return String(raw || '')
    .normalize('NFC')
    .replace(VERSION_LABEL_RE, ' ')
    .replace(STANDALONE_VER_DATE_RE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—|/·:\s]+|[-–—|/·:\s]+$/g, '')
    .trim();
}

function cleanShortTourTitle(rawTitle) {
  let s = String(rawTitle || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!s) return 'Chương trình tour';
  s = s.replace(GLUED_AUDIENCE_RE, '').trim();
  s = stripVersionLabels(s);
  s = s.replace(/\s{2,}/g, ' ').replace(/[-–—|/·:\s]+$/g, '').trim();
  return s || 'Chương trình tour';
}

function classifyBaNaRow(label, row = null) {
  const f = foldAscii(label);
  const isInfant = Boolean(
    (row && isExplicitFreeLandtourPrice(row))
    || /\b(?:EM\s+BE|DUOI\s+1\s*M|MIEN\s+PHI|INFANT|FREE)\b/.test(f)
  );
  const isIntl = !isInfant && /\b(?:QUOC\s+TE|NUOC\s+NGOAI|INBOUND|FOREIGN|FOREIGNER|QT)\b/.test(f);
  const isLocalDn = !isInfant && /\b(?:NGUOI\s+DA\s+NANG|KHACH\s+DA\s+NANG|NOI\s+TINH)\b/.test(f);
  const isVn = !isInfant && !isIntl && (/\b(?:VIET\s+NAM|NOI\s+DIA|VN|DOMESTIC)\b/.test(f) || isLocalDn);
  const isNoBuffet = /\b(?:KHONG\s+(?:AN\s+)?BUFFET|KO\s+BUFFET|CHUA\s+BUFFET|NO\s+BUFFET|KHONG\s+AN\s+TRUA)\b/.test(f);
  const isBuffet = !isNoBuffet && /\b(?:CO\s+(?:AN\s+)?BUFFET|BUFFET|AN\s+TRUA|TRON\s+GOI)\b/.test(f);
  const fNoQuocTe = f.replace(/\bQUOC\s+TE\b/g, 'INTERNATIONAL');
  const isChild = !isInfant && /\b(?:TRE\s+EM|TE|1M\s*[-–]?\s*1M4|CHILD)\b/.test(fNoQuocTe);

  let groupKey = 'other';
  if (isInfant) groupKey = 'infant_free';
  else if (isIntl && isNoBuffet) groupKey = 'intl_no_buffet';
  else if (isIntl) groupKey = 'intl_buffet';
  else if (isVn && isNoBuffet) groupKey = 'vn_no_buffet';
  else if (isVn) groupKey = 'vn_buffet';
  else if (isNoBuffet) groupKey = 'vn_no_buffet';
  else if (isBuffet) groupKey = 'vn_buffet';

  return { groupKey, isIntl, isVn, isBuffet, isNoBuffet, isChild, isInfant };
}

function splitGluedBaNaText(text) {
  const s = String(text || '').normalize('NFC').replace(VERSION_LABEL_RE, ' ').trim();
  if (!s) return [];
  const segRegex = /(Khách\s+Việt\s+Nam|Khách\s+Quốc\s+tế|Khách\s+nước\s+ngoài|Khách\s+Đà\s+Nẵng|Trẻ\s+em(?:\s*1m\s*[-–]\s*1m4)?|Em\s+bé(?:\s*dưới\s*1m)?|Người\s+lớn)/giu;
  const matches = [...s.matchAll(segRegex)];
  if (!matches.length) return [];

  const rows = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : s.length;
    const chunk = s.slice(start, end).replace(/^[|·/;\-\s]+|[|·/;\-\s]+$/g, '').trim();
    if (!chunk) continue;
    const parsedPrice = parseLandtourPriceValue(chunk);
    const label = chunk
      .replace(/[:\-–—]?\s*\d{1,3}(?:[.,]\d{3})+\s*(?:đ|vnd|vnđ)?(?:\s*\/\s*khách)?/giu, '')
      .replace(/\s+/g, ' ')
      .replace(/[-–—:|/\s]+$/g, '')
      .trim();
    if (!label) continue;
    rows.push(normalizeLandtourPriceRow({
      label,
      retailPrice: parsedPrice.amount,
      agencyPrice: parsedPrice.amount,
      isFree: parsedPrice.isFree ? true : undefined,
      unit: 'khách'
    }));
  }
  return rows;
}

/**
 * Splits & normalizes ĐN – Bà Nà Hills title and 4 clean price groups:
 * 1. Khách Việt Nam (Có Buffet)
 * 2. Khách Việt Nam (Không Buffet)
 * 3. Khách Quốc tế (Có Buffet)
 * 4. Khách Quốc tế (Không Buffet)
 * Preserves explicit free rows (e.g. Em bé dưới 1m = 0đ / isFree: true) and null (missing) without coercion.
 * Strips version markers like 'BÀ NÀ 1.1.25' and glued audience strings from the title.
 */
export function splitBaNaPriceGroups(rawTitle, rawPrices = []) {
  const cleanTitle = cleanShortTourTitle(rawTitle);
  const inputPrices = Array.isArray(rawPrices) ? rawPrices : [];

  let flatRows = [];
  for (const row of inputPrices) {
    if (!row || typeof row !== 'object') continue;
    const rawLabel = String(row.label || '').normalize('NFC').replace(VERSION_LABEL_RE, ' ').replace(/\s+/g, ' ').trim();

    // If a single row glued multiple audience segments together without explicit distinct prices, split it
    const multiAudience = (rawLabel.match(/(?:Khách\s+Việt\s+Nam|Khách\s+Quốc\s+tế|Khách\s+nước\s+ngoài)/giu) || []).length > 1;
    if (multiAudience) {
      const splitRows = splitGluedBaNaText(rawLabel);
      if (splitRows.length) {
        flatRows.push(...splitRows);
        continue;
      }
    }

    flatRows.push(normalizeLandtourPriceRow({
      ...row,
      label: rawLabel || 'Tiêu chuẩn'
    }));
  }

  // Also rescue glued segments from rawTitle ONLY if inputPrices was empty
  if (!flatRows.length && typeof rawTitle === 'string') {
    const m = rawTitle.match(GLUED_AUDIENCE_RE);
    if (m && m[0]) {
      flatRows = splitGluedBaNaText(m[0]);
    }
  }

  const buckets = new Map();
  for (const def of BA_NA_GROUP_DEFS) {
    buckets.set(def.key, {
      key: def.key,
      label: def.label,
      market: def.market,
      buffet: def.buffet,
      rows: [],
      minAgencyPrice: null,
      minRetailPrice: null
    });
  }
  const infantRows = [];
  const extraRows = [];

  // Track last market context for child rows like "Trẻ em 1m-1m4" following a market row
  let lastGroupKey = 'vn_buffet';

  for (const r of flatRows) {
    const cls = classifyBaNaRow(r.label, r);
    if (cls.isInfant) {
      infantRows.push(r);
      continue;
    }
    let targetKey = cls.groupKey;
    if (targetKey === 'other' && cls.isChild) {
      targetKey = lastGroupKey;
    }
    if (buckets.has(targetKey)) {
      lastGroupKey = targetKey;
      const b = buckets.get(targetKey);
      b.rows.push(r);
      const effAgency = (r.agencyPrice !== null && r.agencyPrice > 0)
        ? r.agencyPrice
        : ((r.retailPrice !== null && r.retailPrice > 0) ? r.retailPrice : null);
      if (effAgency !== null && effAgency > 0 && (b.minAgencyPrice === null || effAgency < b.minAgencyPrice)) {
        b.minAgencyPrice = effAgency;
      }
      if (r.retailPrice !== null && r.retailPrice > 0 && (b.minRetailPrice === null || r.retailPrice < b.minRetailPrice)) {
        b.minRetailPrice = r.retailPrice;
      }
    } else {
      extraRows.push(r);
    }
  }

  const groups = [...buckets.values()].filter((g) => g.rows.length > 0);
  if (infantRows.length) {
    groups.push({
      key: 'infant_free',
      label: 'Em bé dưới 1m (Miễn phí)',
      market: 'all',
      buffet: null,
      isFree: true,
      rows: infantRows,
      minAgencyPrice: 0,
      minRetailPrice: 0
    });
  }
  if (extraRows.length) {
    const agencyNums = extraRows
      .filter((x) => !x.isFree)
      .map((x) => (x.agencyPrice !== null && x.agencyPrice > 0 ? x.agencyPrice : x.retailPrice))
      .filter((n) => typeof n === 'number' && n > 0);
    const retailNums = extraRows
      .filter((x) => !x.isFree)
      .map((x) => x.retailPrice)
      .filter((n) => typeof n === 'number' && n > 0);
    groups.push({
      key: 'other',
      label: 'Tùy chọn khác',
      market: 'other',
      buffet: null,
      rows: extraRows,
      minAgencyPrice: agencyNums.length ? Math.min(...agencyNums) : null,
      minRetailPrice: retailNums.length ? Math.min(...retailNums) : null
    });
  }

  return {
    cleanTitle,
    groups,
    prices: flatRows
  };
}

function detectMentionedTourKeys(lineText) {
  const f = foldAscii(lineText);
  if (!f) return [];
  const hits = [];
  for (const sig of TOUR_NOTE_SIGNATURES) {
    if (sig.rx.test(f)) hits.push(sig.key);
  }
  return hits;
}

/**
 * Filters mixed Landtour notes / child policy lines so ONLY notes belonging to `tourName`
 * (or tour-agnostic general notes) are kept; notes naming a different tour are excluded.
 */
export function filterTourNotesForTour(tourName, allNotes) {
  const rawList = Array.isArray(allNotes)
    ? allNotes
    : (typeof allNotes === 'string' && allNotes.trim() ? allNotes.split(/\r?\n/) : []);

  if (!rawList.length) return [];

  const targetKey = resolveLandtourItineraryKey({ title: tourName });
  const out = [];
  const seen = new Set();

  for (const entry of rawList) {
    const rawStr = typeof entry === 'string' ? entry : String(entry?.text || entry?.note || '');
    const parts = rawStr.normalize('NFC').split(/\r?\n/);
    for (const part of parts) {
      const rawLine = part.replace(LEADING_BULLET_RE, '').trim();
      if (!rawLine) continue;

      // Detect tour mentions BEFORE stripping version labels (e.g. 'Bà Nà 1.1.25')
      const mentioned = detectMentionedTourKeys(rawLine);
      if (mentioned.length > 0 && targetKey) {
        if (!mentioned.includes(targetKey)) continue;
      }

      const cleaned = rawLine
        .replace(STANDALONE_VER_DATE_RE, ' ')
        .replace(/\s+:/g, ':')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) continue;

      const dedupeKey = cleaned.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push(cleaned);
    }
  }

  return out;
}

function detectLinhUngVsNhsVariant(lt) {
  const fTitle = foldAscii(`${lt?.title || ''} ${lt?.name || ''}`);
  const fAll = foldAscii(`${lt?.title || ''} ${lt?.name || ''} ${lt?.shortDesc || ''} ${lt?.programCellText || ''}`);
  if (/\bLINH\s+UNG\b/.test(fTitle) || /\bCHUA\s+LINH\s+UNG\b/.test(fAll) || String(lt?.tourKey || '').trim() === 'dn-linh-ung-nhs-hoi-an') {
    return 'linh-ung-nhs-hoi-an';
  }
  if (/\bNGU\s+HANH\s+SON\b/.test(fTitle)) {
    return 'nhs-hoi-an';
  }
  return '';
}

function resolveKindBadgeLabel(lt) {
  if (lt?.kind === 'package') return 'Tour trọn gói';
  const f = foldAscii(`${lt?.title || ''} ${lt?.shortDesc || ''} ${lt?.departure || ''}`);
  if (/\b(?:BA\s+NA|NUI\s+THAN\s+TAI|THAN\s+TAI|HUE)\b/.test(f)) return 'Tour trong ngày';
  return 'Tour ghép';
}

/**
 * Formats a concise guest-group label for the lowest positive price row shown next to "Giá CTV từ ..."
 * on Landtour catalog cards (T27-M04).
 */
export function formatCompactLandtourGuestGroupLabel(row) {
  if (!row || typeof row !== 'object') return '';
  let label = String(row.label || row.item || row.name || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  const rawCondition = String(row.condition || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();

  if (!label || /^tiêu\s*chuẩn$/iu.test(label)) {
    return rawCondition ? rawCondition.split(/\s*[·|]\s*/)[0].trim() : '';
  }

  label = label
    .replace(/\bViệt\s+Nam\b/giu, 'VN')
    .replace(/\s*[·|]\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();

  if (rawCondition) {
    const primaryCond = rawCondition.split(/\s*[·|]\s*/)[0].trim();
    const isChildOrInfant = /(?:trẻ\s*em|em\s*bé)/iu.test(label);
    const hasAgeOrHeightInLabel = /(?:\d+\s*[-–]\s*<?\d+|\b\d+\s*tuổi\b|\b1[.,]4\s*m\b|dưới\s*1)/iu.test(label);
    const isConciseRange = /^(?:(?:\d+(?:[.,]\d+)?\s*[-–]\s*<?\s*\d+(?:[.,]\d+)?\s*(?:tuổi|m))|(?:dưới|trên|từ(?:\s*đủ)?)\s+\d+(?:[.,]\d+)?\s*(?:tuổi|m)|5\s*[-–]\s*dưới\s*9\s*tuổi)$/iu.test(primaryCond);
    if (isChildOrInfant && !hasAgeOrHeightInLabel && isConciseRange) {
      label = `${label} · ${primaryCond}`;
    }
  }

  return label;
}

/**
 * Pure Landtour V2 normalizer (#11 + #18 P1):
 * - Separates Linh Ung - Ngu Hanh Son - Hoi An (13:30-21:00) from DN - Ngu Hanh Son - Hoi An
 * - Splits Ba Na Hills 4 price groups & strips 'BÀ NÀ 1.1.25' / glued audience strings
 * - Guards Rung Dua - Hoi An -> 'Cần kiểm giá' unless priceVerified === true (never auto-attaches 750.000đ)
 * - Resolves coverUrl separately from vertical scheduleImageUrl (auto-crops top scenic photo from 6 official WebP itineraries)
 * - Filters tour notes/childPolicy to only notes matching this tour
 */
export function normalizeLandtourItemV2(lt, opts = {}) {
  if (!lt || typeof lt !== 'object') {
    return {
      id: '',
      kind: 'landtour',
      tourKey: '',
      tourVariant: '',
      title: 'Chương trình tour',
      rawTitle: '',
      destination: '',
      departure: '',
      badgeLabel: 'Tour ghép',
      shortDesc: '',
      coverUrl: '',
      coverSource: 'none',
      isCroppedFromItinerary: false,
      scheduleImageUrl: '',
      prices: [],
      priceGroups: [],
      minAgencyPrice: null,
      minAgencyPriceGuestLabel: '',
      priceStatus: 'CONTACT',
      priceDisplay: 'Liên hệ',
      priceDisplayWithGuest: 'Liên hệ',
      canBookDirect: true,
      childPolicyLines: [],
      noteLines: []
    };
  }

  const designOverrides = opts.designOverrides !== undefined
    ? opts.designOverrides
    : (opts.design || {
        landtourItineraryImages: getRuntimeLandtourItineraryOverrides() || {},
        landtourCoverImages: getRuntimeLandtourCoverOverrides() || {}
      });

  const rawTitle = String(lt.title || lt.name || '').normalize('NFC').trim();
  const tourKey = resolveLandtourItineraryKey(lt) || String(lt.tourKey || '').trim();
  const isCanonicalNew = lt.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI' || String(lt.sourceGid || '') === '878309545';
  const isBaNa = tourKey === 'dn-ba-na-hills';
  const isRungDua = tourKey === 'dn-rung-dua-hoi-an';
  const nhsVariant = detectLinhUngVsNhsVariant(lt);

  let cleanTitle = cleanShortTourTitle(rawTitle);
  let normalizedPrices = Array.isArray(lt.prices)
    ? lt.prices.map((r) => normalizeLandtourPriceRow({
        ...(r && typeof r === 'object' ? r : {}),
        label: stripVersionLabels(r?.label || 'Tiêu chuẩn') || 'Tiêu chuẩn'
      }))
    : [];
  let priceGroups = [];

  if (isBaNa) {
    const baNa = splitBaNaPriceGroups(rawTitle, lt.prices);
    cleanTitle = baNa.cleanTitle;
    normalizedPrices = baNa.prices;
    priceGroups = baNa.groups;
  }

  // Departure time handling: preserve locked canonical Sheet times; rewrite legacy Linh Ung 16:00-21:00 -> 13:30-21:00
  let departure = String(lt.departure || lt.schedule || lt.timeSlot || '').normalize('NFC').trim();
  if (nhsVariant === 'linh-ung-nhs-hoi-an' && !isCanonicalNew) {
    if (!departure || OLD_NHS_TIME_RE.test(departure)) {
      OLD_NHS_TIME_RE.lastIndex = 0;
      departure = departure ? departure.replace(OLD_NHS_TIME_RE, LINH_UNG_TIME) : LINH_UNG_TIME;
    }
    OLD_NHS_TIME_RE.lastIndex = 0;
    cleanTitle = cleanTitle.replace(OLD_NHS_TIME_RE, LINH_UNG_TIME);
    OLD_NHS_TIME_RE.lastIndex = 0;
  }

  const cleanShortDesc = isCanonicalNew ? '' : stripVersionLabels(lt.shortDesc || '');
  const scheduleImg = resolveLandtourItineraryImage(lt, designOverrides);
  const coverImg = resolveLandtourCoverImage(lt, designOverrides);
  const rawScheduleUrl = String(lt.scheduleImageUrl || '').trim();
  const safeFallbackScheduleUrl = (isValidLandtourItineraryImageUrl(rawScheduleUrl) || /^assets\/[^\s"'<>]+$/i.test(rawScheduleUrl))
    ? rawScheduleUrl
    : '';

  // Price computation + Rừng Dừa strict 'Cần kiểm giá' guard (unlocked when priceVerified === true or canonical File Chuẩn)
  let minAgencyPrice = null;
  let minAgencyPriceGuestLabel = '';
  let priceStatus = 'CONTACT';
  let priceDisplay = 'Liên hệ';
  let canBookDirect = true;

  if (isRungDua && lt.priceVerified !== true && !isCanonicalNew) {
    // Strip any unverified / mismatched 750.000đ price from display until verified on File Chuẩn
    normalizedPrices = [];
    priceGroups = [];
    minAgencyPrice = null;
    priceStatus = 'NEEDS_PRICE_CHECK';
    priceDisplay = 'Cần kiểm giá';
    canBookDirect = false;
  } else {
    const pricedCandidates = [];
    for (const p of normalizedPrices) {
      if (!p || p.isFree) continue;
      const eff = (typeof p.agencyPrice === 'number' && Number.isFinite(p.agencyPrice) && p.agencyPrice > 0)
        ? p.agencyPrice
        : ((typeof p.retailPrice === 'number' && Number.isFinite(p.retailPrice) && p.retailPrice > 0) ? p.retailPrice : null);
      if (eff !== null && eff > 0) {
        pricedCandidates.push({ price: eff, row: p });
      }
    }
    if (pricedCandidates.length) {
      pricedCandidates.sort((a, b) => a.price - b.price);
      minAgencyPrice = pricedCandidates[0].price;
      minAgencyPriceGuestLabel = formatCompactLandtourGuestGroupLabel(pricedCandidates[0].row);
      priceStatus = 'OK';
      priceDisplay = formatPrice(minAgencyPrice);
    }
  }

  const canonicalBlocks = isCanonicalNew ? normalizeCanonicalLandtourBlocks(lt) : null;
  const childPolicyLines = isCanonicalNew ? [] : filterTourNotesForTour(cleanTitle, lt.childPolicy);
  const noteLines = isCanonicalNew
    ? canonicalBlocks.notes
    : filterTourNotesForTour(cleanTitle, lt.notes);

  const todayIso = String(opts.todayIso || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)).slice(0, 10);
  const validToIso = /^\d{4}-\d{2}-\d{2}$/.test(String(lt.validTo || '').trim()) ? String(lt.validTo).trim() : '';
  const isExpired = Boolean(lt.isExpired === true || (validToIso && todayIso && validToIso < todayIso));
  const discontinued = isLandtourDiscontinued(lt);

  return {
    ...lt,
    ...(isCanonicalNew ? {
      includes: canonicalBlocks.includes.join('\n'),
      excludes: canonicalBlocks.excludes.join('\n'),
      notes: canonicalBlocks.notes.join('\n'),
      childPolicy: '',
      surcharges: ''
    } : {}),
    id: String(lt.id || ''),
    kind: lt.kind === 'package' ? 'package' : 'landtour',
    tourKey,
    tourVariant: nhsVariant || tourKey,
    title: cleanTitle,
    rawTitle,
    destination: String(lt.destination || 'Đà Nẵng').normalize('NFC').trim(),
    departure: departure || 'Theo lịch trình',
    badgeLabel: resolveKindBadgeLabel(lt),
    shortDesc: cleanShortDesc,
    coverUrl: coverImg?.url || '',
    coverSource: coverImg?.source || 'none',
    isCroppedFromItinerary: Boolean(coverImg?.isCroppedFromItinerary),
    scheduleImageUrl: scheduleImg?.url || safeFallbackScheduleUrl,
    prices: normalizedPrices,
    priceGroups,
    minAgencyPrice,
    minAgencyPriceGuestLabel,
    priceStatus,
    priceDisplay,
    priceDisplayWithGuest: (minAgencyPrice && minAgencyPrice > 0 && minAgencyPriceGuestLabel)
      ? `${priceDisplay} (${minAgencyPriceGuestLabel})`
      : priceDisplay,
    canBookDirect: (isExpired || discontinued) ? false : canBookDirect,
    isExpired,
    discontinued,
    active: !discontinued && lt.active !== false,
    status: discontinued ? 'INACTIVE' : (lt.status || 'ACTIVE'),
    childPolicyLines,
    noteLines
  };
}

export function openLandtourBookingRequest(item, bookingCtx = {}, opts = {}) {
  const norm = item && typeof item === 'object' ? item : {};
  const ctx = bookingCtx && typeof bookingCtx === 'object' ? bookingCtx : {};
  const departureDate = normalizeBookingTextNfc(ctx.departureDate || ctx.useDate || ctx.stayDates || '').trim();
  const guardEval = evaluateLandtourDateAndTetPricing({
    tour: norm,
    useDate: departureDate,
    paidPaxCount: Math.max(1, Math.floor(Number(ctx.pax || 1)))
  });
  if (guardEval.blocked) {
    return {
      ok: false,
      blocked: true,
      error: guardEval.errorCode,
      message: guardEval.message
    };
  }
  const modalOpener = typeof opts.openBookingModal === 'function'
    ? opts.openBookingModal
    : openSharedBookingRequestModal;
  const pickup = normalizeBookingTextNfc(ctx.pickup || '').trim();
  const pax = Math.max(1, Math.floor(Number(ctx.pax || 1)));
  const priceGroupLabel = normalizeBookingTextNfc(ctx.priceGroupLabel || '').trim();
  const unitPrice = Number.isFinite(Number(ctx.unitPrice)) && Number(ctx.unitPrice) > 0
    ? Math.round(Number(ctx.unitPrice))
    : (norm.canBookDirect !== false && Number.isFinite(Number(norm.minAgencyPrice)) && Number(norm.minAgencyPrice) > 0
      ? Math.round(Number(norm.minAgencyPrice))
      : null);
  const rawBaseTotal = Number.isFinite(Number(ctx.totalVnd)) && Number(ctx.totalVnd) > 0
    ? Math.round(Number(ctx.totalVnd))
    : (unitPrice !== null ? unitPrice * pax : null);
  const tetSurchargeAlreadyApplied = Boolean(ctx.tetSurchargeApplied === true);
  const tetDelta = (!tetSurchargeAlreadyApplied && guardEval.isTetSurcharge && rawBaseTotal !== null)
    ? guardEval.tetSurchargeTotalVnd
    : 0;
  const totalVnd = rawBaseTotal !== null ? rawBaseTotal + tetDelta : null;
  const productTitle = normalizeBookingTextNfc(`[Tour] ${norm.title || norm.name || 'Landtour'}`).trim();
  const extraLines = [
    norm.destination ? `Điểm đến: ${normalizeBookingTextNfc(norm.destination)}` : '',
    norm.departure ? `Khởi hành: ${normalizeBookingTextNfc(norm.departure)}` : '',
    departureDate ? `Ngày đi: ${departureDate}` : '',
    pickup ? `Điểm đón: ${pickup}` : '',
    `Số khách: ${pax} khách`,
    priceGroupLabel ? `Nhóm giá: ${priceGroupLabel}` : '',
    guardEval.isTetSurcharge && guardEval.tetSurchargeTotalVnd > 0
      ? `Phụ thu Tết (07–08/02/2027): +${formatPrice(guardEval.tetSurchargeTotalVnd)} (${guardEval.chargeablePax} khách NL & TE)`
      : ''
  ].filter(Boolean);
  const extraBody = extraLines.join('\n');
  const fallbackPayload = {
    entryPoint: 'landtour',
    id: norm.id || '',
    tourId: norm.id || '',
    productId: norm.id || '',
    hotelName: productTitle,
    province: norm.destination || '',
    departureDate,
    pickup,
    pax,
    priceGroupLabel,
    tetSurchargeApplied: Boolean(tetSurchargeAlreadyApplied || guardEval.isTetSurcharge),
    tetSurchargeTotalVnd: guardEval.isTetSurcharge ? guardEval.tetSurchargeTotalVnd : 0,
    tetChargeablePax: guardEval.isTetSurcharge ? guardEval.chargeablePax : 0,
    totalVnd,
    extraBody
  };
  return modalOpener({
    entryPoint: 'landtour',
    tour: norm,
    tourId: norm.id || '',
    productId: norm.id || '',
    quoteCode: String(ctx.quoteCode || opts.quoteCode || '').trim(),
    productTitle,
    stayDates: departureDate || normalizeBookingTextNfc(norm.departure || ''),
    useDate: departureDate,
    paxSummary: `${pax} khách${priceGroupLabel ? ` · ${priceGroupLabel}` : ''}`,
    totalVnd,
    tetSurchargeApplied: Boolean(tetSurchargeAlreadyApplied || guardEval.isTetSurcharge),
    tetSurchargeTotalVnd: guardEval.isTetSurcharge ? guardEval.tetSurchargeTotalVnd : 0,
    tetChargeablePax: guardEval.isTetSurcharge ? guardEval.chargeablePax : 0,
    assignedSalesEmail: String(opts.assignedSalesEmail || '').trim(),
    activeSalesList: Array.isArray(opts.activeSalesList) ? opts.activeSalesList : [],
    extraBody,
    onSubmit: async (modalPayload) => {
      if (typeof opts.onBookTour === 'function') return opts.onBookTour({ ...fallbackPayload, ...(modalPayload || {}) }, norm);
      if (typeof opts.onAskSales === 'function') return opts.onAskSales({ ...fallbackPayload, ...(modalPayload || {}) });
      return modalPayload;
    },
    onFallback: (draft) => {
      if (typeof opts.onBookTour === 'function') return opts.onBookTour({ ...fallbackPayload, draft }, norm);
      if (typeof opts.onAskSales === 'function') return opts.onAskSales({ ...fallbackPayload, draft });
      return draft;
    }
  });
}

function el(tag, text, cls) {
  const n = globalThis.document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}

function createClockSvg() {
  const doc = globalThis.document;
  if (!doc || typeof doc.createElementNS !== 'function') return null;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'tt-ltv2-clock-ico');
  const circle = doc.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '8');
  circle.setAttribute('cy', '8');
  circle.setAttribute('r', '6.5');
  circle.setAttribute('fill', 'none');
  circle.setAttribute('stroke', 'currentColor');
  circle.setAttribute('stroke-width', '1.4');
  const hand = doc.createElementNS(ns, 'path');
  hand.setAttribute('d', 'M8 4.5V8l2.5 1.5');
  hand.setAttribute('fill', 'none');
  hand.setAttribute('stroke', 'currentColor');
  hand.setAttribute('stroke-width', '1.4');
  hand.setAttribute('stroke-linecap', 'round');
  hand.setAttribute('stroke-linejoin', 'round');
  svg.append(circle, hand);
  return svg;
}

/**
 * Renders the compact Landtour V2 catalog grid:
 * - Desktop: 3 columns (>= 1200px), 2 columns tablet, 16:9 cover (125-150px), ~250px total height
 * - Mobile: 1 column horizontal compact cards (90-110px square thumb left, info/price/CTA right, 120-140px tall)
 * - No pink TIMES TRAVEL watermark frame
 * - Supports both `renderLandtourGridV2(container, items, opts)` and `renderLandtourGridV2(items, opts)`
 */
export function renderLandtourGridV2(container, items, opts = {}) {
  let hostEl = container;
  let list = items;
  let options = opts;
  if (Array.isArray(container)) {
    hostEl = null;
    list = container;
    options = items && typeof items === 'object' ? items : {};
  }

  const safeList = filterDuplicateLandtourRows(Array.isArray(list) ? list : []);
  const canEditCover = canEditLandtourCover(options);
  const grid = el('div', undefined, 'tt-ltv2-grid');
  grid.setAttribute('data-tt-landtour-grid', 'v2');

  if (!safeList.length) {
    grid.append(el('p', 'Chưa có bài viết Landtour / Tour trọn gói nào khớp bộ lọc.', 'p4note tt-ltv2-empty'));
    if (hostEl && typeof hostEl.append === 'function') {
      if (options.clearContainer) hostEl.replaceChildren(grid);
      else hostEl.append(grid);
    }
    return grid;
  }

  for (const rawItem of safeList) {
    if (!rawItem || rawItem.active === false || isLandtourDiscontinued(rawItem)) continue;
    const item = normalizeLandtourItemV2(rawItem, options);
    if (item.discontinued) continue;

    const card = el('article', undefined, 'tt-ltv2-card tt-lt-card');
    card.setAttribute('data-tt-slot', 'card');
    card.setAttribute('data-tt-entity-id', item.id);
    if (item.tourKey) card.setAttribute('data-tt-tour-key', item.tourKey);
    if (item.tourVariant) card.setAttribute('data-tt-tour-variant', item.tourVariant);
    card.setAttribute('data-tt-price-status', item.priceStatus);

    const thumb = el('div', undefined, 'tt-ltv2-thumb');
    if (item.coverUrl) {
      const img = el('img', undefined, 'tt-ltv2-thumb-img' + (item.isCroppedFromItinerary ? ' is-itinerary-crop' : ''));
      img.src = item.coverUrl;
      img.alt = item.title;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.setAttribute('data-tt-slot', 'card-thumb');
      img.setAttribute('data-tt-cover-source', item.coverSource);
      img.onerror = () => {
        img.remove();
        thumb.classList.add('is-fallback');
      };
      thumb.append(img);
    } else {
      thumb.classList.add('is-fallback');
      thumb.append(el('span', item.destination || 'Landtour', 'tt-ltv2-thumb-fallback'));
    }

    const badge = el('span', item.badgeLabel, 'tt-ltv2-badge' + (item.kind === 'package' ? ' is-package' : ''));
    badge.setAttribute('data-tt-slot', 'card-badge');
    thumb.append(badge);

    if (canEditCover) {
      const editCoverBtn = el('button', item.coverSource === 'custom_cover' || item.coverSource === 'admin_cover_override' || item.coverSource === 'tour_cover' ? 'Đổi ảnh bìa' : 'Thêm ảnh bìa', 'tt-ltv2-cover-btn');
      editCoverBtn.type = 'button';
      editCoverBtn.setAttribute('data-tt-edit-cover', '1');
      editCoverBtn.setAttribute('data-tt-tour-key', item.tourKey || item.id);
      editCoverBtn.onclick = (ev) => {
        ev.stopPropagation();
        options.onEditCover?.(item, rawItem);
      };
      thumb.append(editCoverBtn);
    }

    const body = el('div', undefined, 'tt-ltv2-body');
    const metaText = item.kind === 'package'
      ? [item.badgeLabel, item.destination].filter(Boolean).join(' · ')
      : [item.destination, 'Khởi hành hằng ngày'].filter(Boolean).join(' · ');
    const meta = el('p', metaText, 'tt-ltv2-meta');
    meta.setAttribute('data-tt-slot', 'card-meta');

    const title = el('h3', item.title, 'tt-ltv2-title');
    title.setAttribute('data-tt-slot', 'card-title');

    const timeRow = el('p', undefined, 'tt-ltv2-time');
    timeRow.setAttribute('data-tt-slot', 'card-time');
    const clockSvg = createClockSvg();
    if (clockSvg) timeRow.append(clockSvg);
    timeRow.append(el('span', item.departure, 'tt-ltv2-time-text'));

    const foot = el('div', undefined, 'tt-ltv2-foot');
    const priceWrap = el('div', undefined, 'tt-ltv2-price-wrap');
    priceWrap.setAttribute('data-tt-price-guard', '1');
    if (item.priceStatus === 'NEEDS_PRICE_CHECK') {
      priceWrap.append(
        el('span', 'Giá CTV từ', 'tt-ltv2-price-label'),
        ' ',
        el('strong', 'Cần kiểm giá', 'tt-ltv2-price is-check-price')
      );
    } else if (item.minAgencyPrice && item.minAgencyPrice > 0) {
      priceWrap.append(
        el('span', 'Giá CTV từ', 'tt-ltv2-price-label'),
        ' ',
        el('strong', item.priceDisplay, 'tt-ltv2-price')
      );
      if (item.minAgencyPriceGuestLabel) {
        const guestEl = el('span', `(${item.minAgencyPriceGuestLabel})`, 'tt-ltv2-price-guest');
        guestEl.setAttribute('data-tt-lt-price-guest', '1');
        guestEl.style.cssText = 'font-size:11.5px;font-weight:500;color:#52635D;line-height:1.3;';
        priceWrap.append(' ', guestEl);
      }
    } else {
      priceWrap.append(
        el('span', 'Giá CTV', 'tt-ltv2-price-label'),
        ' ',
        el('strong', 'Liên hệ', 'tt-ltv2-price is-contact')
      );
    }

    const ctaWrap = el('div', undefined, 'tt-ltv2-cta-wrap');
    const secActs = el('div', undefined, 'tt-ltv2-sec-acts');
    const copyLinkBtn = el('button', 'Sao chép liên kết', 'tt-ltv2-copy-btn');
    copyLinkBtn.type = 'button';
    copyLinkBtn.setAttribute('data-tt-landtour-copy-link', item.id || item.tourKey || '1');
    copyLinkBtn.onclick = (ev) => {
      ev.stopPropagation();
      const shareUrl = buildCanonicalProductUrl('landtours', item.id || item.tourKey || '') || '';
      if (shareUrl) {
        if (typeof options.onCopy === 'function') {
          options.onCopy(shareUrl);
        } else {
          try { globalThis?.navigator?.clipboard?.writeText?.(shareUrl); } catch (_) {}
        }
        const prevTxt = copyLinkBtn.textContent;
        copyLinkBtn.textContent = 'Đã chép link';
        setTimeout(() => { copyLinkBtn.textContent = prevTxt; }, 1600);
      }
    };

    const cta = el('span', 'Xem tour →', 'tt-ltv2-cta');
    cta.setAttribute('data-tt-slot', 'card-cta');

    const addCartBtn = el('button', 'Thêm giỏ hàng', 'tt-ltv2-copy-btn tt-ltv2-cart-btn');
    addCartBtn.type = 'button';
    addCartBtn.setAttribute('data-tt-add-to-cart', 'landtour');
    addCartBtn.setAttribute('data-tt-landtour-cart', item.id || item.tourKey || '1');
    addCartBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (item.discontinued || item.active === false) return;
      const firstGroup = Array.isArray(item.priceGroups) && item.priceGroups.length
        ? (item.priceGroups.find((g) => !g.isFree && Number(g.minAgencyPrice || 0) > 0) || item.priceGroups[0])
        : null;
      const firstPriceRow = Array.isArray(item.prices) && item.prices.length
        ? (item.prices.find((p) => !p.isFree && Number(p.agencyPrice || p.retailPrice || 0) > 0) || item.prices[0])
        : null;
      const defaultGroupLabel = firstGroup?.label || firstPriceRow?.label || '';
      const defaultUnitPrice = item.canBookDirect
        ? (firstGroup?.minAgencyPrice || firstPriceRow?.agencyPrice || firstPriceRow?.retailPrice || item.minAgencyPrice || null)
        : null;
      const hasPrice = Boolean(item.canBookDirect && Number.isFinite(Number(defaultUnitPrice)) && Number(defaultUnitPrice) > 0);
      const scopeKey = resolveServiceCartScopeKey(options.user || null);
      addServiceToSharedCart({
        serviceType: 'landtour',
        productId: item.id || item.tourKey || '',
        productName: item.title,
        roomOrVariant: defaultGroupLabel || item.departure || '',
        validFrom: item.validFrom || '',
        validTo: item.validTo || '',
        stopSaleDates: [...LANDTOUR_TET_2027_BLACKOUT_DATES],
        qty: 1,
        adults: 1,
        children: 0,
        infants: 0,
        paxSummary: '1 khách',
        unitPriceVnd: hasPrice ? Math.round(Number(defaultUnitPrice)) : null,
        totalVnd: hasPrice ? Math.round(Number(defaultUnitPrice)) : null,
        priceConfirmed: hasPrice,
        priceStatusLabel: hasPrice ? '' : 'Cần Sales kiểm'
      }, { scopeKey, cart: options.serviceCart || null });
      const prevTxt = addCartBtn.textContent;
      addCartBtn.textContent = 'Đã thêm giỏ';
      setTimeout(() => { addCartBtn.textContent = prevTxt; }, 1400);
    };

    secActs.append(copyLinkBtn, addCartBtn, cta);

    const bookLabel = item.isExpired ? 'Hỏi Sales kiểm tra giá mới' : 'Hỏi Sales / Đặt tour';
    const bookBtn = el('button', bookLabel, 'tt-ltv2-book-btn');
    bookBtn.type = 'button';
    bookBtn.setAttribute('data-tt-booking-entry', 'landtour');
    bookBtn.setAttribute('data-tt-landtour-book', item.id || item.tourKey || '1');
    if (item.isExpired) bookBtn.setAttribute('data-tt-ask-sales-new-price', '1');
    bookBtn.onclick = (ev) => {
      ev.stopPropagation();
      const firstGroup = Array.isArray(item.priceGroups) && item.priceGroups.length
        ? (item.priceGroups.find((g) => !g.isFree && Number(g.minAgencyPrice || 0) > 0) || item.priceGroups[0])
        : null;
      const firstPriceRow = Array.isArray(item.prices) && item.prices.length
        ? (item.prices.find((p) => !p.isFree && Number(p.agencyPrice || p.retailPrice || 0) > 0) || item.prices[0])
        : null;
      const defaultGroupLabel = firstGroup?.label || firstPriceRow?.label || '';
      const defaultUnitPrice = item.canBookDirect
        ? (firstGroup?.minAgencyPrice || firstPriceRow?.agencyPrice || firstPriceRow?.retailPrice || item.minAgencyPrice || null)
        : null;
      openLandtourBookingRequest(item, {
        pax: 2,
        priceGroupLabel: defaultGroupLabel,
        unitPrice: defaultUnitPrice
      }, options);
    };

    // T21-M04.4: Secondary action (Sao chép liên kết / Xem tour) on LEFT, primary CTA (Đặt tour / Hỏi phòng Sale) on RIGHT
    ctaWrap.append(secActs, bookBtn);

    foot.append(priceWrap, ctaWrap);
    body.append(meta, title, timeRow, foot);
    card.append(thumb, body);

    card.onclick = () => {
      options.onSelect?.(item, rawItem);
    };

    grid.append(card);
  }

  if (hostEl && typeof hostEl.append === 'function') {
    if (options.clearContainer) hostEl.replaceChildren(grid);
    else hostEl.append(grid);
  }
  return grid;
}

export const renderLandtourGridCompact = renderLandtourGridV2;
