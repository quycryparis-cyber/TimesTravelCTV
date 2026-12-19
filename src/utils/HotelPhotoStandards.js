/* TimesTravelCTV v6.7.0 | Hotel 5-Photo Standards, Drive Dedupe, F5-Persistent Ordering & Cover Focal Point
 * - Standardizes the first 5 hotel photos (#1..#5) + #6+ extension rule
 * - Canonical Google Drive File ID deduplication across lh3 / file/d / uc?id / thumbnail?id URLs
 * - hm.orderedUrls strictly wins over mediaDoc.pinnedOrder and mediaDoc.coverId after F5
 * - Safe coverFit / coverPosition normalization & verified-only room label gating for CTV
 * - Zero-Emoji, Zero-CDN, ESLint clean
 */

import { normalizeMediaUrl } from '../FirestoreCatalog.js';

export const HOTEL_PHOTO_SLOT_STANDARDS = Object.freeze([
  Object.freeze({
    slot: 1,
    index: 0,
    code: 'cover_overview',
    title: '#1 · Ảnh bìa — Toàn cảnh / Flycam',
    shortLabel: 'Toàn cảnh / Flycam',
    rule: 'Ảnh ngang sắc nét, bố cục thoáng rõ nhận diện khu nghỉ; cấm chữ quảng cáo, khung ghép hoặc logo đè.',
    forbidTextOverlay: true,
    allowRoomLabel: false
  }),
  Object.freeze({
    slot: 2,
    index: 1,
    code: 'signature_amenity',
    title: '#2 · Tiện ích nổi bật',
    shortLabel: 'Tiện ích nổi bật',
    rule: 'Hồ bơi vô cực, bãi biển riêng, nhà hàng, spa hoặc tiện ích đặc trưng nhất của khách sạn.',
    forbidTextOverlay: false,
    allowRoomLabel: false
  }),
  Object.freeze({
    slot: 3,
    index: 2,
    code: 'bedroom_overview',
    title: '#3 · Toàn cảnh phòng ngủ',
    shortLabel: 'Toàn cảnh phòng ngủ',
    rule: 'Góc rộng thấy trọn giường, không gian phòng và ánh sáng tự nhiên.',
    forbidTextOverlay: false,
    allowRoomLabel: true
  }),
  Object.freeze({
    slot: 4,
    index: 3,
    code: 'bath_or_lounge',
    title: '#4 · Bồn tắm / Khu ngồi thư giãn',
    shortLabel: 'Bồn tắm / Khu thư giãn',
    rule: 'Bồn tắm đẹp, phòng tắm sang hoặc góc sofa / khu ngồi thư giãn trong phòng.',
    forbidTextOverlay: false,
    allowRoomLabel: true
  }),
  Object.freeze({
    slot: 5,
    index: 4,
    code: 'balcony_view',
    title: '#5 · Tầm nhìn ban công / cửa sổ thật',
    shortLabel: 'View ban công / cửa sổ',
    rule: 'Tầm nhìn thực tế từ ban công hoặc cửa sổ phòng (biển, núi, vườn, hồ bơi hoặc thành phố).',
    forbidTextOverlay: false,
    allowRoomLabel: true
  }),
  Object.freeze({
    slot: 6,
    index: 5,
    code: 'extra_gallery',
    title: '#6+ · Ảnh mở rộng (không trùng góc)',
    shortLabel: 'Ảnh mở rộng',
    rule: 'Bổ sung các hạng phòng, khu ăn uống hoặc cảnh quan khác — không lặp lại góc của 5 ảnh đầu.',
    forbidTextOverlay: false,
    allowRoomLabel: true
  })
]);

export const COVER_POSITION_PRESETS = Object.freeze([
  Object.freeze({ value: '0% 0%', label: 'Trên trái' }),
  Object.freeze({ value: '50% 0%', label: 'Trên giữa' }),
  Object.freeze({ value: '100% 0%', label: 'Trên phải' }),
  Object.freeze({ value: '0% 50%', label: 'Giữa trái' }),
  Object.freeze({ value: '50% 50%', label: 'Trung tâm' }),
  Object.freeze({ value: '100% 50%', label: 'Giữa phải' }),
  Object.freeze({ value: '0% 100%', label: 'Dưới trái' }),
  Object.freeze({ value: '50% 100%', label: 'Dưới giữa' }),
  Object.freeze({ value: '100% 100%', label: 'Dưới phải' })
]);

const VALID_POSITION_KEYWORDS = new Set([
  'center', 'top', 'bottom', 'left', 'right',
  'left top', 'top left', 'center top', 'top center', 'right top', 'top right',
  'left center', 'center left', 'center center', 'right center', 'center right',
  'left bottom', 'bottom left', 'center bottom', 'bottom center', 'right bottom', 'bottom right'
]);

const PCT_PAIR_RE = /^(\d{1,3}(?:\.\d+)?)\s*%\s+(\d{1,3}(?:\.\d+)?)\s*%$/;

export function getPhotoSlotStandard(index) {
  const i = Number.isInteger(index) ? index : Number(index || 0);
  if (!Number.isFinite(i) || i <= 0) return HOTEL_PHOTO_SLOT_STANDARDS[0];
  if (i >= 5) return HOTEL_PHOTO_SLOT_STANDARDS[5];
  return HOTEL_PHOTO_SLOT_STANDARDS[i];
}

function extractDriveFileId(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const patterns = [
    /lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{12,})/i,
    /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{12,})/i,
    /drive\.google\.com\/(?:uc|thumbnail|open)\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
    /drive\.usercontent\.google\.com\/download\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i,
    /docs\.google\.com\/uc\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i
  ];
  for (const rx of patterns) {
    const m = s.match(rx);
    if (m && m[1]) return m[1];
  }
  return '';
}

/**
 * Returns a stable canonical deduplication key for a photo URL.
 * Google Drive URLs pointing to the same File ID always resolve to the same 'gdrive:<id>' key.
 */
export function canonicalPhotoDedupeKey(url) {
  const raw = typeof url === 'object' && url !== null
    ? String(url.url || url.thumb || url.id || '').trim()
    : String(url || '').trim();
  if (!raw) return '';
  const driveId = extractDriveFileId(raw);
  if (driveId) return `gdrive:${driveId}`;
  try {
    const u = new URL(raw);
    const host = u.host.toLowerCase();
    const proto = u.protocol.toLowerCase();
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${proto}//${host}${path}${u.search}`;
  } catch (_) {
    return raw.replace(/#.*$/, '').trim();
  }
}

/**
 * Deduplicates an array of photo URLs using canonicalPhotoDedupeKey while preserving first-seen order.
 */
export function dedupePhotoUrls(urls = []) {
  const out = [];
  const seen = new Set();
  for (const item of (Array.isArray(urls) ? urls : [])) {
    const raw = typeof item === 'string'
      ? item.trim()
      : (item && typeof item === 'object' ? String(item.url || item.thumb || '').trim() : '');
    if (!raw) continue;
    const norm = normalizeMediaUrl(raw) || raw;
    const key = canonicalPhotoDedupeKey(norm);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

/**
 * Normalizes coverFit ('cover' | 'contain') and coverPosition (safe CSS object-position).
 */
export function normalizeCoverFocal({ coverFit, coverPosition } = {}) {
  const fitRaw = String(coverFit || '').trim().toLowerCase();
  const safeFit = fitRaw === 'contain' ? 'contain' : 'cover';

  const posRaw = String(coverPosition || '').trim().replace(/\s+/g, ' ');
  let safePos = '50% 50%';
  if (posRaw) {
    const pctMatch = posRaw.match(PCT_PAIR_RE);
    if (pctMatch) {
      const x = Math.min(100, Math.max(0, Number(pctMatch[1])));
      const y = Math.min(100, Math.max(0, Number(pctMatch[2])));
      if (Number.isFinite(x) && Number.isFinite(y)) {
        safePos = `${x}% ${y}%`;
      }
    } else if (VALID_POSITION_KEYWORDS.has(posRaw.toLowerCase())) {
      safePos = posRaw.toLowerCase();
    }
  }
  return { coverFit: safeFit, coverPosition: safePos };
}

/**
 * Looks up a photoMeta entry by exact URL or canonical dedupe key.
 * Returns the trimmed roomLabel ONLY when roomLabelVerified === true; otherwise returns ''.
 */
export function getVerifiedRoomLabel(photoMeta, url) {
  if (!photoMeta || typeof photoMeta !== 'object' || !url) return '';
  const targetKey = canonicalPhotoDedupeKey(url);
  if (!targetKey) return '';

  let entry = photoMeta[url] || photoMeta[targetKey] || null;
  if (!entry) {
    for (const [k, v] of Object.entries(photoMeta)) {
      if (canonicalPhotoDedupeKey(k) === targetKey) {
        entry = v;
        break;
      }
    }
  }
  if (!entry || typeof entry !== 'object') return '';
  if (entry.roomLabelVerified !== true) return '';
  return String(entry.roomLabel || '').trim();
}

/**
 * Finds raw photoMeta entry (including unverified draft) for staff photo editor UI.
 */
export function findPhotoMetaEntry(photoMeta, url) {
  if (!photoMeta || typeof photoMeta !== 'object' || !url) {
    return { roomLabel: '', roomLabelVerified: false };
  }
  const targetKey = canonicalPhotoDedupeKey(url);
  let entry = photoMeta[url] || photoMeta[targetKey] || null;
  if (!entry && targetKey) {
    for (const [k, v] of Object.entries(photoMeta)) {
      if (canonicalPhotoDedupeKey(k) === targetKey) {
        entry = v;
        break;
      }
    }
  }
  if (!entry || typeof entry !== 'object') {
    return { roomLabel: '', roomLabelVerified: false };
  }
  return {
    roomLabel: String(entry.roomLabel || '').trim(),
    roomLabelVerified: entry.roomLabelVerified === true
  };
}

function parseMediaFreshness(obj) {
  if (!obj || typeof obj !== 'object') return 0;
  const revNum = Number(obj.mediaRev);
  if (Number.isFinite(revNum) && revNum > 0) return revNum;
  if (typeof obj.mediaRev === 'string' && obj.mediaRev.trim()) {
    const m = /(\d{10,})/.exec(obj.mediaRev);
    if (m) return Number(m[1]);
    return 1;
  }
  const ts = Date.parse(String(obj.photoOrderUpdatedAt || obj.updatedAt || ''));
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

/**
 * Resolves and orders hotel photos deterministically (v6.8 4-level precedence):
 *   1. mediaDoc.orderedUrls (when present & latest by mediaRev, or when hm.orderedUrls is slimmed/empty)
 *   2. hm.orderedUrls (STRICTLY WINS over mediaDoc.pinnedOrder and mediaDoc.coverId so v6.7 F5 keeps staff order!)
 *   3. mediaDoc.pinnedOrder + mediaDoc.coverId (used ONLY when both orderedUrls sources are empty)
 *   4. Base source order (customUploads -> drivePhotos -> legacyAlbumPhotos -> manualImgs -> fallbackThumbnail)
 */
export function resolveOrderedHotelPhotos({
  hm = null,
  mediaDoc = null,
  fallbackThumbnail = '',
  legacyAlbumPhotos = [],
  manualImgs = [],
  hotelName = ''
} = {}) {
  const safeHm = (hm && typeof hm === 'object') ? hm : {};
  const safeMedia = (mediaDoc && typeof mediaDoc === 'object') ? mediaDoc : null;
  const hiddenSet = new Set(Array.isArray(safeMedia?.hiddenIds) ? safeMedia.hiddenIds.map(String) : []);

  const shadowCustom = Array.isArray(safeMedia?.customUploads)
    ? safeMedia.customUploads.filter((p) => p && p.url)
    : [];
  const shadowDrive = Array.isArray(safeMedia?.drivePhotos)
    ? safeMedia.drivePhotos.filter((p) => p && p.url && !hiddenSet.has(String(p.id || '')))
    : [];
  const legacyDrive = Array.isArray(legacyAlbumPhotos)
    ? legacyAlbumPhotos.filter((p) => p && p.url && !hiddenSet.has(String(p.id || '')))
    : [];

  const rawCandidates = (shadowCustom.length || shadowDrive.length)
    ? [...shadowCustom, ...shadowDrive]
    : [...legacyDrive];

  const byKey = new Map();
  const orderedList = [];

  const upsertPhoto = (rawItem, defaultGroup = 'Ảnh nổi bật') => {
    if (!rawItem) return;
    const isStr = typeof rawItem === 'string';
    const rawUrl = isStr ? rawItem.trim() : String(rawItem.url || rawItem.thumb || '').trim();
    if (!rawUrl) return;
    const normUrl = normalizeMediaUrl(rawUrl) || rawUrl;
    const normThumb = isStr
      ? normUrl
      : (normalizeMediaUrl(rawItem.thumb) || rawItem.thumb || normUrl);
    const key = canonicalPhotoDedupeKey(normUrl);
    if (!key) return;

    const existing = byKey.get(key);
    if (existing) {
      // Preserve richer id/name/group if current item has more info
      if (!existing.id && !isStr && rawItem.id) existing.id = String(rawItem.id);
      if ((!existing.name || existing.name === hotelName) && !isStr && rawItem.name) existing.name = rawItem.name;
      if ((!existing.group || existing.group === 'Ảnh nổi bật') && !isStr && rawItem.group) existing.group = rawItem.group;
      return;
    }

    const obj = isStr
      ? { id: normUrl, url: normUrl, thumb: normThumb, name: hotelName || 'Ảnh khách sạn', group: defaultGroup }
      : {
          ...rawItem,
          id: rawItem.id !== undefined && rawItem.id !== null && String(rawItem.id) ? String(rawItem.id) : normUrl,
          url: normUrl,
          thumb: normThumb,
          name: rawItem.name || hotelName || 'Ảnh khách sạn',
          group: rawItem.group || defaultGroup
        };
    byKey.set(key, obj);
    orderedList.push(obj);
  };

  for (const item of rawCandidates) upsertPhoto(item, 'Album khách sạn');

  const combinedManual = [
    safeHm.thumbnail,
    ...(Array.isArray(safeHm.gallery) ? safeHm.gallery : []),
    ...(Array.isArray(manualImgs) ? manualImgs : [])
  ].filter(Boolean);
  for (const u of combinedManual) upsertPhoto(u, 'Ảnh nổi bật');

  const mediaOrdered = Array.isArray(safeMedia?.orderedUrls)
    ? safeMedia.orderedUrls.map((u) => String(u || '').trim()).filter(Boolean)
    : [];
  const hmOrdered = Array.isArray(safeHm.orderedUrls)
    ? safeHm.orderedUrls.map((u) => String(u || '').trim()).filter(Boolean)
    : [];

  for (const u of mediaOrdered) upsertPhoto(u, 'Ảnh nổi bật');
  for (const u of hmOrdered) upsertPhoto(u, 'Ảnh nổi bật');

  if (!orderedList.length && fallbackThumbnail) {
    upsertPhoto(fallbackThumbnail, 'Ảnh nổi bật');
  }

  let result = [...orderedList];

  const mediaFresh = parseMediaFreshness(safeMedia);
  const hmFresh = parseMediaFreshness(safeHm);
  const useMediaOrdered = mediaOrdered.length > 0 && (
    hmOrdered.length === 0
    || (mediaFresh > 0 && mediaFresh >= hmFresh)
  );
  const winningOrdered = useMediaOrdered ? mediaOrdered : (hmOrdered.length > 0 ? hmOrdered : []);

  if (winningOrdered.length > 0) {
    // Priority 1 (mediaDoc.orderedUrls latest) or Priority 2 (hm.orderedUrls)
    const rankByKey = new Map();
    winningOrdered.forEach((u, idx) => {
      const norm = normalizeMediaUrl(u) || u;
      const k = canonicalPhotoDedupeKey(norm);
      if (k && !rankByKey.has(k)) rankByKey.set(k, idx);
    });
    result = result
      .map((item, origIdx) => {
        const k = canonicalPhotoDedupeKey(item.url);
        const r = rankByKey.has(k) ? rankByKey.get(k) : (100000 + origIdx);
        return { item, r };
      })
      .sort((a, b) => a.r - b.r)
      .map((x) => x.item);
  } else {
    // Priority 3: mediaDoc.pinnedOrder + mediaDoc.coverId (only when both orderedUrls are empty)
    const pinned = Array.isArray(safeMedia?.pinnedOrder) && safeMedia.pinnedOrder.length
      ? safeMedia.pinnedOrder
      : null;
    if (pinned) {
      const rankByIdOrKey = new Map();
      pinned.forEach((idOrUrl, idx) => {
        const s = String(idOrUrl || '').trim();
        if (!s) return;
        if (!rankByIdOrKey.has(s)) rankByIdOrKey.set(s, idx);
        const k = canonicalPhotoDedupeKey(s);
        if (k && !rankByIdOrKey.has(k)) rankByIdOrKey.set(k, idx);
      });
      result = result
        .map((item, origIdx) => {
          const idKey = String(item.id || '');
          const urlKey = canonicalPhotoDedupeKey(item.url);
          let r = 100000 + origIdx;
          if (rankByIdOrKey.has(idKey)) r = rankByIdOrKey.get(idKey);
          else if (rankByIdOrKey.has(item.url)) r = rankByIdOrKey.get(item.url);
          else if (rankByIdOrKey.has(urlKey)) r = rankByIdOrKey.get(urlKey);
          return { item, r };
        })
        .sort((a, b) => a.r - b.r)
        .map((x) => x.item);
    }

    if (safeMedia?.coverId) {
      const targetId = String(safeMedia.coverId).trim();
      const targetKey = canonicalPhotoDedupeKey(targetId);
      const cIdx = result.findIndex((p) => (
        String(p.id || '') === targetId
        || p.url === targetId
        || (targetKey && canonicalPhotoDedupeKey(p.url) === targetKey)
      ));
      if (cIdx > 0) {
        const [picked] = result.splice(cIdx, 1);
        result.unshift(picked);
      }
    }
  }

  const mergedPhotoMeta = useMediaOrdered
    ? { ...(safeHm.photoMeta || {}), ...(safeMedia?.photoMeta || {}) }
    : { ...(safeMedia?.photoMeta || {}), ...(safeHm.photoMeta || {}) };

  return result.map((p, idx) => ({
    ...p,
    dedupeKey: canonicalPhotoDedupeKey(p.url),
    verifiedRoomLabel: getVerifiedRoomLabel(mergedPhotoMeta, p.url),
    slotStandard: getPhotoSlotStandard(idx)
  }));
}
