/* Times Travel CTV — Landtour 1:1 Embedded Google Doc Viewer (PA5+ Zero-PAT, v5.1.0)
 * - Simple CORS GET (credentials: 'omit', no Range header) -> ArrayBuffer -> IndexedDB + RAM LRU
 * - PDF.js Canvas Virtualization (max 3 active canvases, DPR <= 2, selectable TextLayer)
 * - Multi-tour Master Doc 2-layer handling: Mirror Copy Auto-PageBreak (Layer 1) + scrollToHeadingY & pdf-lib setCropBox (Layer 2)
 * - 1-tap Zalo Share (Web Share API Level 2) with lazy pdf-lib page slicing
 * - Zero-Blank-Screen fallback to /preview iframe + direct PDF open button
 * - Strictly 0 emoji in all UI controls & notices
 */

import { loadPdfJs, loadPdfLib } from '../utils/lazyVendor.js';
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

  const directCover = String(tourRow.coverUrl || '').trim();
  if (directCover) {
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
      if (!rawUrl || /^data:/i.test(rawUrl)) continue;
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
  if (legacyThumb) {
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

  const explicitScheduleUrl = String(tourRow.scheduleImageUrl || '').trim();
  if (explicitScheduleUrl && !/^data:/i.test(explicitScheduleUrl)) {
    return {
      tourKey: pilotKey || explicitKey || idKey,
      url: explicitScheduleUrl,
      rawUrl: explicitScheduleUrl,
      rev: String(tourRow.scheduleImageRev || ''),
      source: 'tour_schedule_url',
      label: PILOT_LANDTOUR_ITINERARY_IMAGES[pilotKey]?.label || String(tourRow.title || tourRow.name || 'Chương trình tour')
    };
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
 * Pure schedule normalizer: ONLY for Đà Nẵng – Ngũ Hành Sơn – Hội An (Chùa Linh Ứng),
 * converts 16:00–21:00 (and variants 16:00 - 21:00, 16h00 - 21h00) to 13:30–21:00.
 * Never alters other tours and preserves 100% of price numbers intact.
 */
export function normalizeLandtourScheduleDisplay(tourRow) {
  if (!tourRow || typeof tourRow !== 'object') return tourRow;
  const copy = structuredClone(tourRow);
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

/**
 * Resolves normalized docSource & sectionHint for a Landtour record.
 * Fully compatible with GAS v6.1 schema AND provides Phase A transitional adapter for the 5 linked Đà Nẵng tours.
 */
export function resolveTourDocSource(lt) {
  if (!lt) return { status: 'NO_LINK', docSource: null, sectionHint: null };

  if (lt.docSyncStatus && lt.docSyncStatus !== 'OK' && !lt.docSource) {
    return { status: lt.docSyncStatus, docSource: null, sectionHint: lt.sectionHint || null };
  }

  if (lt.docSource && (lt.docSource.mirrorDocId || lt.docSource.originDocId || lt.docSource.pdfDriveId)) {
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
function buildLandtourBookingBar(lt, opts = {}) {
  const wrap = el('div', undefined, 'tt-lt-doc-book-bar');
  wrap.setAttribute('data-tt-lt-booking-bar', '1');
  wrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;padding:10px 12px;margin:8px 0;background:#F8F5F0;border:1px solid #E5DDD2;border-radius:10px;';

  const mkField = (labelText, inputEl) => {
    const lbl = el('label', undefined, 'tt-lt-doc-book-field');
    lbl.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px;font-weight:600;color:#2E3A36;min-width:110px;flex:1 1 120px;';
    lbl.append(el('span', labelText), inputEl);
    return lbl;
  };

  const dateIn = el('input');
  dateIn.type = 'date';
  dateIn.setAttribute('aria-label', 'Ngày đi tour');
  dateIn.setAttribute('data-tt-lt-book-date', '1');
  dateIn.value = String(opts.defaultDate || '').trim();

  const pickupIn = el('input');
  pickupIn.type = 'text';
  pickupIn.placeholder = 'VD: KS Đà Nẵng / Hội An';
  pickupIn.setAttribute('aria-label', 'Điểm đón khách');
  pickupIn.setAttribute('data-tt-lt-book-pickup', '1');
  pickupIn.value = String(opts.defaultPickup || '').trim();

  const paxIn = el('input');
  paxIn.type = 'number';
  paxIn.min = '1';
  paxIn.max = '99';
  paxIn.value = String(Math.max(1, Number(opts.defaultPax || 2)));
  paxIn.setAttribute('aria-label', 'Số khách đi tour');
  paxIn.setAttribute('data-tt-lt-book-pax', '1');

  const rawGroups = Array.isArray(lt?.priceGroups) && lt.priceGroups.length
    ? lt.priceGroups.map((g) => ({
      label: normalizeBookingTextNfc(g.label || 'Tiêu chuẩn'),
      unitPrice: Number(g.minAgencyPrice || g.minRetailPrice || 0)
    }))
    : (Array.isArray(lt?.prices) && lt.prices.length
      ? lt.prices.map((p) => ({
        label: normalizeBookingTextNfc(p.label || 'Tiêu chuẩn'),
        unitPrice: Number(p.agencyPrice || p.retailPrice || 0)
      }))
      : [{ label: 'Tiêu chuẩn (Sales báo giá)', unitPrice: 0 }]);

  const groupSel = el('select');
  groupSel.setAttribute('aria-label', 'Nhóm giá tour');
  groupSel.setAttribute('data-tt-lt-book-price-group', '1');
  rawGroups.forEach((g, idx) => {
    const o = el('option', g.unitPrice > 0 ? `${g.label} (${Math.round(g.unitPrice).toLocaleString('vi-VN')}đ)` : g.label);
    o.value = String(idx);
    groupSel.append(o);
  });

  const bookBtn = el('button', 'Đặt tour & gửi Sales', 'tt-lt-doc-btn tt-lt-doc-btn-primary');
  bookBtn.type = 'button';
  bookBtn.setAttribute('data-tt-lt-book-cta', '1');
  bookBtn.setAttribute('data-tt-booking-entry', 'landtour');
  bookBtn.onclick = () => {
    const selectedDate = String(dateIn.value || '').trim();
    const pickup = normalizeBookingTextNfc(pickupIn.value || '').trim();
    const pax = Math.max(1, Math.floor(Number(paxIn.value || 1)));
    const selGrp = rawGroups[Number(groupSel.value) || 0] || rawGroups[0];
    const unitPrice = Number(selGrp?.unitPrice || 0);
    const markup = Number(opts.markup || 0);
    const effectiveUnit = unitPrice > 0 ? unitPrice + markup : 0;
    const totalVnd = effectiveUnit > 0 ? effectiveUnit * pax : null;
    const productTitle = normalizeBookingTextNfc(`[Tour] ${lt?.title || lt?.name || 'Landtour'}`).trim();
    const extraLines = [
      lt?.destination ? `Điểm đến: ${normalizeBookingTextNfc(lt.destination)}` : '',
      lt?.departure ? `Khởi hành: ${normalizeBookingTextNfc(lt.departure)}` : '',
      selectedDate ? `Ngày đi: ${selectedDate}` : '',
      pickup ? `Điểm đón: ${pickup}` : '',
      `Số khách: ${pax} khách`,
      selGrp?.label ? `Nhóm giá: ${selGrp.label}` : ''
    ].filter(Boolean);
    const extraBody = extraLines.join('\n');
    const modalOpener = typeof opts.openBookingModal === 'function'
      ? opts.openBookingModal
      : openSharedBookingRequestModal;
    const fallbackPayload = {
      entryPoint: 'landtour',
      id: lt?.id || '',
      hotelName: productTitle,
      province: lt?.destination || '',
      departureDate: selectedDate,
      pickup,
      pax,
      priceGroupLabel: selGrp?.label || '',
      totalVnd,
      extraBody
    };
    return modalOpener({
      entryPoint: 'landtour',
      quoteCode: String(opts.quoteCode || '').trim(),
      productTitle,
      stayDates: selectedDate || normalizeBookingTextNfc(lt?.departure || ''),
      useDate: selectedDate,
      paxSummary: `${pax} khách${selGrp?.label ? ` · ${selGrp.label}` : ''}`,
      totalVnd,
      assignedSalesEmail: String(opts.assignedSalesEmail || '').trim(),
      activeSalesList: Array.isArray(opts.activeSalesList) ? opts.activeSalesList : [],
      extraBody,
      onSubmit: async (modalPayload) => {
        if (typeof opts.onBookTour === 'function') return opts.onBookTour({ ...fallbackPayload, ...(modalPayload || {}) }, lt);
        if (typeof opts.onAskSales === 'function') return opts.onAskSales({ ...fallbackPayload, ...(modalPayload || {}) });
        return modalPayload;
      },
      onFallback: (draft) => {
        if (typeof opts.onBookTour === 'function') return opts.onBookTour({ ...fallbackPayload, draft }, lt);
        if (typeof opts.onAskSales === 'function') return opts.onAskSales({ ...fallbackPayload, draft });
        return draft;
      }
    });
  };

  wrap.append(
    mkField('Ngày đi', dateIn),
    mkField('Điểm đón', pickupIn),
    mkField('Số khách', paxIn),
    mkField('Nhóm giá', groupSel),
    bookBtn
  );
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
    if (itineraryImg.tourKey === 'dn-ngu-hanh-son-hoi-an') {
      normalizeParentCardNhsScheduleDom(container);
    }

    const root = el('section', undefined, 'tt-lt-doc-viewer tt-lt-img-viewer');
    root.setAttribute('data-tt-itinerary-mode', 'image');
    root.setAttribute('data-tt-tour-key', itineraryImg.tourKey);
    root.setAttribute('aria-label', `Chương trình tour ${normalizedTour?.title || normalizedTour?.name || ''}`);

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
    leftGrp.append(el('span', 'Chương trình tour', 'tt-lt-doc-title'));
    if (itineraryImg.tourKey === 'dn-ngu-hanh-son-hoi-an') {
      leftGrp.append(el('span', NEW_NHS_SCHEDULE, 'tt-lt-doc-sub-note'));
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
