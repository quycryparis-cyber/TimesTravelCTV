/* Times Travel CTV — Landtour 1:1 Embedded Google Doc Viewer (PA5+ Zero-PAT, v5.1.0)
 * - Simple CORS GET (credentials: 'omit', no Range header) -> ArrayBuffer -> IndexedDB + RAM LRU
 * - PDF.js Canvas Virtualization (max 3 active canvases, DPR <= 2, selectable TextLayer)
 * - Multi-tour Master Doc 2-layer handling: Mirror Copy Auto-PageBreak (Layer 1) + scrollToHeadingY & pdf-lib setCropBox (Layer 2)
 * - 1-tap Zalo Share (Web Share API Level 2) with lazy pdf-lib page slicing
 * - Zero-Blank-Screen fallback to /preview iframe + direct PDF open button
 * - Strictly 0 emoji in all UI controls & notices
 */

import { loadPdfJs, loadPdfLib } from '../utils/lazyVendor.js';
import { formatPrice } from '../PortalData.js';
import {
  detectLandtourPriceSchema,
  computeLandtourOrderTotals,
  formatLandtourCellPrice,
  isValidLandtourItineraryImageUrl,
  detectLandtourFreeInfantPolicy,
  isLandtourDiscontinued,
  LANDTOUR_TET_2027_BLACKOUT_MESSAGE
} from '../utils/LandtourPricingSchema.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';

export const PDF_DB_NAME = 'times_ctv_pdf_v1';
export const PDF_DB_VERSION = 1;
const IDB_STORE = 'landtour_pdfs';
const IDB_MAX_BYTES = 25 * 1024 * 1024;
const IDB_TIMEOUT_MS = 600;
const RAM_LRU_MAX = 3;
const RAM_MAX_BYTES = 15 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 6500;
const WATCHDOG_TIMEOUT_MS = 7000;
const RETRY_DELAY_MS = 600;
const BOUNDARY_TOP_RATIO = 0.82;
const HEAD_PAD_PT = 22;

let activeViewerSessionSeq = 0;

export function hasPdfMagicBytes(bytes) {
  if (!bytes || bytes.byteLength < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2D;
}

export function clearRamPdfCacheForTest() {
  ramPdfCache.clear();
}

// Known Phase-A transitional Master Doc ID for the 5 linked Đà Nẵng tours before GAS v6.1 writes docSource
const MASTER_DN_DOC_ID = '1_uk4Ce6_X--EIvvJOzI9FOU7HIgYe8pwZLkcmHwih5w';
const MASTER_DN_SECTIONS = [
  { index: 1, title: '1/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – BÀ NÀ :' },
  { index: 2, title: '2/ CHƯƠNG TRÌNH ĐÀ NẴNG – HỘI AN:' },
  { index: 3, title: '3/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – NÚI THẦN TÀI:' },
  { index: 4, title: '4/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – CÙ LAO CHÀM:' },
  { index: 5, title: '5/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – VINPEARL NAM HỘI AN :' },
  { index: 6, title: '6/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – HUẾ:' }
];
const MASTER_DN_LINKED_RE = /(?:NGŨ\s*HÀNH\s*SƠN\s*1\.1\.26|BÀ\s*NÀ\s*1\.1\.25|NÚI\s*THẦN\s*TÀI\s*1\.1\.25|CÙ\s*LAO\s*CHÀM\s*1\.1\.25|HUẾ\s*1\.1\.25)/i;

// Official v6.8.24 (The 18) 6 Đà Nẵng pilot Landtour itinerary WebP images (no logo, crisp vertical layout)
export const PILOT_LANDTOUR_ITINERARY_IMAGES = Object.freeze({
  'dn-ngu-hanh-son-hoi-an': Object.freeze({
    tourKey: 'dn-ngu-hanh-son-hoi-an',
    url: 'assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp',
    label: 'Chùa Linh Ứng – Ngũ Hành Sơn – Hội An (13:30–21:00)',
    rev: 'v6.8.24'
  }),
  'dn-cu-lao-cham': Object.freeze({
    tourKey: 'dn-cu-lao-cham',
    url: 'assets/landtour-itineraries/dn-cu-lao-cham.webp',
    label: 'Đà Nẵng – Cù Lao Chàm',
    rev: 'v6.8.24'
  }),
  'dn-hue': Object.freeze({
    tourKey: 'dn-hue',
    url: 'assets/landtour-itineraries/dn-hue.webp',
    label: 'Đà Nẵng – Huế',
    rev: 'v6.8.24'
  }),
  'dn-rung-dua-hoi-an': Object.freeze({
    tourKey: 'dn-rung-dua-hoi-an',
    url: 'assets/landtour-itineraries/dn-rung-dua-hoi-an.webp',
    label: 'Đà Nẵng – Rừng Dừa – Hội An',
    rev: 'v6.8.24'
  }),
  'dn-nui-than-tai': Object.freeze({
    tourKey: 'dn-nui-than-tai',
    url: 'assets/landtour-itineraries/dn-nui-than-tai.webp',
    label: 'Núi Thần Tài – Đà Nẵng',
    rev: 'v6.8.24'
  }),
  'dn-ba-na-hills': Object.freeze({
    tourKey: 'dn-ba-na-hills',
    url: 'assets/landtour-itineraries/dn-ba-na-hills.webp',
    label: 'Đà Nẵng – Bà Nà Hills',
    rev: 'v6.8.24'
  })
});

const OLD_NHS_SCHEDULE_RE = /\b16(?::00|h00|h)\s*[–—-]\s*21(?::00|h00|h)\b/gi;
const NEW_NHS_SCHEDULE = '13:30–21:00';

function normalizeTourKeyProbe(raw) {
  return String(raw || '')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveLandtourItineraryKey(tourRow) {
  if (!tourRow || typeof tourRow !== 'object') return null;
  const explicit = String(tourRow.tourKey || '').trim();
  if (explicit && Object.prototype.hasOwnProperty.call(PILOT_LANDTOUR_ITINERARY_IMAGES, explicit)) {
    return explicit;
  }
  const probe = normalizeTourKeyProbe(
    `${tourRow.name || ''} ${tourRow.title || ''} ${tourRow.shortDesc || ''} ${tourRow.programCellText || ''} ${tourRow.id || ''}`
  );
  if (!probe) return null;

  // Guard: Vinpearl / VinWonders Nam Hội An is NOT one of the 6 pilot itinerary images
  if (/\b(?:VINPEARL|VINWONDERS?|NAM HOI AN)\b/.test(probe)) return null;

  // Check Rừng Dừa BEFORE Ngũ Hành Sơn / Hội An to avoid overlap
  if (/\bRUNG DUA\b/.test(probe)) return 'dn-rung-dua-hoi-an';
  if (/\bCU LAO CHAM\b/.test(probe)) return 'dn-cu-lao-cham';
  if (/\b(?:NUI )?THAN TAI\b/.test(probe)) return 'dn-nui-than-tai';
  if (/\bBA NA\b/.test(probe)) return 'dn-ba-na-hills';
  if (/\b(?:NGU HANH SON|CHUA LINH UNG|LINH UNG)\b/.test(probe)) return 'dn-ngu-hanh-son-hoi-an';
  if (/\bHUE\b/.test(probe)) return 'dn-hue';
  if (/\bHOI AN\b/.test(probe) && /\b(?:DA NANG|DN)\b/.test(probe)) return 'dn-ngu-hanh-son-hoi-an';

  return null;
}

export function appendImageCacheBuster(url, rev) {
  const cleanUrl = String(url || '').trim();
  const cleanRev = String(rev || '').trim();
  if (!cleanUrl || !cleanRev || /^data:/i.test(cleanUrl)) return cleanUrl;
  if (/[?&]v=/.test(cleanUrl)) return cleanUrl;
  const sep = cleanUrl.includes('?') ? '&' : '?';
  return `${cleanUrl}${sep}v=${encodeURIComponent(cleanRev)}`;
}

export function setRuntimeLandtourItineraryOverrides(map) {
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    globalThis.__TT_LANDTOUR_ITINERARY_OVERRIDES__ = { ...map };
  } else if (map === null) {
    globalThis.__TT_LANDTOUR_ITINERARY_OVERRIDES__ = null;
  }
}

export function getRuntimeLandtourItineraryOverrides() {
  const m = globalThis.__TT_LANDTOUR_ITINERARY_OVERRIDES__;
  return (m && typeof m === 'object' && !Array.isArray(m)) ? m : null;
}

export function setRuntimeLandtourCoverOverrides(map) {
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    globalThis.__TT_LANDTOUR_COVER_OVERRIDES__ = { ...map };
  } else if (map === null) {
    globalThis.__TT_LANDTOUR_COVER_OVERRIDES__ = null;
  }
}

export function getRuntimeLandtourCoverOverrides() {
  const m = globalThis.__TT_LANDTOUR_COVER_OVERRIDES__;
  return (m && typeof m === 'object' && !Array.isArray(m)) ? m : null;
}

/**
 * Resolves the Landtour card cover image (`coverUrl`) separately from the vertical schedule image (`scheduleImageUrl`):
 * 1) Explicit `tourRow.coverUrl`
 * 2) Admin cover override in `designOverrides.landtourCoverImages[tourKey]` (0 Base64)
 * 3) Legacy `tourRow.thumbnail`
 * 4) Default crop from the 6 official vertical WebP itinerary images (`isCroppedFromItinerary: true`)
 */
export function resolveLandtourCoverImage(tourRow, designOverrides = null) {
  if (!tourRow || typeof tourRow !== 'object') return null;

  const pilotKey = resolveLandtourItineraryKey(tourRow);
  const candidateKeys = [];
  if (pilotKey) candidateKeys.push(pilotKey);
  const explicitKey = String(tourRow.tourKey || '').trim();
  if (explicitKey && !candidateKeys.includes(explicitKey)) candidateKeys.push(explicitKey);
  const idKey = String(tourRow.id || '').trim();
  if (idKey && !candidateKeys.includes(idKey)) candidateKeys.push(idKey);

  const isSafeLocalAsset = (u) => /^assets\/[^\s"'<>]+$/i.test(String(u || '').trim());
  const isUsableImgUrl = (u) => isValidLandtourItineraryImageUrl(u) || isSafeLocalAsset(u);

  const directCover = String(tourRow.coverUrl || '').trim();
  if (directCover && isUsableImgUrl(directCover)) {
    return {
      tourKey: pilotKey || explicitKey || idKey,
      url: directCover,
      rawUrl: directCover,
      rev: String(tourRow.coverRev || ''),
      source: 'tour_cover',
      isCroppedFromItinerary: false
    };
  }

  const coverMap = (designOverrides && typeof designOverrides === 'object')
    ? (designOverrides.landtourCoverImages && typeof designOverrides.landtourCoverImages === 'object' && !Array.isArray(designOverrides.landtourCoverImages)
        ? designOverrides.landtourCoverImages
        : null)
    : getRuntimeLandtourCoverOverrides();

  if (coverMap) {
    for (const key of candidateKeys) {
      const rawEntry = coverMap[key];
      if (!rawEntry) continue;
      const rawUrl = typeof rawEntry === 'string' ? rawEntry.trim() : String(rawEntry.url || '').trim();
      if (!rawUrl || /^data:/i.test(rawUrl) || !isUsableImgUrl(rawUrl)) continue;
      const rev = typeof rawEntry === 'object' ? String(rawEntry.rev || rawEntry.updatedAt || '').trim() : '';
      return {
        tourKey: key,
        url: appendImageCacheBuster(rawUrl, rev),
        rawUrl,
        rev,
        source: 'admin_cover_override',
        isCroppedFromItinerary: false
      };
    }
  }

  const legacyThumb = String(tourRow.thumbnail || '').trim();
  if (legacyThumb && isUsableImgUrl(legacyThumb)) {
    return {
      tourKey: pilotKey || explicitKey || idKey,
      url: legacyThumb,
      rawUrl: legacyThumb,
      rev: '',
      source: 'tour_thumbnail',
      isCroppedFromItinerary: false
    };
  }

  const scheduleImg = resolveLandtourItineraryImage(tourRow, designOverrides);
  if (scheduleImg && scheduleImg.url) {
    return {
      tourKey: scheduleImg.tourKey,
      url: scheduleImg.url,
      rawUrl: scheduleImg.rawUrl || scheduleImg.url,
      rev: scheduleImg.rev || '',
      source: 'itinerary_crop',
      isCroppedFromItinerary: true
    };
  }

  return null;
}

/**
 * Resolves the itinerary image for a Landtour row:
 * 1) Admin override in designOverrides[tourKey] (with ?v=<rev> cache-busting, 0 Base64)
 * 2) Explicit `tourRow.scheduleImageUrl` (0 Base64)
 * 3) Exact match to the 6 official Đà Nẵng pilot WebP itinerary images
 * 4) null -> caller keeps PDF viewer fallback
 */
export function resolveLandtourItineraryImage(tourRow, designOverrides = null) {
  if (!tourRow || typeof tourRow !== 'object') return null;

  const pilotKey = resolveLandtourItineraryKey(tourRow);
  const overrideMap = (designOverrides && typeof designOverrides === 'object')
    ? (designOverrides.landtourItineraryImages && typeof designOverrides.landtourItineraryImages === 'object' && !Array.isArray(designOverrides.landtourItineraryImages)
        ? designOverrides.landtourItineraryImages
        : designOverrides)
    : null;

  const candidateKeys = [];
  if (pilotKey) candidateKeys.push(pilotKey);
  const explicitKey = String(tourRow.tourKey || '').trim();
  if (explicitKey && !candidateKeys.includes(explicitKey)) candidateKeys.push(explicitKey);
  const idKey = String(tourRow.id || '').trim();
  if (idKey && !candidateKeys.includes(idKey)) candidateKeys.push(idKey);

  if (overrideMap) {
    for (const key of candidateKeys) {
      const rawEntry = overrideMap[key];
      if (!rawEntry) continue;
      const rawUrl = typeof rawEntry === 'string' ? rawEntry.trim() : String(rawEntry.url || '').trim();
      if (!rawUrl || /^data:/i.test(rawUrl)) continue;
      const rev = typeof rawEntry === 'object' ? String(rawEntry.rev || rawEntry.updatedAt || '').trim() : '';
      return {
        tourKey: key,
        url: appendImageCacheBuster(rawUrl, rev),
        rawUrl,
        rev,
        source: 'admin_override',
        label: PILOT_LANDTOUR_ITINERARY_IMAGES[key]?.label || String(tourRow.title || tourRow.name || 'Chương trình tour'),
        updatedBy: typeof rawEntry === 'object' ? String(rawEntry.updatedBy || '') : '',
        updatedAt: typeof rawEntry === 'object' ? String(rawEntry.updatedAt || '') : ''
      };
    }
  }

  const hasExplicitImgProp = Object.prototype.hasOwnProperty.call(tourRow, 'scheduleImageUrl')
    || Object.prototype.hasOwnProperty.call(tourRow, 'itineraryImageUrl');
  const explicitScheduleUrl = String(tourRow.scheduleImageUrl || tourRow.itineraryImageUrl || '').trim();
  const isValidExplicitImg = isSafeLandtourImgUrl(explicitScheduleUrl);
  if (explicitScheduleUrl && isValidExplicitImg) {
    return {
      tourKey: pilotKey || explicitKey || idKey,
      url: explicitScheduleUrl,
      rawUrl: explicitScheduleUrl,
      rev: String(tourRow.scheduleImageRev || ''),
      source: 'tour_schedule_url',
      label: PILOT_LANDTOUR_ITINERARY_IMAGES[pilotKey]?.label || String(tourRow.title || tourRow.name || 'Chương trình tour')
    };
  }

  // T25-M06 / T27-M04 guard: NEVER attach another tour's image when canonical Sheet explicitly has non-URL text
  // (e.g. "Đang cập nhật ảnh đúng tour"), PENDING_UPDATE status, or an explicitly empty scheduleImageUrl / itineraryImageUrl column.
  const isCanonicalNew = tourRow.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI' || String(tourRow.sourceGid || '') === '878309545';
  const isPendingStatus = String(tourRow.itineraryImageStatus || '').trim().toUpperCase() === 'PENDING_UPDATE';
  if (
    isPendingStatus
    || (hasExplicitImgProp && !isValidExplicitImg)
    || (isCanonicalNew && !isValidExplicitImg)
    || (idKey === 'lt-edd626bd7a73' && !isValidExplicitImg)
  ) {
    return null;
  }

  if (pilotKey && PILOT_LANDTOUR_ITINERARY_IMAGES[pilotKey]) {
    const pilot = PILOT_LANDTOUR_ITINERARY_IMAGES[pilotKey];
    return {
      tourKey: pilot.tourKey,
      url: pilot.url,
      rawUrl: pilot.url,
      rev: pilot.rev,
      source: 'pilot_asset',
      label: pilot.label
    };
  }

  return null;
}

function replaceOldNhsTimeString(val) {
  if (typeof val !== 'string' || !val) return val;
  return val.replace(OLD_NHS_SCHEDULE_RE, NEW_NHS_SCHEDULE);
}

/**
 * Pure schedule normalizer: ONLY for legacy Đà Nẵng – Ngũ Hành Sơn – Hội An (Chùa Linh Ứng),
 * converts 16:00–21:00 to 13:30–21:00. Preserves locked File Chuẩn canonical schedules verbatim.
 */
export function normalizeLandtourScheduleDisplay(tourRow) {
  if (!tourRow || typeof tourRow !== 'object') return tourRow;
  const copy = structuredClone(tourRow);
  const isCanonicalNew = copy.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI' || String(copy.sourceGid || '') === '878309545';
  if (isCanonicalNew || String(copy.id || '').trim() === 'lt-edd626bd7a73') {
    return copy;
  }
  if (resolveLandtourItineraryKey(copy) !== 'dn-ngu-hanh-son-hoi-an') {
    return copy;
  }
  for (const field of ['departure', 'schedule', 'timeSlot', 'shortDesc', 'title', 'name', 'notes', 'includes']) {
    if (typeof copy[field] === 'string') {
      copy[field] = replaceOldNhsTimeString(copy[field]);
    }
  }
  if (Array.isArray(copy.prices)) {
    copy.prices = copy.prices.map((row) => {
      if (!row || typeof row !== 'object') return row;
      return {
        ...row,
        label: typeof row.label === 'string' ? replaceOldNhsTimeString(row.label) : row.label
      };
    });
  }
  return copy;
}

export function slugifyTourImageFilename(name, mimeOrUrl = 'image/webp') {
  const s = String(name || 'chuong-trinh-tour')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const probe = String(mimeOrUrl || '').toLowerCase();
  let ext = 'webp';
  if (probe.includes('png') || /\.png(?:$|\?)/i.test(probe)) ext = 'png';
  else if (probe.includes('jpeg') || probe.includes('jpg') || /\.jpe?g(?:$|\?)/i.test(probe)) ext = 'jpg';
  return s ? `Lich-trinh-${s.slice(0, 52)}.${ext}` : `Lich-trinh-Times-Travel.${ext}`;
}

export async function shareLandtourItineraryImage({
  url,
  title = 'Lịch trình tour',
  fetchImpl = null,
  navigatorObj = null,
  documentObj = null,
  urlApi = null
} = {}) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) throw new Error('MISSING_ITINERARY_IMAGE_URL');
  const doFetch = fetchImpl || globalThis.fetch?.bind(globalThis);
  const nav = navigatorObj || globalThis.navigator;
  const doc = documentObj || globalThis.document;
  const uApi = urlApi || globalThis.URL;

  if (typeof doFetch !== 'function') throw new Error('FETCH_UNAVAILABLE');
  const res = await doFetch(cleanUrl, { method: 'GET', credentials: 'omit' });
  if (!res || !res.ok) throw new Error(`HTTP_${res?.status || 'ERR'}`);
  const buf = await res.arrayBuffer();
  const headerType = res.headers?.get?.('content-type') || '';
  let mime = 'image/webp';
  if (/image\/png/i.test(headerType) || /\.png(?:$|\?)/i.test(cleanUrl)) mime = 'image/png';
  else if (/image\/jpe?g/i.test(headerType) || /\.jpe?g(?:$|\?)/i.test(cleanUrl)) mime = 'image/jpeg';
  else if (/image\/webp/i.test(headerType) || /\.webp(?:$|\?)/i.test(cleanUrl)) mime = 'image/webp';

  const fileName = slugifyTourImageFilename(title, mime || cleanUrl);
  const blob = new Blob([buf], { type: mime });

  if (typeof File === 'function' && nav?.share && nav?.canShare) {
    const file = new File([blob], fileName, { type: mime });
    if (nav.canShare({ files: [file] })) {
      await nav.share({ files: [file], title: String(title || 'Lịch trình tour') });
      return { ok: true, method: 'web_share', fileName, url: cleanUrl, mime };
    }
  }

  if (doc?.createElement && uApi?.createObjectURL) {
    const blobUrl = uApi.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    doc.body?.append?.(a);
    a.click?.();
    a.remove?.();
    setTimeout(() => uApi.revokeObjectURL?.(blobUrl), 5000);
    return { ok: true, method: 'download', fileName, url: cleanUrl, mime };
  }

  return { ok: true, method: 'blob_only', fileName, url: cleanUrl, mime };
}

function normalizeParentCardNhsScheduleDom(container) {
  try {
    const article = container?.closest?.('.tt-lt-article');
    if (!article) return;
    const targets = article.querySelectorAll('p, th, .tt-lt-meta, .p4note');
    for (const node of targets) {
      if (node.classList?.contains('tt-price-cell')) continue;
      if (node.childElementCount === 0 && typeof node.textContent === 'string' && OLD_NHS_SCHEDULE_RE.test(node.textContent)) {
        OLD_NHS_SCHEDULE_RE.lastIndex = 0;
        node.textContent = node.textContent.replace(OLD_NHS_SCHEDULE_RE, NEW_NHS_SCHEDULE);
      }
      OLD_NHS_SCHEDULE_RE.lastIndex = 0;
    }
  } catch (_) {}
}

const ramPdfCache = new Map();

function el(tag, text, cls) {
  const n = globalThis.document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}

export function normalizeVi(raw) {
  let s = String(raw || '')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  // Strip version/date suffixes like 1.1.26, 1.1.25, 01/01/2026
  s = s.replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, ' ');
  s = s.replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  // Canonical place aliases
  s = s
    .replace(/\bSUOI KHOANG THAN TAI\b/g, 'NUI THAN TAI')
    .replace(/\bTHAN TAI\b/g, 'NUI THAN TAI')
    .replace(/\bBA NA HILLS?\b/g, 'BA NA')
    .replace(/\bVINWONDERS?\b/g, 'VINPEARL')
    .replace(/\bNGU HANH SON\b/g, 'NGU HANH SON HOI AN');
  // Strip common stopwords
  s = s
    .replace(/\b(?:CHUONG TRINH|LAND TOUR|LANDTOUR|TOUR|DN|DA NANG|1 NGAY|TRONG NGAY|TRON GOI|KHOI HANH HANG NGAY)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

export function slugifyTourFilename(name) {
  const s = String(name || 'chuong-trinh-tour')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s ? `Lich-trinh-${s.slice(0, 52)}.pdf` : 'Lich-trinh-Times-Travel.pdf';
}

const STRONG_DISTINGUISHERS = ['VINPEARL', 'BANA', 'BA', 'NA', 'HUE', 'CHAM', 'THANTAI', 'TAI'];

/**
 * Semantic Matcher (Tier 1): Matches a Landtour Sheet row against numbered sections inside a Master Doc.
 * Handles keyword divergence ("ĐN – NGŨ HÀNH SƠN – HỘI AN" + "NGŨ HÀNH SƠN 1.1.26" -> Section 2 "HỘI AN", NOT Section 5 "VINPEARL NAM HỘI AN").
 */
export function matchTourSection(tourRow, sections) {
  const list = Array.isArray(sections) ? sections : [];
  if (!list.length) return null;

  const combinedRaw = `${tourRow?.name || tourRow?.title || ''} ${tourRow?.shortDesc || tourRow?.programCellText || ''} ${tourRow?.docUrl || ''}`;
  // Escape hatch: manual #muc=N or [Muc N]
  const manual = combinedRaw.match(/(?:#muc=|\[muc\s*)(\d+)\b/i);
  if (manual) {
    const idx = Number(manual[1]);
    const hit = list.find((s) => Number(s.index) === idx) || list[idx - 1];
    if (hit) {
      const pos = list.indexOf(hit);
      return {
        isMultiTourDoc: list.length > 1,
        index: hit.index || (pos + 1),
        totalSections: list.length,
        title: hit.title,
        nextTitle: list[pos + 1]?.title || null,
        matchScore: 1.0
      };
    }
  }

  const queryNorm = normalizeVi(`${tourRow?.name || tourRow?.title || ''} ${tourRow?.shortDesc || tourRow?.programCellText || ''}`);
  const qTokens = new Set(queryNorm.split(' ').filter((t) => t.length >= 2));
  if (!qTokens.size) return null;

  let best = null;
  let bestPos = -1;
  let bestScore = 0;

  for (let i = 0; i < list.length; i++) {
    const sec = list[i];
    const secCleanTitle = String(sec.title || '').replace(/^\s*\d+\s*[\/.\-)]\s*/, '');
    const secNorm = normalizeVi(secCleanTitle);
    const sTokens = secNorm.split(' ').filter((t) => t.length >= 2);
    if (!sTokens.length) continue;

    let hitCount = 0;
    for (const tk of sTokens) {
      if (qTokens.has(tk)) hitCount++;
    }
    const secCoverage = hitCount / sTokens.length;
    const qCoverage = hitCount / qTokens.size;
    const exactPhraseBonus = (secNorm && (queryNorm.includes(secNorm) || secNorm.includes(queryNorm))) ? 0.25 : 0;

    // Penalize section containing a strong distinguishing entity missing from the row (e.g. VINPEARL)
    let extraPenalty = 0;
    for (const tk of sTokens) {
      if (!qTokens.has(tk) && (tk === 'VINPEARL' || STRONG_DISTINGUISHERS.includes(tk))) {
        extraPenalty += tk === 'VINPEARL' ? 0.42 : 0.25;
      }
    }

    const score = Math.max(0, Math.min(1, (0.65 * secCoverage) + (0.20 * qCoverage) + exactPhraseBonus - extraPenalty));
    if (score > bestScore) {
      bestScore = score;
      best = sec;
      bestPos = i;
    }
  }

  if (!best || bestScore < 0.45) return null;
  return {
    isMultiTourDoc: list.length > 1,
    index: best.index || (bestPos + 1),
    totalSections: list.length,
    title: best.title,
    nextTitle: list[bestPos + 1]?.title || null,
    matchScore: Math.round(bestScore * 100) / 100
  };
}

/**
 * Computes Layer-2 Safety Net geometry: exact PDF.js scroll offset + pdf-lib CropBox rectangles
 * when a tour starts or ends mid-page (startY < 0.82 * H or nextY < 0.82 * H).
 */
export function computeSectionCropAndScroll({
  startPage = 1,
  endPage = 1,
  startY = 760,
  nextY = null,
  nextPage = null,
  pageHeight = 842,
  pageWidth = 595,
  renderScale = 1
}) {
  const H = Math.max(100, Number(pageHeight) || 842);
  const W = Math.max(100, Number(pageWidth) || 595);
  const scale = Math.max(0.2, Number(renderScale) || 1);

  const sharedStart = Number.isFinite(startY) && startY < BOUNDARY_TOP_RATIO * H;
  let computedEndPage = endPage;
  let sharedEnd = false;

  if (Number.isFinite(nextPage) && Number.isFinite(nextY)) {
    if (nextY >= BOUNDARY_TOP_RATIO * H) {
      computedEndPage = Math.max(startPage, nextPage - 1);
      sharedEnd = false;
    } else {
      computedEndPage = Math.max(startPage, nextPage);
      sharedEnd = true;
    }
  }

  // Distance from top of startPage down to heading line
  const scrollOffsetPx = sharedStart
    ? Math.max(0, Math.round((H - Math.min(H, startY + HEAD_PAD_PT)) * scale))
    : 0;

  let startCropBox = null;
  let endCropBox = null;

  if (startPage === computedEndPage) {
    if (sharedStart || sharedEnd) {
      const topY = sharedStart ? Math.min(H, startY + HEAD_PAD_PT) : H;
      const bottomY = sharedEnd ? Math.max(0, Math.min(topY - 80, nextY + HEAD_PAD_PT)) : 0;
      if (topY - bottomY >= 80) {
        startCropBox = { x: 0, y: bottomY, width: W, height: topY - bottomY };
      }
    }
  } else {
    if (sharedStart) {
      const topY = Math.min(H, startY + HEAD_PAD_PT);
      if (topY >= 80) {
        startCropBox = { x: 0, y: 0, width: W, height: topY };
      }
    }
    if (sharedEnd && Number.isFinite(nextY)) {
      const bottomY = Math.max(0, Math.min(H - 60, nextY + HEAD_PAD_PT));
      if (H - bottomY >= 80) {
        endCropBox = { x: 0, y: bottomY, width: W, height: H - bottomY };
      }
    }
  }

  return {
    startPage,
    endPage: computedEndPage,
    sharedStart,
    sharedEnd,
    scrollOffsetPx,
    startCropBox,
    endCropBox
  };
}

export function extractGoogleDocId(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  const dm = s.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]{15,})/i);
  if (dm) return { id: dm[1], sourceType: 'GOOGLE_DOC' };
  const pm = s.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([a-zA-Z0-9_-]{15,})/i);
  if (pm) return { id: pm[1], sourceType: 'DRIVE_PDF' };
  return null;
}

function isSafeLandtourImgUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  return isValidLandtourItineraryImageUrl(s) || /^assets\/[^\s"'<>]+$/i.test(s);
}

function isMasterDnDocSourceRef(docSource) {
  if (!docSource || typeof docSource !== 'object') return false;
  return Boolean(
    docSource.originDocId === MASTER_DN_DOC_ID
    || docSource.mirrorDocId === MASTER_DN_DOC_ID
    || String(docSource.fallbackPreviewUrl || '').includes(MASTER_DN_DOC_ID)
    || String(docSource.directDownloadUrl || '').includes(MASTER_DN_DOC_ID)
  );
}

function inspectLandtourDocFallbackGuard(lt) {
  if (!lt || typeof lt !== 'object') {
    return {
      isCanonicalNew: false,
      isPendingStatus: false,
      hasEmptyOrInvalidImgCol: false,
      isPendingNhsId: false,
      shouldBlockMasterFallback: false,
      shouldShowPendingNotice: false
    };
  }
  const isCanonicalNew = Boolean(
    lt.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI'
    || String(lt.sourceGid || '') === '878309545'
  );
  const isPendingStatus = String(lt.itineraryImageStatus || '').trim().toUpperCase() === 'PENDING_UPDATE';
  const hasExplicitImgProp = Object.prototype.hasOwnProperty.call(lt, 'scheduleImageUrl')
    || Object.prototype.hasOwnProperty.call(lt, 'itineraryImageUrl');
  const rawImgVal = String(lt.scheduleImageUrl || lt.itineraryImageUrl || '').trim();
  const hasValidImg = isSafeLandtourImgUrl(rawImgVal);
  const hasEmptyOrInvalidImgCol = hasExplicitImgProp && !hasValidImg;
  const isPendingNhsId = String(lt.id || '').trim() === 'lt-edd626bd7a73' && !hasValidImg;

  return {
    isCanonicalNew,
    isPendingStatus,
    hasEmptyOrInvalidImgCol,
    isPendingNhsId,
    shouldBlockMasterFallback: Boolean(isCanonicalNew || isPendingStatus || hasEmptyOrInvalidImgCol || isPendingNhsId),
    shouldShowPendingNotice: Boolean(isPendingStatus || hasEmptyOrInvalidImgCol || isPendingNhsId || (isCanonicalNew && !hasValidImg))
  };
}

/**
 * Resolves normalized docSource & sectionHint for a Landtour record.
 * Fully compatible with GAS v6.1 schema AND provides Phase A transitional adapter for legacy Đà Nẵng tours,
 * while strictly blocking fallback to MASTER_DN_DOC_ID for canonical source / PENDING_UPDATE / empty itinerary image columns.
 */
export function resolveTourDocSource(lt) {
  if (!lt) return { status: 'NO_LINK', docSource: null, sectionHint: null };

  const docGuard = inspectLandtourDocFallbackGuard(lt);
  if (docGuard.isPendingStatus || docGuard.isPendingNhsId) {
    return { status: 'NO_LINK', docSource: null, sectionHint: null };
  }

  if (lt.docSyncStatus && lt.docSyncStatus !== 'OK' && !lt.docSource) {
    return { status: lt.docSyncStatus, docSource: null, sectionHint: lt.sectionHint || null };
  }

  if (lt.docSource && (lt.docSource.mirrorDocId || lt.docSource.originDocId || lt.docSource.pdfDriveId)) {
    if (docGuard.shouldBlockMasterFallback && (isMasterDnDocSourceRef(lt.docSource) || docGuard.isCanonicalNew)) {
      return { status: 'NO_LINK', docSource: null, sectionHint: null };
    }
    return {
      status: lt.docSyncStatus || 'OK',
      docSource: lt.docSource,
      sectionHint: lt.sectionHint || null
    };
  }

  // Fallback 1: explicit docUrl / programUrl on record
  const rawUrl = lt.docUrl || lt.programUrl || '';
  const parsed = extractGoogleDocId(rawUrl);
  if (parsed && parsed.sourceType === 'GOOGLE_DOC') {
    const isMasterDn = parsed.id === MASTER_DN_DOC_ID;
    if (docGuard.shouldBlockMasterFallback && (isMasterDn || docGuard.isCanonicalNew)) {
      return { status: 'NO_LINK', docSource: null, sectionHint: null };
    }
    return {
      status: 'OK',
      docSource: {
        sourceType: 'GOOGLE_DOC',
        originDocId: parsed.id,
        mirrorDocId: parsed.id,
        docModifiedTime: lt.docModifiedTime || lt.updatedAt || 'v5.1',
        pageBreakApplied: false,
        pdfSources: [{ kind: 'gdoc_export', url: `https://docs.google.com/document/d/${parsed.id}/export?format=pdf` }],
        fallbackPreviewUrl: `https://docs.google.com/document/d/${parsed.id}/preview`,
        directDownloadUrl: `https://docs.google.com/document/d/${parsed.id}/export?format=pdf`
      },
      sectionHint: lt.sectionHint || (isMasterDn ? matchTourSection(lt, MASTER_DN_SECTIONS) : null)
    };
  }

  if (parsed && parsed.sourceType === 'DRIVE_PDF') {
    if (docGuard.isCanonicalNew) {
      return { status: 'NO_LINK', docSource: null, sectionHint: null };
    }
    return {
      status: 'OK',
      docSource: {
        sourceType: 'DRIVE_PDF',
        pdfDriveId: parsed.id,
        docModifiedTime: lt.docModifiedTime || lt.updatedAt || 'v5.1',
        pageBreakApplied: true,
        pdfSources: [{ kind: 'gas_exec_b64', pdfDriveId: parsed.id }],
        fallbackPreviewUrl: `https://drive.google.com/file/d/${parsed.id}/preview`,
        directDownloadUrl: `https://drive.google.com/file/d/${parsed.id}/view`
      },
      sectionHint: lt.sectionHint || null
    };
  }

  // T27-M04 hard lock: NEVER fallback to MASTER_DN_DOC_ID for canonical source, PENDING_UPDATE, or empty image columns
  if (docGuard.shouldBlockMasterFallback) {
    return { status: 'NO_LINK', docSource: null, sectionHint: null };
  }

  // Phase A transitional adapter: 5 linked tours in LAND TOUR ĐÀ NẴNG before GAS v6.1 syncs docSource
  const probeText = `${lt.shortDesc || ''} ${lt.title || ''} ${lt.name || ''}`;
  if (MASTER_DN_LINKED_RE.test(probeText)) {
    const hint = matchTourSection(lt, MASTER_DN_SECTIONS);
    return {
      status: 'OK',
      docSource: {
        sourceType: 'GOOGLE_DOC',
        originDocId: MASTER_DN_DOC_ID,
        mirrorDocId: MASTER_DN_DOC_ID,
        docModifiedTime: 'master-dn-v5.1',
        pageBreakApplied: false,
        pdfSources: [{ kind: 'gdoc_export', url: `https://docs.google.com/document/d/${MASTER_DN_DOC_ID}/export?format=pdf` }],
        fallbackPreviewUrl: `https://docs.google.com/document/d/${MASTER_DN_DOC_ID}/preview`,
        directDownloadUrl: `https://docs.google.com/document/d/${MASTER_DN_DOC_ID}/export?format=pdf`
      },
      sectionHint: hint
    };
  }

  return { status: 'NO_LINK', docSource: null, sectionHint: null };
}

// ===== 2-Tier Cache: RAM LRU Map (max 3 / 15MB) + Isolated IndexedDB `times_ctv_pdf_v1` (600ms hard guard) =====
function putRamCache(key, entry) {
  if (ramPdfCache.has(key)) ramPdfCache.delete(key);
  ramPdfCache.set(key, entry);
  let totalBytes = 0;
  for (const v of ramPdfCache.values()) totalBytes += (v?.bytes?.byteLength || 0);
  while ((ramPdfCache.size > RAM_LRU_MAX || totalBytes > RAM_MAX_BYTES) && ramPdfCache.size > 1) {
    const oldestKey = ramPdfCache.keys().next().value;
    const oldVal = ramPdfCache.get(oldestKey);
    totalBytes -= (oldVal?.bytes?.byteLength || 0);
    ramPdfCache.delete(oldestKey);
  }
}

export function openPdfDbWithGuard(timeoutMs = IDB_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const idb = globalThis.indexedDB;
    if (!idb || typeof idb.open !== 'function') {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (db) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), Math.max(50, Number(timeoutMs) || IDB_TIMEOUT_MS));
    let req;
    try {
      req = idb.open(PDF_DB_NAME, PDF_DB_VERSION);
    } catch (_) {
      finish(null);
      return;
    }
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      } catch (_) {}
    };
    req.onsuccess = () => {
      const db = req.result;
      if (db) {
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
        };
      }
      if (settled) {
        try { db?.close?.(); } catch (_) {}
        return;
      }
      finish(db);
    };
    req.onerror = () => finish(null);
    req.onblocked = () => finish(null);
  });
}

async function readPdfCache(key, idbTimeoutMs = IDB_TIMEOUT_MS) {
  if (ramPdfCache.has(key)) {
    const hit = ramPdfCache.get(key);
    putRamCache(key, hit);
    return hit;
  }
  let db = null;
  try {
    db = await openPdfDbWithGuard(idbTimeoutMs);
    if (!db) return null;
    const rec = await new Promise((resolve) => {
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, idbTimeoutMs);
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const r = tx.objectStore(IDB_STORE).get(key);
        r.onsuccess = () => { if (!done) { done = true; clearTimeout(t); resolve(r.result || null); } };
        r.onerror = () => { if (!done) { done = true; clearTimeout(t); resolve(null); } };
      } catch (_) {
        if (!done) { done = true; clearTimeout(t); resolve(null); }
      }
    });
    if (rec && rec.bytes) {
      const u8 = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
      if (hasPdfMagicBytes(u8)) {
        const entry = { bytes: u8, sectionMap: rec.sectionMap || null };
        putRamCache(key, entry);
        return entry;
      }
    }
  } catch (_) {
    // Zalo WKWebView / Private Mode / Brave: silently fall back to RAM LRU
  } finally {
    try { db?.close?.(); } catch (_) {}
  }
  return null;
}

async function writePdfCache(key, bytes, sectionMap = null, idbTimeoutMs = IDB_TIMEOUT_MS) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!hasPdfMagicBytes(u8)) return;
  const entry = { bytes: u8, sectionMap };
  putRamCache(key, entry);
  let db = null;
  try {
    db = await openPdfDbWithGuard(idbTimeoutMs);
    if (!db) return;
    await new Promise((resolve) => {
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; resolve(); } }, idbTimeoutMs);
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        store.put({ key, bytes: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), size: u8.byteLength, ts: Date.now(), sectionMap });
        if (typeof store.getAll === 'function') {
          const allReq = store.getAll();
          allReq.onsuccess = () => {
            const list = (allReq.result || []).sort((a, b) => (a.ts || 0) - (b.ts || 0));
            let total = list.reduce((s, it) => s + (it.size || 0), 0);
            while (total > IDB_MAX_BYTES && list.length > 1) {
              const victim = list.shift();
              if (victim.key !== key) {
                store.delete(victim.key);
                total -= (victim.size || 0);
              }
            }
          };
        }
        tx.oncomplete = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
        tx.onerror = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
      } catch (_) {
        if (!done) { done = true; clearTimeout(t); resolve(); }
      }
    });
  } catch (_) {
    // Soft ignore quota/security errors
  } finally {
    try { db?.close?.(); } catch (_) {}
  }
}

function decodeBase64ToUint8(b64) {
  const bin = globalThis.atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs, externalSignal = null) {
  const AC = globalThis.AbortController;
  const ctrl = typeof AC === 'function' ? new AC() : null;
  let timer = null;
  const onExtAbort = () => { try { ctrl?.abort(); } catch (_) {} };
  if (externalSignal) {
    if (externalSignal.aborted) throw new Error('ABORTED');
    externalSignal.addEventListener?.('abort', onExtAbort, { once: true });
  }
  try {
    const fetchPromise = fetchImpl(url, ctrl ? { ...init, signal: ctrl.signal } : init);
    if (!timeoutMs) return await fetchPromise;
    return await Promise.race([
      fetchPromise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { ctrl?.abort(); } catch (_) { /* noop */ }
          reject(new Error('FETCH_TIMEOUT'));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener?.('abort', onExtAbort);
  }
}

/**
 * Fetches PDF bytes via Simple CORS GET (credentials: 'omit', NO Range header) with %PDF- magic-byte validation + Zero-Blank-Screen fallback.
 */
export async function fetchPdfBytesWithFallback(docSource, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch?.bind(globalThis);
  const timeoutMs = Number(opts.timeoutMs || FETCH_TIMEOUT_MS);
  const retryDelayMs = Number(opts.retryDelayMs ?? RETRY_DELAY_MS);
  const idbTimeoutMs = Number(opts.idbTimeoutMs ?? IDB_TIMEOUT_MS);
  const externalSignal = opts.signal || null;
  const cacheKey = `${docSource.mirrorDocId || docSource.pdfDriveId || docSource.originDocId}::${docSource.docModifiedTime || 'v1'}`;

  if (!opts.bypassCache) {
    const cached = await readPdfCache(cacheKey, idbTimeoutMs);
    if (cached && cached.bytes && hasPdfMagicBytes(cached.bytes)) {
      return { ok: true, bytes: cached.bytes, sectionMap: cached.sectionMap, cacheKey, fromCache: true };
    }
  }

  const sources = Array.isArray(docSource.pdfSources) ? docSource.pdfSources : [];
  let lastErr = 'NO_PDF_SOURCE';

  for (const src of sources) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (externalSignal?.aborted) {
        return { ok: false, fallback: true, reason: 'ABORTED', previewUrl: docSource.fallbackPreviewUrl || '', downloadUrl: docSource.directDownloadUrl || docSource.fallbackPreviewUrl || '' };
      }
      if (attempt > 0 && retryDelayMs > 0) {
        await new Promise((r) => setTimeout(r, retryDelayMs));
      }
      try {
        if (!fetchImpl) throw new Error('FETCH_UNAVAILABLE');
        if (src.kind === 'gas_exec_b64') {
          const execBase = opts.gasExecUrl || docSource.gasExecUrl || '';
          if (!execBase) throw new Error('GAS_EXEC_URL_MISSING');
          const u = `${execBase}${execBase.includes('?') ? '&' : '?'}action=getLandtourPdf&id=${encodeURIComponent(src.pdfDriveId || docSource.pdfDriveId || '')}`;
          const res = await fetchWithTimeout(fetchImpl, u, { method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'follow' }, timeoutMs, externalSignal);
          if (!res.ok) throw new Error(`HTTP_${res.status}`);
          const payload = await res.json();
          if (!payload || !payload.ok || !payload.base64) throw new Error(payload?.error || 'GAS_B64_FAILED');
          const bytes = decodeBase64ToUint8(payload.base64);
          if (!hasPdfMagicBytes(bytes)) { lastErr = 'INVALID_PDF_MAGIC'; break; }
          await writePdfCache(cacheKey, bytes, null, idbTimeoutMs);
          return { ok: true, bytes, sectionMap: null, cacheKey, fromCache: false };
        }

        // Standard Simple CORS GET (gdoc_export / static URL) — strictly NO custom headers (no Range!)
        const res = await fetchWithTimeout(fetchImpl, src.url, {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          redirect: 'follow'
        }, timeoutMs, externalSignal);
        if (res.status === 429) {
          lastErr = 'HTTP_429';
          continue;
        }
        if (!res.ok) {
          lastErr = `HTTP_${res.status}`;
          break;
        }
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        // Strictly validate %PDF- magic bytes (catches HTML sign-in / Brave Shields redirect immediately!)
        if (!hasPdfMagicBytes(bytes)) {
          lastErr = 'INVALID_PDF_MAGIC';
          break;
        }
        await writePdfCache(cacheKey, bytes, null, idbTimeoutMs);
        return { ok: true, bytes, sectionMap: null, cacheKey, fromCache: false };
      } catch (err) {
        lastErr = String(err?.message || err || 'FETCH_ERROR');
      }
    }
  }

  return {
    ok: false,
    fallback: true,
    reason: lastErr,
    previewUrl: docSource.fallbackPreviewUrl || '',
    downloadUrl: docSource.directDownloadUrl || docSource.fallbackPreviewUrl || ''
  };
}

/**
 * Tier-2 Client Exact PDF Page Indexer: reads textContent + Y coordinates of every page (~15-30 ms for 10 pages).
 */
export async function indexPdfSectionBounds(pdfDoc, sectionHint) {
  const numPages = pdfDoc.numPages || 1;
  if (!sectionHint || !sectionHint.title) {
    return { startPage: 1, endPage: numPages, sharedStart: false, sharedEnd: false, scrollOffsetPx: 0, startCropBox: null, endCropBox: null };
  }

  const targetNorm = normalizeVi(String(sectionHint.title).replace(/^\s*\d+\s*[\/.\-)]\s*/, ''));
  const targetNum = String(sectionHint.title).match(/^\s*(\d+)\s*[\/.\-)]/)?.[1] || '';
  const nextNorm = sectionHint.nextTitle ? normalizeVi(String(sectionHint.nextTitle).replace(/^\s*\d+\s*[\/.\-)]\s*/, '')) : '';
  const nextNum = sectionHint.nextTitle ? (String(sectionHint.nextTitle).match(/^\s*(\d+)\s*[\/.\-)]/)?.[1] || '') : '';

  let startPage = 1;
  let startY = null;
  let nextPage = null;
  let nextY = null;
  let pageHeight = 842;
  let pageWidth = 595;

  for (let p = 1; p <= numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({ scale: 1.0 });
    pageHeight = vp.height || 842;
    pageWidth = vp.width || 595;
    const tc = await page.getTextContent();

    // Group items into visual lines by Y within 4pt
    const lines = [];
    for (const item of tc.items || []) {
      const str = String(item.str || '').trim();
      if (!str) continue;
      const y = Number(item.transform?.[5] ?? 0);
      let ln = lines.find((l) => Math.abs(l.y - y) < 4);
      if (!ln) {
        ln = { y, parts: [] };
        lines.push(ln);
      }
      ln.parts.push({ x: Number(item.transform?.[4] ?? 0), str });
    }
    lines.sort((a, b) => b.y - a.y);

    for (const ln of lines) {
      const fullLine = ln.parts.sort((a, b) => a.x - b.x).map((x) => x.str).join(' ').replace(/\s+/g, ' ').trim();
      const lineNorm = normalizeVi(fullLine);
      const isHeadingLine = /^\s*\d+\s*[\/.\-)]/.test(fullLine) || /^CHUONG TRINH/i.test(fullLine.replace(/Đ/g, 'D').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));

      if (startY === null && isHeadingLine) {
        const numMatch = !targetNum || new RegExp(`^\\s*${targetNum}\\s*[\\/.\\-)]`).test(fullLine);
        if (numMatch && targetNorm && lineNorm.includes(targetNorm)) {
          startPage = p;
          startY = ln.y;
          continue;
        }
      }
      if (startY !== null && nextY === null && nextNorm && isHeadingLine) {
        const nNumMatch = !nextNum || new RegExp(`^\\s*${nextNum}\\s*[\\/.\\-)]`).test(fullLine);
        if (nNumMatch && lineNorm.includes(nextNorm)) {
          nextPage = p;
          nextY = ln.y;
          break;
        }
      }
    }
    if (startY !== null && (!nextNorm || nextY !== null)) break;
  }

  if (startY === null) {
    return { startPage: 1, endPage: numPages, sharedStart: false, sharedEnd: false, scrollOffsetPx: 0, startCropBox: null, endCropBox: null };
  }

  return computeSectionCropAndScroll({
    startPage,
    endPage: nextPage || numPages,
    startY,
    nextY,
    nextPage,
    pageHeight,
    pageWidth,
    renderScale: 1
  });
}

function renderFallbackPreview(root, { previewUrl, downloadUrl, title }) {
  root.replaceChildren();
  const bar = el('div', undefined, 'tt-lt-doc-toolbar');
  const left = el('div', undefined, 'tt-lt-doc-tb-group');
  left.append(el('span', title || 'Chương trình tour', 'tt-lt-doc-title'));
  const right = el('div', undefined, 'tt-lt-doc-tb-group');
  if (downloadUrl) {
    const openBtn = el('a', 'Mở tài liệu gốc', 'tt-lt-doc-btn tt-lt-doc-btn-primary');
    openBtn.href = downloadUrl;
    openBtn.target = '_blank';
    openBtn.rel = 'noopener noreferrer';
    openBtn.style.textDecoration = 'none';
    right.append(openBtn);
  }
  bar.append(left, right);
  root.append(bar);

  if (previewUrl) {
    const iframe = el('iframe', undefined, 'tt-lt-doc-iframe');
    iframe.src = previewUrl;
    iframe.title = title || 'Chương trình tour';
    iframe.loading = 'lazy';
    root.append(iframe);
  } else {
    root.append(el('div', 'Không thể hiển thị bản xem trước. Vui lòng mở PDF trực tiếp.', 'tt-lt-doc-status'));
  }
}

/**
 * Mounts the 1:1 Embedded Landtour Google Doc Viewer directly under a Landtour title.
 * Safe in happy-dom (zero network calls if options.autoLoad === false or no Worker/Canvas2D).
 */
const landtourBookingDraftStore = new Map();

export function clearLandtourBookingDraftsForTest() {
  landtourBookingDraftStore.clear();
}

function resolveLandtourDraftKey(lt) {
  return String(lt?.id || lt?.tourKey || lt?.title || lt?.name || 'landtour_default').trim() || 'landtour_default';
}

/**
 * Adaptive 2-axis Landtour booking form (T24-M05):
 * - Driven 100% by detectLandtourPriceSchema(lt) (variantAxis x paxCounters).
 * - Rule [5.2 A]: Total shown beside 'Đặt tour & gửi Sales' & sent to Sales ALWAYS uses agencyPrice (markup = 0),
 *   free infants = 0đ and included in totalPax.
 * - LiveAutoSync protection: sets data-tt-live-sync-hold="1" on interaction & persists RAM draft per lt.id across re-mounts.
 * - Backward-compatible proxy inputs for legacy selectors ([data-tt-lt-book-date/pickup/pax/price-group/cta]).
 */
function buildLandtourBookingBar(lt, opts = {}) {
  const isDiscontinued = isLandtourDiscontinued(lt);
  if (isDiscontinued) {
    const archiveWrap = el('div', undefined, 'tt-lt-doc-book-bar tt-lt-doc-discontinued');
    archiveWrap.setAttribute('data-tt-lt-discontinued-banner', '1');
    archiveWrap.setAttribute('data-tt-lt-tour-id', resolveLandtourDraftKey(lt));
    archiveWrap.setAttribute('role', 'status');
    archiveWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:12px 14px;margin:10px 0;background:#FEF2F2;border:1px solid #FECACA;border-radius:12px;color:#991B1B;';
    const badge = el('strong', 'Hết hiệu lực – Ngừng bán', 'tt-lt-discontinued-title');
    badge.style.cssText = 'font-size:13.5px;font-weight:800;color:#991B1B;';
    const desc = el(
      'p',
      'Chương trình tour này đã hết hiệu lực và ngừng bán mới. Thông tin, hình ảnh và bảng giá lịch sử được giữ lại chỉ để tra cứu đối chiếu (không nhận đặt mới).',
      'tt-lt-discontinued-desc'
    );
    desc.style.cssText = 'margin:0;font-size:12.5px;line-height:1.45;color:#7F1D1D;';
    archiveWrap.append(badge, desc);
    return archiveWrap;
  }

  const schema = detectLandtourPriceSchema(lt);
  const draftKey = resolveLandtourDraftKey(lt);
  const savedDraft = landtourBookingDraftStore.get(draftKey) || null;
  const defaultPax = Math.max(1, Math.floor(Number(opts.defaultPax || 2)));
  const safeMarkup = Math.max(0, Math.round(Number(opts.markup || 0)));

  const hasPickupAxis = Boolean(
    schema.pickupAxis
    && schema.pickupAxis.kind === 'pickup'
    && Array.isArray(schema.pickupAxis.options)
    && schema.pickupAxis.options.length >= 2
  );
  const isCanonicalNew = Boolean(
    lt?.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI'
    || String(lt?.sourceGid || '') === '878309545'
  );
  const freeInfantPolicy = isCanonicalNew ? detectLandtourFreeInfantPolicy(lt) : { hasFreeInfant: false, condition: '', label: 'Em bé' };

  const buildInitialQuantities = () => {
    const qtyMap = {};
    const allKnownCounters = new Map();
    for (const list of Object.values(schema.countersByVariant || {})) {
      for (const c of list) allKnownCounters.set(c.key, c);
    }
    for (const bucket of Object.values(schema.countersByPickupAndVariant || {})) {
      for (const list of Object.values(bucket || {})) {
        for (const c of (Array.isArray(list) ? list : [])) allKnownCounters.set(c.key, c);
      }
    }
    for (const c of (schema.mixedCounters || [])) {
      allKnownCounters.set(c.key, c);
    }
    for (const [k, c] of allKnownCounters.entries()) {
      qtyMap[k] = c.defaultQty > 0 ? defaultPax : 0;
    }
    if (freeInfantPolicy.hasFreeInfant) {
      qtyMap.policy_free_infant = 0;
    }
    return qtyMap;
  };

  const validVariantKeys = new Set(
    schema.variantAxis.options.length
      ? schema.variantAxis.options.map((o) => o.key)
      : ['default']
  );
  const validPickupKeys = new Set(
    hasPickupAxis ? schema.pickupAxis.options.map((o) => o.key) : []
  );

  const draft = {
    dirty: Boolean(savedDraft?.dirty),
    date: savedDraft ? String(savedDraft.date || '') : String(opts.defaultDate || '').trim(),
    pickup: savedDraft ? String(savedDraft.pickup || '') : String(opts.defaultPickup || '').trim(),
    pickupKey: (hasPickupAxis && savedDraft && validPickupKeys.has(savedDraft.pickupKey))
      ? savedDraft.pickupKey
      : (hasPickupAxis ? (schema.defaultPickupKey || schema.pickupAxis.options[0].key) : ''),
    variantKey: (savedDraft && validVariantKeys.has(savedDraft.variantKey))
      ? savedDraft.variantKey
      : schema.defaultVariantKey,
    mixedMode: Boolean(schema.variantAxis.allowMixedSplit && savedDraft?.mixedMode),
    quantities: {
      ...buildInitialQuantities(),
      ...(savedDraft?.quantities && typeof savedDraft.quantities === 'object' ? savedDraft.quantities : {})
    }
  };

  const wrap = el('div', undefined, 'tt-lt-doc-book-bar');
  wrap.setAttribute('data-tt-lt-booking-bar', '1');
  wrap.setAttribute('data-tt-lt-schema-axis', hasPickupAxis ? 'pickup_x_nationality' : schema.variantAxis.kind);
  wrap.setAttribute('data-tt-lt-tour-id', draftKey);
  if (draft.dirty) wrap.setAttribute('data-tt-live-sync-hold', '1');
  wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding:12px;margin:10px 0;background:#F8F5F0;border:1px solid #E5DDD2;border-radius:12px;';

  const persistDraft = () => {
    draft.dirty = true;
    wrap.setAttribute('data-tt-live-sync-hold', '1');
    landtourBookingDraftStore.set(draftKey, {
      dirty: true,
      date: draft.date,
      pickup: draft.pickup,
      pickupKey: draft.pickupKey,
      variantKey: draft.variantKey,
      mixedMode: draft.mixedMode,
      quantities: { ...draft.quantities }
    });
  };

  const clearDraftHold = () => {
    draft.dirty = false;
    wrap.removeAttribute('data-tt-live-sync-hold');
    landtourBookingDraftStore.delete(draftKey);
  };

  const mkField = (labelText, inputEl, extraCss = '') => {
    const lbl = el('label', undefined, 'tt-lt-doc-book-field');
    lbl.style.cssText = `display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:#2E3A36;min-width:0;${extraCss}`;
    lbl.append(el('span', labelText), inputEl);
    return lbl;
  };

  // Row 1: Ngày đi + Điểm đón on 1 compact row on Mobile when space permits
  const topRow = el('div', undefined, 'tt-lt-book-top-row');
  topRow.style.cssText = 'display:grid;grid-template-columns:minmax(130px,1fr) minmax(138px,1.25fr);gap:8px;width:100%;';

  const dateIn = el('input');
  dateIn.type = 'date';
  dateIn.setAttribute('aria-label', 'Ngày đi tour');
  dateIn.setAttribute('data-tt-lt-book-date', '1');
  dateIn.style.cssText = 'width:100%;min-height:36px;padding:6px 8px;border:1px solid #CFD9D4;border-radius:8px;background:#FFFFFF;font:inherit;box-sizing:border-box;';
  dateIn.value = draft.date;
  const onDateUpdate = () => {
    draft.date = String(dateIn.value || '').trim();
    persistDraft();
    refreshSummary();
  };
  dateIn.oninput = onDateUpdate;
  dateIn.onchange = onDateUpdate;

  const pickupIn = el('input');
  pickupIn.type = 'text';
  pickupIn.placeholder = 'VD: KS Đà Nẵng / Hội An';
  pickupIn.setAttribute('aria-label', 'Điểm đón khách');
  pickupIn.setAttribute('data-tt-lt-book-pickup', '1');
  pickupIn.style.cssText = 'width:100%;min-height:36px;padding:6px 8px;border:1px solid #CFD9D4;border-radius:8px;background:#FFFFFF;font:inherit;box-sizing:border-box;';
  pickupIn.value = draft.pickup;
  const onPickupUpdate = () => {
    draft.pickup = normalizeBookingTextNfc(pickupIn.value || '').trim();
    persistDraft();
  };
  pickupIn.oninput = onPickupUpdate;
  pickupIn.onchange = onPickupUpdate;

  topRow.append(mkField('Ngày đi', dateIn), mkField('Điểm đón', pickupIn));
  wrap.append(topRow);

  const tetNoticeEl = el('div', '', 'tt-lt-book-tet-notice');
  tetNoticeEl.setAttribute('data-tt-lt-tet-notice', '1');
  tetNoticeEl.hidden = true;
  wrap.append(tetNoticeEl);

  // Legacy proxy controls (visible for single-price tours; hidden synced proxies for 2-axis stepper UI)
  const paxIn = el('input');
  paxIn.type = 'number';
  paxIn.min = '1';
  paxIn.max = '99';
  paxIn.setAttribute('aria-label', 'Số khách đi tour');
  paxIn.setAttribute('data-tt-lt-book-pax', '1');

  const groupSel = el('select');
  groupSel.setAttribute('aria-label', 'Nhóm giá tour');
  groupSel.setAttribute('data-tt-lt-book-price-group', '1');
  groupSel.hidden = true;
  groupSel.style.display = 'none';

  const proxyGroupEntries = schema.variantAxis.options.length
    ? schema.variantAxis.options.map((opt) => {
      const counters = schema.getCountersForVariant(opt.key, false);
      const primary = counters.find((c) => !c.isFree) || counters[0];
      return {
        variantKey: opt.key,
        label: primary?.sourceLabel || opt.label
      };
    })
    : [{
      variantKey: 'default',
      label: schema.paxCounters[0]?.sourceLabel || 'Tiêu chuẩn'
    }];

  proxyGroupEntries.forEach((entry, idx) => {
    const o = el('option', entry.label);
    o.value = String(idx);
    groupSel.append(o);
  });

  let lastSyncedProxyPax = '';
  let lastSyncedProxyGroup = '';

  const lookupCounterCondition = (counter) => {
    if (counter?.condition) return String(counter.condition).trim();
    const normRows = Array.isArray(schema.normalizedPrices) ? schema.normalizedPrices : [];
    const hit = normRows.find((r) => (
      String(r?.label || '') === String(counter?.sourceLabel || '')
      && r?.retailPrice === counter?.retailPrice
      && r?.agencyPrice === counter?.agencyPrice
      && Boolean(r?.isFree) === Boolean(counter?.isFree)
    ));
    return String(hit?.condition || '').trim();
  };

  const sanitizeCounterLabel = (counter, text) => {
    const s = String(text || '').trim();
    if (!counter?.isFree && (Number(counter?.agencyPrice || 0) > 0 || Number(counter?.retailPrice || 0) > 0)) {
      return s.replace(/\s*\(\s*mi[ễe]n\s*ph[íi]\s*\)\s*/giu, '').trim() || String(counter.sourceLabel || s);
    }
    return s;
  };

  const getActiveCounters = () => {
    const base = schema.getCountersForVariant(draft.variantKey, draft.mixedMode, draft.pickupKey) || [];
    const enriched = base.map((c) => {
      const condition = lookupCounterCondition(c);
      return {
        ...c,
        label: sanitizeCounterLabel(c, c.label),
        mixedLabel: sanitizeCounterLabel(c, c.mixedLabel),
        ...(condition ? { condition } : {})
      };
    });
    if (
      isCanonicalNew
      && !schema.isSinglePrice
      && freeInfantPolicy.hasFreeInfant
      && !enriched.some((c) => c.isFree === true)
    ) {
      enriched.push({
        key: 'policy_free_infant',
        label: freeInfantPolicy.label,
        mixedLabel: freeInfantPolicy.label,
        sourceLabel: freeInfantPolicy.label,
        condition: freeInfantPolicy.condition,
        role: 'infant',
        variantKey: 'shared',
        sharedAcrossVariants: true,
        retailPrice: 0,
        agencyPrice: 0,
        isFree: true,
        unit: 'khách',
        defaultQty: 0
      });
    }
    return enriched;
  };

  const getPrimaryCounter = (counters) => (
    counters.find((c) => !c.isFree && (c.role === 'adult' || c.role === 'general'))
    || counters.find((c) => !c.isFree)
    || counters[0]
  );

  // Axis 1: Variant Selector (ONLY rendered when tour has meaningful distinct variants like VN/Intl or Pickup)
  const variantHost = el('div', undefined, 'tt-lt-book-variant-host');
  const countersHost = el('div', undefined, 'tt-lt-book-counters-host');
  const summaryHost = el('div', undefined, 'tt-lt-book-footer');
  summaryHost.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding-top:8px;border-top:1px solid #E5DDD2;';

  const totalWrap = el('div', undefined, 'tt-lt-book-total-wrap');
  totalWrap.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:170px;flex:1 1 200px;';
  const totalTitle = el('span', 'Tổng CTV gửi Sales', 'tt-lt-book-total-lbl');
  totalTitle.style.cssText = 'font-size:11px;font-weight:700;letter-spacing:0.03em;text-transform:uppercase;color:#52665E;';
  const totalAmountEl = el('strong', '', 'tt-lt-book-total-val');
  totalAmountEl.setAttribute('data-tt-lt-ctv-total', '1');
  totalAmountEl.style.cssText = 'font-size:17px;font-weight:800;color:#143B31;font-variant-numeric:tabular-nums;';
  const breakdownEl = el('span', '', 'tt-lt-book-breakdown');
  breakdownEl.setAttribute('data-tt-lt-breakdown', '1');
  breakdownEl.style.cssText = 'font-size:12px;color:#475953;';
  const retailRefEl = el('span', '', 'tt-lt-book-retail-ref');
  retailRefEl.setAttribute('data-tt-lt-retail-ref', '1');
  retailRefEl.style.cssText = 'font-size:11.5px;color:#7A1638;';
  retailRefEl.hidden = true;
  totalWrap.append(totalTitle, totalAmountEl, breakdownEl, retailRefEl);

  const bookBtn = el(
    'button',
    opts.isExpired ? 'Hỏi Sales kiểm tra giá mới' : 'Hỏi Sales / Đặt tour',
    'tt-lt-doc-btn tt-lt-doc-btn-primary'
  );
  bookBtn.type = 'button';
  bookBtn.setAttribute('data-tt-lt-book-cta', '1');
  bookBtn.setAttribute('data-tt-booking-entry', 'landtour');
  if (opts.isExpired) bookBtn.setAttribute('data-tt-ask-sales-new-price', '1');
  summaryHost.append(totalWrap, bookBtn);

  const computeCurrentTotals = () => {
    const activeCounters = getActiveCounters();
    const selections = activeCounters.map((c) => {
      const qty = Math.max(0, Math.floor(Number(draft.quantities[c.key] ?? 0)));
      const displayLabel = draft.mixedMode
        ? c.mixedLabel
        : (activeCounters.length === 1 && schema.variantAxis.kind !== 'none' ? c.sourceLabel : c.label);
      return {
        ...c,
        qty,
        displayLabel
      };
    });
    return {
      activeCounters,
      selections,
      totals: computeLandtourOrderTotals({
        selections,
        markup: safeMarkup,
        useDate: draft.date,
        tour: lt
      })
    };
  };

  const syncLegacyProxies = (activeCounters, totals) => {
    const primary = getPrimaryCounter(activeCounters);
    const paxVal = String(Math.max(1, totals.totalPax || (primary ? Number(draft.quantities[primary.key] || 0) : 1)));
    paxIn.value = paxVal;
    lastSyncedProxyPax = paxVal;

    const grpIdx = Math.max(0, proxyGroupEntries.findIndex((e) => e.variantKey === draft.variantKey));
    groupSel.value = String(grpIdx);
    lastSyncedProxyGroup = String(grpIdx);
  };

  const reconcileLegacyProxyOverrides = () => {
    const curGroupVal = String(groupSel.value || '0');
    if (curGroupVal !== lastSyncedProxyGroup) {
      const idx = Number(curGroupVal);
      const entry = proxyGroupEntries[idx];
      if (entry && validVariantKeys.has(entry.variantKey)) {
        draft.variantKey = entry.variantKey;
        draft.mixedMode = false;
      }
    }
    const curPaxVal = String(paxIn.value || '').trim();
    if (curPaxVal !== lastSyncedProxyPax && curPaxVal !== '') {
      const parsedPax = Math.max(1, Math.floor(Number(curPaxVal) || 1));
      const activeCounters = getActiveCounters();
      const primary = getPrimaryCounter(activeCounters);
      for (const c of activeCounters) {
        draft.quantities[c.key] = (primary && c.key === primary.key) ? parsedPax : 0;
      }
    }
  };

  const refreshSummary = () => {
    const { activeCounters, totals } = computeCurrentTotals();
    syncLegacyProxies(activeCounters, totals);

    if (totals.tetBlocked) {
      tetNoticeEl.hidden = false;
      tetNoticeEl.setAttribute('role', 'alert');
      tetNoticeEl.setAttribute('data-tt-lt-tet-blackout', '1');
      tetNoticeEl.removeAttribute('data-tt-lt-tet-surcharge');
      tetNoticeEl.style.cssText = 'padding:8px 10px;border-radius:8px;border:1px solid #FCA5A5;background:#FEE2E2;color:#991B1B;font-size:12px;font-weight:700;line-height:1.4;';
      tetNoticeEl.textContent = totals.tetMessage || LANDTOUR_TET_2027_BLACKOUT_MESSAGE;
      totalAmountEl.textContent = totals.tetMessage || LANDTOUR_TET_2027_BLACKOUT_MESSAGE;
      bookBtn.disabled = true;
      bookBtn.setAttribute('data-tt-lt-tet-blocked', '1');
    } else if (totals.tetSurchargeApplied) {
      tetNoticeEl.hidden = false;
      tetNoticeEl.setAttribute('role', 'status');
      tetNoticeEl.removeAttribute('data-tt-lt-tet-blackout');
      tetNoticeEl.setAttribute('data-tt-lt-tet-surcharge', '1');
      tetNoticeEl.style.cssText = 'padding:8px 10px;border-radius:8px;border:1px solid #FCD34D;background:#FFFBEB;color:#92400E;font-size:12px;font-weight:650;line-height:1.4;';
      tetNoticeEl.textContent = totals.tetSurchargeNotice;
      bookBtn.removeAttribute('data-tt-lt-tet-blocked');
      if (totals.ctvNetTotal !== null) {
        totalAmountEl.textContent = `${formatPrice(totals.ctvNetTotal)} (${totals.totalPax} khách)`;
      } else if (totals.totalPax > 0) {
        totalAmountEl.textContent = `Liên hệ Sales (${totals.totalPax} khách)`;
      } else {
        totalAmountEl.textContent = 'Chọn số khách';
      }
      bookBtn.disabled = totals.totalPax <= 0;
    } else {
      tetNoticeEl.hidden = true;
      tetNoticeEl.textContent = '';
      tetNoticeEl.removeAttribute('data-tt-lt-tet-blackout');
      tetNoticeEl.removeAttribute('data-tt-lt-tet-surcharge');
      bookBtn.removeAttribute('data-tt-lt-tet-blocked');
      if (totals.ctvNetTotal !== null) {
        totalAmountEl.textContent = `${formatPrice(totals.ctvNetTotal)} (${totals.totalPax} khách)`;
      } else if (totals.totalPax > 0) {
        totalAmountEl.textContent = `Liên hệ Sales (${totals.totalPax} khách)`;
      } else {
        totalAmountEl.textContent = 'Chọn số khách';
      }
      bookBtn.disabled = totals.totalPax <= 0;
    }

    if (totals.breakdownLines.length) {
      const tetTag = (totals.tetSurchargeApplied && totals.tetSurchargeTotalVnd > 0)
        ? ` · Phụ thu Tết +${formatPrice(totals.tetSurchargeTotalVnd)}`
        : '';
      breakdownEl.textContent = `${totals.breakdownLines.join(' · ')}${tetTag}`;
      breakdownEl.hidden = false;
    } else {
      breakdownEl.textContent = '';
      breakdownEl.hidden = true;
    }

    if (!totals.tetBlocked && safeMarkup > 0 && totals.customerQuoteTotal !== null && totals.totalPax > 0) {
      retailRefEl.textContent = `Báo khách lẻ tham khảo (+${formatPrice(safeMarkup)}/khách tính phí): ${formatPrice(totals.customerQuoteTotal)} (không cộng vào đơn gửi Sales)`;
      retailRefEl.hidden = false;
    } else {
      retailRefEl.textContent = '';
      retailRefEl.hidden = true;
    }
  };

  const renderVariantControls = () => {
    variantHost.replaceChildren();
    const hasVariantAxis = schema.variantAxis.kind !== 'none' && schema.variantAxis.options.length >= 2;
    if (!hasPickupAxis && !hasVariantAxis) {
      variantHost.hidden = true;
      return;
    }
    variantHost.hidden = false;

    const stack = el('div', undefined, 'tt-lt-book-axes-stack');
    stack.style.cssText = 'display:flex;flex-direction:column;gap:8px;';

    if (hasPickupAxis) {
      const pBar = el('div', undefined, 'tt-lt-book-variant-bar tt-lt-book-pickup-bar');
      pBar.setAttribute('data-tt-lt-pickup-bar', 'pickup');
      pBar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;';
      const pLbl = el('span', `${schema.pickupAxis.label || 'Điểm đón tính giá'}:`, 'tt-lt-book-axis-lbl');
      pLbl.style.cssText = 'font-size:12px;font-weight:700;color:#2E3A36;';
      pBar.append(pLbl);

      for (const pOpt of schema.pickupAxis.options) {
        const pActive = draft.pickupKey === pOpt.key;
        const pb = el('button', pOpt.label, 'tt-lt-book-variant-btn' + (pActive ? ' is-active' : ''));
        pb.type = 'button';
        pb.setAttribute('data-tt-lt-pickup-opt', pOpt.key);
        pb.setAttribute('aria-pressed', String(pActive));
        pb.style.cssText = pActive
          ? 'min-height:34px;padding:5px 12px;border-radius:8px;border:1px solid #163A32;background:#163A32;color:#FFFFFF;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;'
          : 'min-height:34px;padding:5px 12px;border-radius:8px;border:1px solid #C8D5CF;background:#FFFFFF;color:#243831;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;';
        pb.onclick = () => {
          draft.pickupKey = pOpt.key;
          const nextCounters = schema.getCountersForVariant(draft.variantKey, draft.mixedMode, pOpt.key);
          const totalInNext = nextCounters.reduce((sum, c) => sum + Math.max(0, Number(draft.quantities[c.key] || 0)), 0);
          if (totalInNext === 0) {
            const primary = getPrimaryCounter(nextCounters);
            if (primary) draft.quantities[primary.key] = defaultPax;
          }
          persistDraft();
          renderVariantControls();
          renderCounters();
          refreshSummary();
        };
        pBar.append(pb);
      }
      stack.append(pBar);
    }

    if (hasVariantAxis) {
      const bar = el('div', undefined, 'tt-lt-book-variant-bar');
      bar.setAttribute('data-tt-lt-variant-bar', schema.variantAxis.kind);
      bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;';

      const left = el('div', undefined, 'tt-lt-book-variant-group');
      left.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;';
      const axisLbl = el('span', `${schema.variantAxis.label}:`, 'tt-lt-book-axis-lbl');
      axisLbl.style.cssText = 'font-size:12px;font-weight:700;color:#2E3A36;';
      left.append(axisLbl);

      for (const opt of schema.variantAxis.options) {
        const active = !draft.mixedMode && draft.variantKey === opt.key;
        const b = el('button', opt.label, 'tt-lt-book-variant-btn' + (active ? ' is-active' : ''));
        b.type = 'button';
        b.setAttribute('data-tt-lt-variant-opt', opt.key);
        b.setAttribute('aria-pressed', String(active));
        b.style.cssText = active
          ? 'min-height:34px;padding:5px 12px;border-radius:8px;border:1px solid #163A32;background:#163A32;color:#FFFFFF;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;'
          : 'min-height:34px;padding:5px 12px;border-radius:8px;border:1px solid #C8D5CF;background:#FFFFFF;color:#243831;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;';
        b.onclick = () => {
          draft.variantKey = opt.key;
          draft.mixedMode = false;
          // Ensure target variant has at least 1 primary guest if all its counters are 0
          const nextCounters = schema.getCountersForVariant(opt.key, false, draft.pickupKey);
          const totalInNext = nextCounters.reduce((sum, c) => sum + Math.max(0, Number(draft.quantities[c.key] || 0)), 0);
          if (totalInNext === 0) {
            const primary = getPrimaryCounter(nextCounters);
            if (primary) draft.quantities[primary.key] = defaultPax;
          }
          persistDraft();
          renderVariantControls();
          renderCounters();
          refreshSummary();
        };
        left.append(b);
      }
      bar.append(left);

      if (schema.variantAxis.allowMixedSplit) {
        const mixLbl = el('label', undefined, 'tt-lt-book-mixed-toggle');
        mixLbl.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#2E3A36;cursor:pointer;';
        const mixCb = el('input');
        mixCb.type = 'checkbox';
        mixCb.checked = draft.mixedMode;
        mixCb.setAttribute('data-tt-lt-mixed-toggle', '1');
        mixCb.onchange = () => {
          draft.mixedMode = Boolean(mixCb.checked);
          persistDraft();
          renderVariantControls();
          renderCounters();
          refreshSummary();
        };
        mixLbl.append(mixCb, el('span', 'Đoàn hỗn hợp (VN + Quốc tế)'));
        bar.append(mixLbl);
      }

      stack.append(bar);
    }

    variantHost.append(stack);
  };

  const renderCounters = () => {
    countersHost.replaceChildren();
    const activeCounters = getActiveCounters();

    if (schema.isSinglePrice) {
      // Single-price tour: show ONLY 1 compact 'Số khách' row with stepper + numeric input (0 extra dropdown!)
      const c = activeCounters[0];
      const curQty = Math.max(1, Math.floor(Number(draft.quantities[c.key] ?? defaultPax)));
      draft.quantities[c.key] = curQty;

      const singleRow = el('div', undefined, 'tt-lt-book-single-pax');
      singleRow.setAttribute('data-tt-lt-counters', '1');
      singleRow.setAttribute('data-tt-lt-counter-row', c.key);
      singleRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;background:#FFFFFF;border:1px solid #DFD7CC;border-radius:9px;';

      const info = el('div');
      info.style.cssText = 'display:flex;flex-direction:column;gap:2px;';
      const unitStr = formatLandtourCellPrice(c.agencyPrice ?? c.retailPrice, { isFree: c.isFree, missingLabel: 'Liên hệ' });
      info.append(
        el('strong', 'Số khách', 'tt-lt-book-counter-name'),
        el('span', c.isFree ? 'Miễn phí (0đ)' : (unitStr === 'Liên hệ' ? 'Sales báo giá' : `${unitStr}/${c.unit}`), 'tt-lt-book-counter-price')
      );
      info.firstChild.style.cssText = 'font-size:13px;color:#182C25;';
      info.lastChild.style.cssText = 'font-size:11.5px;color:#566A62;';

      const stepper = el('div', undefined, 'tt-lt-book-stepper');
      stepper.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
      const decBtn = el('button', '-', 'tt-lt-step-btn');
      decBtn.type = 'button';
      decBtn.setAttribute('aria-label', 'Giảm số khách');
      decBtn.setAttribute('data-tt-lt-step-dec', c.key);
      decBtn.style.cssText = 'width:32px;height:32px;border-radius:8px;border:1px solid #C8D5CF;background:#F4F7F5;color:#143B31;font-weight:800;cursor:pointer;';

      paxIn.hidden = false;
      paxIn.style.cssText = 'width:56px;min-height:32px;text-align:center;border:1px solid #CFD9D4;border-radius:8px;font:inherit;font-weight:700;background:#FFFFFF;';
      paxIn.value = String(curQty);
      const onSinglePaxInput = () => {
        const nextVal = Math.max(1, Math.min(99, Math.floor(Number(paxIn.value || 1))));
        draft.quantities[c.key] = nextVal;
        persistDraft();
        refreshSummary();
      };
      paxIn.oninput = onSinglePaxInput;
      paxIn.onchange = onSinglePaxInput;

      const incBtn = el('button', '+', 'tt-lt-step-btn');
      incBtn.type = 'button';
      incBtn.setAttribute('aria-label', 'Tăng số khách');
      incBtn.setAttribute('data-tt-lt-step-inc', c.key);
      incBtn.style.cssText = 'width:32px;height:32px;border-radius:8px;border:1px solid #163A32;background:#163A32;color:#FFFFFF;font-weight:800;cursor:pointer;';

      decBtn.onclick = () => {
        const next = Math.max(1, Number(draft.quantities[c.key] || 1) - 1);
        draft.quantities[c.key] = next;
        paxIn.value = String(next);
        persistDraft();
        refreshSummary();
      };
      incBtn.onclick = () => {
        const next = Math.min(99, Number(draft.quantities[c.key] || 0) + 1);
        draft.quantities[c.key] = next;
        paxIn.value = String(next);
        persistDraft();
        refreshSummary();
      };

      stepper.append(decBtn, paxIn, incBtn);
      singleRow.append(info, stepper);
      countersHost.append(singleRow);
      return;
    }

    // Multi-counter / 2-axis adaptive stepper rows
    paxIn.hidden = true;
    paxIn.style.display = 'none';

    const listBox = el('div', undefined, 'tt-lt-book-counters');
    listBox.setAttribute('data-tt-lt-counters', '1');
    listBox.style.cssText = 'display:flex;flex-direction:column;gap:6px;';

    for (const c of activeCounters) {
      const curQty = Math.max(0, Math.floor(Number(draft.quantities[c.key] ?? 0)));
      draft.quantities[c.key] = curQty;

      const row = el('div', undefined, 'tt-lt-book-counter-row');
      row.setAttribute('data-tt-lt-counter-row', c.key);
      if (c.isFree) row.setAttribute('data-tt-lt-counter-free', '1');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 10px;background:#FFFFFF;border:1px solid #DFD7CC;border-radius:9px;';

      const info = el('div');
      info.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;';
      const lblText = draft.mixedMode ? c.mixedLabel : c.label;
      const nameEl = el('strong', lblText, 'tt-lt-book-counter-name');
      nameEl.style.cssText = 'font-size:13px;color:#182C25;';
      info.append(nameEl);

      if (c.condition) {
        const condEl = el('span', c.condition, 'tt-lt-book-counter-cond');
        condEl.setAttribute('data-tt-lt-counter-cond', '1');
        condEl.style.cssText = 'font-size:11px;color:#5A6D65;line-height:1.3;';
        info.append(condEl);
      }

      const priceLabel = c.isFree
        ? 'Miễn phí (0đ)'
        : (() => {
          const amt = c.agencyPrice ?? c.retailPrice;
          return amt !== null && amt > 0 ? `${formatPrice(amt)}/${c.unit}` : 'Liên hệ';
        })();
      const priceEl = el('span', priceLabel, 'tt-lt-book-counter-price');
      priceEl.style.cssText = c.isFree
        ? 'font-size:11.5px;font-weight:700;color:#186A4B;'
        : 'font-size:11.5px;color:#566A62;font-variant-numeric:tabular-nums;';
      info.append(priceEl);

      const stepper = el('div', undefined, 'tt-lt-book-stepper');
      stepper.style.cssText = 'display:inline-flex;align-items:center;gap:8px;flex-shrink:0;';

      const decBtn = el('button', '-', 'tt-lt-step-btn');
      decBtn.type = 'button';
      decBtn.setAttribute('aria-label', `Giảm ${lblText}`);
      decBtn.setAttribute('data-tt-lt-step-dec', c.key);
      decBtn.style.cssText = 'width:32px;height:32px;border-radius:8px;border:1px solid #C8D5CF;background:#F4F7F5;color:#143B31;font-weight:800;cursor:pointer;';

      const valSpan = el('span', String(curQty), 'tt-lt-step-val');
      valSpan.setAttribute('data-tt-lt-step-val', c.key);
      valSpan.style.cssText = 'min-width:24px;text-align:center;font-size:14px;font-weight:800;color:#142822;font-variant-numeric:tabular-nums;';

      const incBtn = el('button', '+', 'tt-lt-step-btn');
      incBtn.type = 'button';
      incBtn.setAttribute('aria-label', `Tăng ${lblText}`);
      incBtn.setAttribute('data-tt-lt-step-inc', c.key);
      incBtn.style.cssText = 'width:32px;height:32px;border-radius:8px;border:1px solid #163A32;background:#163A32;color:#FFFFFF;font-weight:800;cursor:pointer;';

      decBtn.onclick = () => {
        const next = Math.max(0, Number(draft.quantities[c.key] || 0) - 1);
        draft.quantities[c.key] = next;
        valSpan.textContent = String(next);
        persistDraft();
        refreshSummary();
      };
      incBtn.onclick = () => {
        const next = Math.min(99, Number(draft.quantities[c.key] || 0) + 1);
        draft.quantities[c.key] = next;
        valSpan.textContent = String(next);
        persistDraft();
        refreshSummary();
      };

      stepper.append(decBtn, valSpan, incBtn);
      row.append(info, stepper);
      listBox.append(row);
    }

    countersHost.append(listBox);
  };

  bookBtn.onclick = () => {
    reconcileLegacyProxyOverrides();
    const selectedDate = String(dateIn.value || '').trim();
    draft.date = selectedDate;
    const pickup = normalizeBookingTextNfc(pickupIn.value || '').trim();
    const { activeCounters, totals } = computeCurrentTotals();
    if (totals.blocked || totals.tetBlocked || totals.discontinued) {
      refreshSummary();
      return {
        ok: false,
        blocked: true,
        error: totals.tetErrorCode || 'TET_BLACKOUT_DATE',
        message: totals.tetMessage || LANDTOUR_TET_2027_BLACKOUT_MESSAGE
      };
    }
    const activeVariantObj = schema.variantAxis.options.find((o) => o.key === draft.variantKey) || null;
    const activePickupObj = hasPickupAxis
      ? (schema.pickupAxis.options.find((o) => o.key === draft.pickupKey) || null)
      : null;

    // Rule [5.2 A]: Sales booking total is ALWAYS ctvNetTotal (agencyPrice only, markup = 0, free = 0đ, + single Tet surcharge on 07-08/02/2027)
    const totalVnd = totals.ctvNetTotal;
    const productTitle = normalizeBookingTextNfc(`[Tour] ${lt?.title || lt?.name || 'Landtour'}`).trim();

    const activeNonZero = totals.breakdownItems || [];
    const singleGroupLabel = activeNonZero.length === 1
      ? (activeCounters.length === 1 ? (activeCounters[0]?.sourceLabel || activeNonZero[0].label) : activeNonZero[0].label)
      : (draft.mixedMode ? 'Đoàn hỗn hợp (VN + Quốc tế)' : (activeVariantObj?.label || ''));

    const paxSummary = activeNonZero.length > 1
      ? `${totals.totalPax} khách (${totals.breakdownLines.join(', ')})`
      : `${totals.totalPax} khách${singleGroupLabel ? ` · ${singleGroupLabel}` : ''}`;

    const pickupAxisLine = activePickupObj ? `Điểm đón tính giá: ${activePickupObj.label}` : '';
    const variantLine = schema.variantAxis.kind === 'pickup' && activeVariantObj
      ? `Điểm đón tính giá: ${activeVariantObj.label}`
      : (schema.variantAxis.kind === 'nationality'
        ? `Nhóm khách: ${draft.mixedMode ? 'Đoàn hỗn hợp (VN + Quốc tế)' : (activeVariantObj?.label || '')}`
        : '');

    const extraLines = [
      lt?.destination ? `Điểm đến: ${normalizeBookingTextNfc(lt.destination)}` : '',
      lt?.departure ? `Khởi hành: ${normalizeBookingTextNfc(lt.departure)}` : '',
      selectedDate ? `Ngày đi: ${selectedDate}` : '',
      pickup ? `Điểm đón: ${pickup}` : '',
      pickupAxisLine,
      variantLine,
      `Số khách: ${totals.totalPax} khách`,
      totals.breakdownLines.length ? `Chi tiết khách: ${totals.breakdownLines.join(', ')}` : '',
      totals.tetSurchargeApplied && totals.tetSurchargeTotalVnd > 0
        ? `Phụ thu Tết (07–08/02/2027): +${formatPrice(totals.tetSurchargeTotalVnd)} (${totals.tetChargeablePax} khách NL & TE)`
        : '',
      totalVnd !== null ? `Tổng tiền CTV gửi Sales: ${formatPrice(totalVnd)}` : ''
    ].filter(Boolean);
    const extraBody = extraLines.join('\n');

    const modalOpener = typeof opts.openBookingModal === 'function'
      ? opts.openBookingModal
      : openSharedBookingRequestModal;

    const fallbackPayload = {
      entryPoint: 'landtour',
      id: lt?.id || '',
      tourId: lt?.id || '',
      productId: lt?.id || '',
      hotelName: productTitle,
      province: lt?.destination || '',
      departureDate: selectedDate,
      pickup,
      pickupAxisLabel: activePickupObj?.label || '',
      pax: totals.totalPax,
      priceGroupLabel: singleGroupLabel,
      breakdownLines: totals.breakdownLines,
      ctvNetTotal: totalVnd,
      tetSurchargeApplied: Boolean(totals.tetSurchargeApplied),
      tetSurchargeTotalVnd: totals.tetSurchargeTotalVnd || 0,
      tetChargeablePax: totals.tetChargeablePax || 0,
      totalVnd,
      extraBody
    };

    return modalOpener({
      entryPoint: 'landtour',
      tour: lt,
      tourId: lt?.id || '',
      productId: lt?.id || '',
      quoteCode: String(opts.quoteCode || '').trim(),
      productTitle,
      stayDates: selectedDate || normalizeBookingTextNfc(lt?.departure || ''),
      useDate: selectedDate,
      paxSummary,
      totalVnd,
      tetSurchargeApplied: Boolean(totals.tetSurchargeApplied),
      tetSurchargeTotalVnd: totals.tetSurchargeTotalVnd || 0,
      tetChargeablePax: totals.tetChargeablePax || 0,
      assignedSalesEmail: String(opts.assignedSalesEmail || '').trim(),
      activeSalesList: Array.isArray(opts.activeSalesList) ? opts.activeSalesList : [],
      extraBody,
      onSubmit: async (modalPayload) => {
        clearDraftHold();
        if (typeof opts.onBookTour === 'function') return opts.onBookTour({ ...fallbackPayload, ...(modalPayload || {}) }, lt);
        if (typeof opts.onAskSales === 'function') return opts.onAskSales({ ...fallbackPayload, ...(modalPayload || {}) });
        return modalPayload;
      },
      onFallback: (fbDraft) => {
        clearDraftHold();
        if (typeof opts.onBookTour === 'function') return opts.onBookTour({ ...fallbackPayload, draft: fbDraft }, lt);
        if (typeof opts.onAskSales === 'function') return opts.onAskSales({ ...fallbackPayload, draft: fbDraft });
        return fbDraft;
      }
    });
  };

  renderVariantControls();
  renderCounters();
  refreshSummary();

  wrap.append(variantHost, countersHost);

  // Display written child policy verbatim for non-canonical tours only (NEVER infers % math!).
  // Canonical LANDTOUR_DN_CHUAN_MOI (gid=878309545) already lists conditions in the price table & GHI CHÚ & LƯU Ý block.
  const isCanonicalNewSource = Boolean(
    lt?.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI'
    || String(lt?.sourceGid || '') === '878309545'
  );
  const writtenChildPolicy = isCanonicalNewSource
    ? ''
    : String(lt?.childPolicy || '').normalize('NFC').trim();
  if (writtenChildPolicy) {
    const polBox = el('p', `Chính sách trẻ em: ${writtenChildPolicy}`, 'tt-lt-book-policy-note');
    polBox.setAttribute('data-tt-lt-policy-note', '1');
    polBox.style.cssText = 'margin:0;font-size:11.5px;color:#54655E;line-height:1.4;';
    wrap.append(polBox);
  }

  // Keep hidden legacy proxies attached in DOM when using multi-counter layout
  if (!schema.isSinglePrice) {
    wrap.append(paxIn);
  }
  wrap.append(groupSel, summaryHost);
  return wrap;
}

export function mountLandtourDocViewer(container, lt, opts = {}) {
  if (!container) return { destroy() {} };

  const hasRealCanvas = (() => {
    try {
      const c = globalThis.document?.createElement?.('canvas');
      return Boolean(c && typeof c.getContext === 'function' && c.getContext('2d'));
    } catch (_) {
      return false;
    }
  })();

  const effectiveOverrides = opts.designOverrides !== undefined
    ? opts.designOverrides
    : (opts.itineraryImages || opts.design?.landtourItineraryImages || getRuntimeLandtourItineraryOverrides());
  const itineraryImg = resolveLandtourItineraryImage(lt, effectiveOverrides);
  const shouldRenderImage = Boolean(
    itineraryImg &&
    opts.preferPdf !== true &&
    !opts.forceLoadInTest &&
    (hasRealCanvas || opts.useItineraryImage === true || opts.designOverrides !== undefined)
  );

  if (shouldRenderImage) {
    const normalizedTour = normalizeLandtourScheduleDisplay(lt);
    const isCanonicalImgTour = Boolean(
      normalizedTour?.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI'
      || String(normalizedTour?.sourceGid || '') === '878309545'
    );
    if (itineraryImg.tourKey === 'dn-ngu-hanh-son-hoi-an' && !isCanonicalImgTour) {
      normalizeParentCardNhsScheduleDom(container);
    }

    const root = el('section', undefined, 'tt-lt-doc-viewer tt-lt-img-viewer');
    root.setAttribute('data-tt-itinerary-mode', 'image');
    root.setAttribute('data-tt-lt-itinerary-open', '1');
    root.setAttribute('data-tt-tour-key', itineraryImg.tourKey);
    root.setAttribute('aria-label', `Lịch trình tour ${normalizedTour?.title || normalizedTour?.name || ''}`);

    const canNativeShareImg = () => {
      try {
        const nav = globalThis.navigator;
        if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
        const probe = new File([new Uint8Array([82, 73, 70, 70])], 'probe.webp', { type: 'image/webp' });
        return Boolean(nav.canShare({ files: [probe] }));
      } catch (_) {
        return false;
      }
    };

    let activeLightbox = null;
    let onLightboxKeyDown = null;
    const closeLightbox = () => {
      if (onLightboxKeyDown) {
        globalThis.document?.removeEventListener?.('keydown', onLightboxKeyDown);
        onLightboxKeyDown = null;
      }
      if (activeLightbox) {
        activeLightbox.remove();
        activeLightbox = null;
      }
    };

    const openLightbox = () => {
      closeLightbox();
      let lbScale = 1;
      const overlay = el('div', undefined, 'tt-lt-img-lightbox');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', `Phóng lớn lịch trình ${normalizedTour?.title || normalizedTour?.name || ''}`);
      overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(10,18,16,0.9);display:flex;flex-direction:column;align-items:center;padding:14px;overflow:auto;';

      const bar = el('div', undefined, 'tt-lt-img-lightbox-bar');
      bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;margin-bottom:12px;position:sticky;top:0;z-index:2;';
      const zoomLbl = el('span', '100%', 'tt-lt-doc-zoom-lbl');
      zoomLbl.style.color = '#F8F7F3';

      const lbImg = el('img', undefined, 'tt-lt-img-lightbox-pic');
      lbImg.src = itineraryImg.url;
      lbImg.alt = `Chương trình tour ${normalizedTour?.title || normalizedTour?.name || ''}`;
      lbImg.style.cssText = 'max-width:min(96vw, 1080px);width:100%;height:auto;display:block;border-radius:8px;transform-origin:top center;transition:transform 0.15s ease;';

      const applyLbScale = (next) => {
        lbScale = Math.max(0.75, Math.min(2.5, Math.round(next * 100) / 100));
        zoomLbl.textContent = `${Math.round(lbScale * 100)}%`;
        lbImg.style.transform = lbScale === 1 ? '' : `scale(${lbScale})`;
      };

      const mkLbBtn = (label, onClick) => {
        const b = el('button', label, 'tt-lt-doc-btn');
        b.type = 'button';
        b.onclick = (e) => { e.stopPropagation(); onClick(); };
        return b;
      };

      bar.append(
        mkLbBtn('Thu nhỏ', () => applyLbScale(lbScale - 0.25)),
        zoomLbl,
        mkLbBtn('Phóng to', () => applyLbScale(lbScale + 0.25)),
        mkLbBtn('Vừa màn hình', () => applyLbScale(1)),
        mkLbBtn('Đóng', closeLightbox)
      );

      overlay.onclick = (ev) => {
        if (ev.target === overlay) closeLightbox();
      };
      onLightboxKeyDown = (ev) => {
        if (ev.key === 'Escape') closeLightbox();
      };
      globalThis.document?.addEventListener?.('keydown', onLightboxKeyDown);

      overlay.append(bar, lbImg);
      globalThis.document?.body?.append?.(overlay);
      activeLightbox = overlay;
      return overlay;
    };

    const shareItinerary = async () => {
      return await shareLandtourItineraryImage({
        url: itineraryImg.url,
        title: normalizedTour?.title || normalizedTour?.name || itineraryImg.label,
        fetchImpl: opts.fetchImpl,
        navigatorObj: opts.navigatorObj,
        documentObj: globalThis.document,
        urlApi: globalThis.URL
      });
    };

    const toolbar = el('div', undefined, 'tt-lt-doc-toolbar');
    const leftGrp = el('div', undefined, 'tt-lt-doc-tb-group');
    leftGrp.append(el('span', 'Lịch trình tour', 'tt-lt-doc-title'));
    if (itineraryImg.tourKey === 'dn-ngu-hanh-son-hoi-an') {
      const subTime = isCanonicalImgTour ? (normalizedTour?.departure || '') : NEW_NHS_SCHEDULE;
      if (subTime) leftGrp.append(el('span', subTime, 'tt-lt-doc-sub-note'));
    }

    const rightGrp = el('div', undefined, 'tt-lt-doc-tb-group');
    const zoomBtn = el('button', 'Phóng lớn', 'tt-lt-doc-btn');
    zoomBtn.type = 'button';
    zoomBtn.setAttribute('data-tt-zoom-itinerary', '1');
    zoomBtn.onclick = openLightbox;

    const shareBtnLabel = canNativeShareImg() ? 'Gửi lịch trình (Zalo)' : 'Tải ảnh lịch trình';
    const shareBtn = el('button', shareBtnLabel, 'tt-lt-doc-btn tt-lt-doc-btn-primary');
    shareBtn.type = 'button';
    shareBtn.setAttribute('data-tt-share-itinerary', '1');
    shareBtn.onclick = async () => {
      const prev = shareBtn.textContent;
      shareBtn.disabled = true;
      shareBtn.textContent = 'Đang chuẩn bị ảnh...';
      try {
        await shareItinerary();
      } catch (err) {
        if (String(err?.name || '') !== 'AbortError') {
          globalThis.open?.(itineraryImg.url, '_blank', 'noopener');
        }
      } finally {
        shareBtn.disabled = false;
        shareBtn.textContent = prev;
      }
    };

    rightGrp.append(zoomBtn, shareBtn);
    toolbar.append(leftGrp, rightGrp);

    const stage = el('div', undefined, 'tt-lt-img-stage');
    stage.style.cssText = 'width:100%;max-width:720px;margin:0 auto;overflow-x:hidden;background:#ffffff;border-radius:10px;';

    const img = el('img', undefined, 'tt-lt-itinerary-img');
    img.src = itineraryImg.url;
    img.alt = `Chương trình tour ${normalizedTour?.title || normalizedTour?.name || itineraryImg.label}`;
    img.loading = 'eager';
    img.decoding = 'async';
    img.setAttribute('data-tt-tour-key', itineraryImg.tourKey);
    img.style.cssText = 'width:100%;height:auto;display:block;cursor:zoom-in;border-radius:8px;';
    img.onclick = openLightbox;

    const resolvedDocFallback = resolveTourDocSource(lt);
    img.onerror = () => {
      if (resolvedDocFallback?.docSource?.fallbackPreviewUrl) {
        renderFallbackPreview(root, {
          previewUrl: resolvedDocFallback.docSource.fallbackPreviewUrl,
          downloadUrl: resolvedDocFallback.docSource.directDownloadUrl || resolvedDocFallback.docSource.fallbackPreviewUrl,
          title: normalizedTour?.title || normalizedTour?.name
        });
      } else {
        const notice = el('div', 'Lịch trình đang cập nhật', 'tt-lt-doc-empty');
        notice.setAttribute('data-tt-itinerary-pending', '1');
        stage.replaceChildren(notice);
      }
    };

    stage.append(img);
    root.append(toolbar, buildLandtourBookingBar(normalizedTour, opts), stage);
    container.append(root);

    return {
      status: 'IMAGE_READY',
      mode: 'image',
      itineraryImage: itineraryImg,
      normalizedTour,
      root,
      openLightbox,
      closeLightbox,
      shareItinerary,
      destroy() {
        closeLightbox();
        root.remove();
      }
    };
  }

  const resolved = resolveTourDocSource(lt);

  if (resolved.status === 'NO_LINK' || !resolved.docSource) {
    const docGuard = inspectLandtourDocFallbackGuard(lt);
    if (docGuard.shouldShowPendingNotice) {
      const rootPending = el('section', undefined, 'tt-lt-doc-viewer tt-lt-img-pending');
      rootPending.setAttribute('data-tt-itinerary-mode', 'pending_image');
      rootPending.setAttribute('data-tt-itinerary-pending', '1');
      const notice = el('div', 'Lịch trình đang cập nhật', 'tt-lt-doc-empty');
      rootPending.append(buildLandtourBookingBar(lt, opts), notice);
      container.append(rootPending);
      return { status: 'PENDING_IMAGE', mode: 'pending_image', root: rootPending, destroy() { rootPending.remove(); } };
    }
    const box = el('div', 'Chưa gắn tài liệu Google Doc cho chương trình tour này.', 'tt-lt-doc-empty');
    container.append(box);
    return { status: 'NO_LINK', destroy() { box.remove(); } };
  }

  if (resolved.status === 'ERR_403_NO_ACCESS' || resolved.status === 'ERR_404_NOT_FOUND' || resolved.status === 'QUARANTINE_INTERNAL_KEYWORD') {
    const box = el('div', 'Chương trình tour đang được cập nhật bản PDF - vui lòng liên hệ điều hành hoặc thử lại sau.', 'tt-lt-doc-empty');
    container.append(box);
    return { status: resolved.status, destroy() { box.remove(); } };
  }

  const root = el('section', undefined, 'tt-lt-doc-viewer');
  root.setAttribute('aria-label', `Chương trình tour ${lt?.title || lt?.name || ''}`);
  root.append(el('div', 'Đang tải chương trình tour...', 'tt-lt-doc-status'));
  container.append(root);

  const mySessionId = ++activeViewerSessionSeq;
  const sessionAbort = typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null;
  let destroyed = false;
  let settledState = false;
  let watchdogTimer = null;
  let io = null;
  let pdfDoc = null;
  let rawBytes = null;

  const isStale = () => destroyed || settledState || mySessionId !== activeViewerSessionSeq;
  const clearWatchdog = () => { if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; } };

  const triggerFallback = () => {
    if (destroyed || mySessionId !== activeViewerSessionSeq) return;
    settledState = true;
    clearWatchdog();
    try { sessionAbort?.abort(); } catch (_) {}
    try { pdfDoc?.destroy?.(); } catch (_) {}
    pdfDoc = null;
    renderFallbackPreview(root, {
      previewUrl: resolved.docSource.fallbackPreviewUrl,
      downloadUrl: resolved.docSource.directDownloadUrl || resolved.docSource.fallbackPreviewUrl,
      title: lt?.title || lt?.name
    });
  };

  const destroy = () => {
    destroyed = true;
    clearWatchdog();
    try { sessionAbort?.abort(); } catch (_) {}
    try { io?.disconnect(); } catch (_) { /* noop */ }
    try { pdfDoc?.destroy?.(); } catch (_) { /* noop */ }
    root.remove();
  };

  // Safe non-network guard for happy-dom / SSR environments without Canvas2D or autoLoad disabled
  if (opts.autoLoad === false || (!hasRealCanvas && !opts.forceLoadInTest)) {
    const idleBox = el('div', undefined, 'tt-lt-doc-toolbar');
    idleBox.append(el('span', lt?.title || lt?.name || 'Chương trình tour', 'tt-lt-doc-title'));
    const openLink = el('a', 'Mở tài liệu gốc', 'tt-lt-doc-btn tt-lt-doc-btn-primary');
    openLink.href = resolved.docSource.directDownloadUrl || resolved.docSource.fallbackPreviewUrl || '#';
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.style.textDecoration = 'none';
    idleBox.append(openLink);
    root.replaceChildren(idleBox, buildLandtourBookingBar(lt, opts));
    return { status: 'READY_IDLE', root, destroy };
  }

  // Global 7,000 ms Watchdog Timer: guarantees viewer NEVER hangs on "Đang tải chương trình tour..."
  const watchdogMs = Number(opts.watchdogMs || WATCHDOG_TIMEOUT_MS);
  watchdogTimer = setTimeout(() => {
    if (!isStale()) triggerFallback();
  }, watchdogMs);

  // Start async FSM load pipeline
  const loadPromise = (async () => {
    const res = await fetchPdfBytesWithFallback(resolved.docSource, { ...opts, signal: sessionAbort?.signal });
    if (isStale()) return;

    if (!res.ok || res.fallback) {
      triggerFallback();
      return;
    }

    rawBytes = res.bytes;
    let pdfjsLib;
    try {
      pdfjsLib = await loadPdfJs();
    } catch (_) {
      triggerFallback();
      return;
    }
    if (isStale()) return;

    try {
      // Slice buffer because PDF.js transfers ownership to its Web Worker
      pdfDoc = await pdfjsLib.getDocument({ data: rawBytes.slice(0), verbosity: 0 }).promise;
    } catch (_) {
      // Brave Shields Aggressive / Worker blocked -> retry once with disableWorker: true!
      try {
        pdfDoc = await pdfjsLib.getDocument({ data: rawBytes.slice(0), disableWorker: true, verbosity: 0 }).promise;
      } catch (__) {
        triggerFallback();
        return;
      }
    }
    if (isStale()) return;

    const totalPages = pdfDoc.numPages || 1;
    const hint = resolved.sectionHint;
    const cacheKey = res.cacheKey;
    const sectionKey = hint ? String(hint.index || hint.title) : 'all';
    let bounds = res.sectionMap?.[sectionKey] || null;
    if (!bounds) {
      bounds = await indexPdfSectionBounds(pdfDoc, hint);
      if (res.cacheKey) {
        const nextMap = { ...(res.sectionMap || {}), [sectionKey]: bounds };
        writePdfCache(cacheKey, rawBytes, nextMap).catch(() => {});
      }
    }
    if (destroyed) return;

    const hasScopedRange = Boolean(hint && hint.isMultiTourDoc && (bounds.startPage > 1 || bounds.endPage < totalPages));
    let scopedOnly = hasScopedRange;
    let zoomFactor = 1.0;
    let rotation = 0;
    let currentDisplayIdx = 1;
    const activeCanvases = new Map(); // pageNum -> { slot, canvas, rendering }

    const getVisiblePages = () => {
      const from = scopedOnly ? bounds.startPage : 1;
      const to = scopedOnly ? bounds.endPage : totalPages;
      const arr = [];
      for (let p = from; p <= to; p++) arr.push(p);
      return arr;
    };

    const toolbar = el('div', undefined, 'tt-lt-doc-toolbar');
    const stage = el('div', undefined, 'tt-lt-doc-stage');
    const pageLbl = el('span', 'Trang 1 / 1', 'tt-lt-doc-page-lbl');
    const subNote = el('span', '', 'tt-lt-doc-sub-note');
    const zoomLbl = el('span', '100%', 'tt-lt-doc-zoom-lbl');

    const canNativeShareFile = () => {
      try {
        const nav = globalThis.navigator;
        if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
        const probe = new File([new Uint8Array([37, 80, 68, 70])], 'probe.pdf', { type: 'application/pdf' });
        return Boolean(nav.canShare({ files: [probe] }));
      } catch (_) {
        return false;
      }
    };

    const buildScopedPdfBytes = async () => {
      const pagesToKeep = getVisiblePages();
      const needsSlice = pagesToKeep.length < totalPages || (!resolved.docSource.pageBreakApplied && (bounds.sharedStart || bounds.sharedEnd));
      if (!needsSlice) return rawBytes;

      const pdfLib = await loadPdfLib();
      const srcDoc = await pdfLib.PDFDocument.load(rawBytes);
      const outDoc = await pdfLib.PDFDocument.create();
      const zeroIndices = pagesToKeep.map((p) => p - 1);
      const copied = await outDoc.copyPages(srcDoc, zeroIndices);
      copied.forEach((pg, i) => {
        if (scopedOnly && !resolved.docSource.pageBreakApplied) {
          if (i === 0 && bounds.startCropBox) {
            const b = bounds.startCropBox;
            pg.setCropBox(b.x, b.y, b.width, b.height);
          }
          if (i === copied.length - 1 && i > 0 && bounds.endCropBox) {
            const b = bounds.endCropBox;
            pg.setCropBox(b.x, b.y, b.width, b.height);
          }
        }
        outDoc.addPage(pg);
      });
      return await outDoc.save();
    };

    const shareBtnLabel = canNativeShareFile() ? 'Gửi lịch trình (Zalo)' : 'Tải PDF tour này';
    const shareBtn = el('button', shareBtnLabel, 'tt-lt-doc-btn tt-lt-doc-btn-primary');
    shareBtn.type = 'button';
    shareBtn.onclick = async () => {
      const prev = shareBtn.textContent;
      shareBtn.disabled = true;
      shareBtn.textContent = 'Đang tạo PDF...';
      try {
        const outBytes = await buildScopedPdfBytes();
        const fileName = slugifyTourFilename(lt?.title || lt?.name);
        const blob = new Blob([outBytes], { type: 'application/pdf' });
        const nav = globalThis.navigator;
        if (typeof File === 'function' && nav?.share && nav?.canShare) {
          const file = new File([blob], fileName, { type: 'application/pdf' });
          if (nav.canShare({ files: [file] })) {
            await nav.share({ files: [file], title: lt?.title || lt?.name || 'Lịch trình tour' });
            return;
          }
        }
        const blobUrl = URL.createObjectURL(blob);
        const a = el('a');
        a.href = blobUrl;
        a.download = fileName;
        globalThis.document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      } catch (err) {
        if (String(err?.name || '') !== 'AbortError') {
          globalThis.open?.(resolved.docSource.directDownloadUrl || resolved.docSource.fallbackPreviewUrl, '_blank', 'noopener');
        }
      } finally {
        shareBtn.disabled = false;
        shareBtn.textContent = prev;
      }
    };

    const printBtn = el('button', 'In', 'tt-lt-doc-btn');
    printBtn.type = 'button';
    printBtn.onclick = async () => {
      try {
        const outBytes = await buildScopedPdfBytes();
        const blobUrl = URL.createObjectURL(new Blob([outBytes], { type: 'application/pdf' }));
        const w = globalThis.open?.(blobUrl, '_blank', 'noopener');
        if (!w) globalThis.open?.(resolved.docSource.directDownloadUrl, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
      } catch (_) {
        globalThis.open?.(resolved.docSource.directDownloadUrl, '_blank', 'noopener');
      }
    };

    const scopeBtn = hasScopedRange ? el('button', `Xem trọn bộ (${totalPages} trang)`, 'tt-lt-doc-btn') : null;
    if (scopeBtn) {
      scopeBtn.type = 'button';
      scopeBtn.onclick = () => {
        scopedOnly = !scopedOnly;
        scopeBtn.textContent = scopedOnly ? `Xem trọn bộ (${totalPages} trang)` : 'Chỉ xem tour này';
        renderPageSlots();
      };
    }

    const mkBtn = (label, onClick) => {
      const b = el('button', label, 'tt-lt-doc-btn');
      b.type = 'button';
      b.onclick = onClick;
      return b;
    };

    const leftGrp = el('div', undefined, 'tt-lt-doc-tb-group');
    leftGrp.append(pageLbl);
    if (hasScopedRange) leftGrp.append(subNote);

    const midGrp = el('div', undefined, 'tt-lt-doc-tb-group');
    midGrp.append(
      mkBtn('-', () => setZoom(zoomFactor - 0.15)),
      zoomLbl,
      mkBtn('+', () => setZoom(zoomFactor + 0.15)),
      mkBtn('Vừa ngang', () => setZoom(1.0)),
      mkBtn('Xoay', () => { rotation = (rotation + 90) % 360; renderPageSlots(); })
    );

    const rightGrp = el('div', undefined, 'tt-lt-doc-tb-group');
    if (scopeBtn) rightGrp.append(scopeBtn);
    rightGrp.append(printBtn, shareBtn);

    toolbar.append(leftGrp, midGrp, rightGrp);
    root.replaceChildren(toolbar, buildLandtourBookingBar(lt, opts), stage);

    const evictFarCanvases = (centerPageNum) => {
      for (const [pNum, rec] of activeCanvases.entries()) {
        if (Math.abs(pNum - centerPageNum) > 1) {
          if (rec.canvas) {
            rec.canvas.width = 0;
            rec.canvas.height = 0;
            rec.canvas.remove();
            rec.canvas = null;
          }
          if (rec.textLayer) {
            rec.textLayer.replaceChildren();
          }
          activeCanvases.delete(pNum);
        }
      }
    };

    const renderSinglePage = async (pageNum, slot, baseFitScale) => {
      if (destroyed) return;
      const existing = activeCanvases.get(pageNum);
      if (existing && existing.renderedScale === zoomFactor && existing.renderedRot === rotation) return;

      const page = await pdfDoc.getPage(pageNum);
      if (destroyed) return;
      const cssScale = baseFitScale * zoomFactor;
      const dpr = Math.min(Number(globalThis.devicePixelRatio || 1), 2);
      const vpCss = page.getViewport({ scale: cssScale, rotation });
      const vpHi = page.getViewport({ scale: cssScale * dpr, rotation });

      slot.style.width = `${Math.round(vpCss.width)}px`;
      slot.style.height = `${Math.round(vpCss.height)}px`;

      const canvas = el('canvas');
      canvas.width = Math.round(vpHi.width);
      canvas.height = Math.round(vpHi.height);
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport: vpHi }).promise;
      if (destroyed) return;

      const textLayer = el('div', undefined, 'tt-lt-doc-textlayer');
      try {
        const tc = await page.getTextContent();
        for (const it of tc.items || []) {
          if (!it.str) continue;
          const sp = el('span', it.str);
          const tx = it.transform || [1, 0, 0, 1, 0, 0];
          const fontH = Math.max(8, Math.hypot(tx[2], tx[3]) * cssScale);
          sp.style.fontSize = `${fontH}px`;
          sp.style.left = `${tx[4] * cssScale}px`;
          sp.style.top = `${vpCss.height - tx[5] * cssScale - fontH}px`;
          textLayer.append(sp);
        }
      } catch (_) {
        // Lightweight text layer is optional enhancement
      }

      slot.replaceChildren(canvas, textLayer);

      // Layer 2 visual heading guide when page is shared mid-page
      if (scopedOnly && !resolved.docSource.pageBreakApplied && pageNum === bounds.startPage && bounds.sharedStart && bounds.scrollOffsetPx > 0) {
        const marker = el('div', undefined, 'tt-lt-doc-heading-marker');
        marker.style.top = `${Math.round(bounds.scrollOffsetPx * cssScale)}px`;
        slot.append(marker);
      }

      activeCanvases.set(pageNum, { slot, canvas, textLayer, renderedScale: zoomFactor, renderedRot: rotation });
      evictFarCanvases(pageNum);
    };

    const renderPageSlots = async () => {
      if (destroyed) return;
      try { io?.disconnect(); } catch (_) { /* noop */ }
      for (const rec of activeCanvases.values()) {
        if (rec.canvas) { rec.canvas.width = 0; rec.canvas.height = 0; }
      }
      activeCanvases.clear();
      stage.replaceChildren();

      const pages = getVisiblePages();
      const firstPage = await pdfDoc.getPage(pages[0]);
      if (destroyed) return;
      const vp1 = firstPage.getViewport({ scale: 1.0, rotation });
      const stageInnerW = Math.max(280, (stage.clientWidth || 720) - 24);
      const baseFitScale = Math.min(1.8, stageInnerW / vp1.width);
      const cssScale = baseFitScale * zoomFactor;
      const slotW = Math.round(vp1.width * cssScale);
      const slotH = Math.round(vp1.height * cssScale);

      currentDisplayIdx = 1;
      pageLbl.textContent = `Trang 1 / ${pages.length}`;
      subNote.textContent = scopedOnly && hasScopedRange ? `(Trang ${bounds.startPage}-${bounds.endPage} / ${totalPages})` : '';
      zoomLbl.textContent = `${Math.round(zoomFactor * 100)}%`;

      const slots = [];
      for (let i = 0; i < pages.length; i++) {
        const pNum = pages[i];
        const slot = el('div', undefined, 'tt-lt-doc-page-slot');
        slot.style.width = `${slotW}px`;
        slot.style.height = `${slotH}px`;
        slot.setAttribute('data-page-num', String(pNum));
        slot.setAttribute('data-display-idx', String(i + 1));
        stage.append(slot);
        slots.push({ pNum, slot, displayIdx: i + 1 });
      }

      if (typeof globalThis.IntersectionObserver === 'function') {
        io = new globalThis.IntersectionObserver((entries) => {
          for (const ent of entries) {
            if (!ent.isIntersecting) continue;
            const pNum = Number(ent.target.getAttribute('data-page-num'));
            const dIdx = Number(ent.target.getAttribute('data-display-idx'));
            if (dIdx) {
              currentDisplayIdx = dIdx;
              pageLbl.textContent = `Trang ${currentDisplayIdx} / ${pages.length}`;
            }
            renderSinglePage(pNum, ent.target, baseFitScale).catch(() => {});
          }
        }, { root: stage, rootMargin: '400px 0px', threshold: 0.05 });
        for (const s of slots) io.observe(s.slot);
      }

      // Immediately render first 2 pages for instant visual appearance
      for (const s of slots.slice(0, 2)) {
        await renderSinglePage(s.pNum, s.slot, baseFitScale);
      }

      // Layer 2 Safety Net: scroll straight to heading Y on shared start page!
      if (scopedOnly && !resolved.docSource.pageBreakApplied && bounds.sharedStart && bounds.scrollOffsetPx > 0) {
        stage.scrollTop = Math.max(0, Math.round(bounds.scrollOffsetPx * cssScale));
      } else {
        stage.scrollTop = 0;
      }
    };

    const setZoom = (next) => {
      const clamped = Math.max(0.6, Math.min(2.2, Math.round(next * 100) / 100));
      if (clamped === zoomFactor) return;
      zoomFactor = clamped;
      renderPageSlots();
    };

    // Smooth pinch-to-zoom on mobile (CSS scale during gesture, crisp canvas re-render 150ms after lift)
    let pinchDist = 0;
    let pinchBaseZoom = 1;
    let pinchTimer = null;
    stage.addEventListener('touchstart', (ev) => {
      if (ev.touches.length === 2) {
        pinchDist = Math.hypot(
          ev.touches[0].clientX - ev.touches[1].clientX,
          ev.touches[0].clientY - ev.touches[1].clientY
        );
        pinchBaseZoom = zoomFactor;
      }
    }, { passive: true });
    stage.addEventListener('touchmove', (ev) => {
      if (ev.touches.length === 2 && pinchDist > 10) {
        ev.preventDefault();
        const cur = Math.hypot(
          ev.touches[0].clientX - ev.touches[1].clientX,
          ev.touches[0].clientY - ev.touches[1].clientY
        );
        const ratio = Math.max(0.6, Math.min(2.2, (pinchBaseZoom * cur) / pinchDist)) / zoomFactor;
        for (const slot of stage.querySelectorAll('.tt-lt-doc-page-slot')) {
          slot.style.transform = `scale(${ratio.toFixed(3)})`;
        }
      }
    }, { passive: false });
    stage.addEventListener('touchend', () => {
      if (pinchDist > 10) {
        const firstSlot = stage.querySelector('.tt-lt-doc-page-slot');
        const m = firstSlot?.style.transform?.match(/scale\(([^)]+)\)/);
        const ratio = m ? Number(m[1]) : 1;
        pinchDist = 0;
        if (pinchTimer) clearTimeout(pinchTimer);
        pinchTimer = setTimeout(() => {
          for (const slot of stage.querySelectorAll('.tt-lt-doc-page-slot')) slot.style.transform = '';
          if (Math.abs(ratio - 1) > 0.04) setZoom(zoomFactor * ratio);
        }, 150);
      }
    }, { passive: true });

    await renderPageSlots();
    if (!isStale()) {
      settledState = true;
      clearWatchdog();
    }
  })().catch(() => {
    triggerFallback();
  });

  return { status: 'LOADING', root, destroy, loadPromise, abortController: sessionAbort };
}
