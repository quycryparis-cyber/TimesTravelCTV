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
    /\/api\/media-img\?[^#\s]*\bk=drive(?:%2F|\/)([A-Za-z0-9_-]{12,})\.(?:jpg|jpeg|webp|png)/i,
    /\/api\/media-img\?[^#\s]*\bdriveId=([A-Za-z0-9_-]{12,})/i,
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
  const ts = Date.parse(String(obj.cardThumbUpdatedAt || obj.photoOrderUpdatedAt || obj.updatedAt || ''));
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

function foldVietnameseText(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

const PEOPLE_SUBJECT_TYPES = new Set([
  'people', 'person', 'portrait', 'selfie', 'group', 'guest', 'guests', 'team', 'crowd', 'human'
]);

const PEOPLE_TOKEN_RE = /(?:^|[^a-z0-9])(selfie|portrait|chan[-_\s]?dung|people|person|human|crowd|guests?(?!\s*[-_]?\s*room\b)|group|team(?:[-_\s]?building)?|doan(?:[-_\s]?khach)?|du[-_\s]?khach|khach[-_\s]?hang|khach(?!\s*[-_]?\s*san\b)|check[-_\s]?in|tao[-_\s]?dang|posing|pose|nhan[-_\s]?vien|family|gia[-_\s]?dinh|couple|cap[-_\s]?doi)(?:[^a-z0-9]|$)/i;

const TIER1_OVERVIEW_RE = /(?:^|[^a-z0-9])(flycam|drone|aerial|toan[-_\s]?canh|overview|exterior|facade|mat[-_\s]?tien|panorama|khu[-_\s]?nghi|resort[-_\s]?view|building|du[-_\s]?thuyen|cruise|yacht|cover|hero|tong[-_\s]?the)(?:[^a-z0-9]|$)/i;
const TIER2_AMENITY_RE = /(?:^|[^a-z0-9])(pool|ho[-_\s]?boi|be[-_\s]?boi|beach|bai[-_\s]?bien|restaurant|nha[-_\s]?hang|dining|buffet|bar|lounge|spa|wellness|lobby|sanh|gym|fitness|jacuzzi|sundeck|amenity|tien[-_\s]?ich|garden|vuon)(?:[^a-z0-9]|$)/i;
const TIER3_ROOM_VIEW_RE = /(?:^|[^a-z0-9])(room|phong|bedroom|suite|villa|bungalow|cabin|bed|giuong|bath|bon[-_\s]?tam|bathroom|balcony|ban[-_\s]?cong|view|tam[-_\s]?nhin|deluxe|premier|superior|executive|penthouse|interior|guest[-_\s]?room)(?:[^a-z0-9]|$)/i;

function extractPhotoTextForClassification(photoOrMeta) {
  if (!photoOrMeta) return '';
  if (typeof photoOrMeta === 'string') return photoOrMeta;
  if (typeof photoOrMeta !== 'object') return '';
  const parts = [
    photoOrMeta.name,
    photoOrMeta.fileName,
    photoOrMeta.filename,
    photoOrMeta.title,
    photoOrMeta.caption,
    photoOrMeta.label,
    photoOrMeta.roomLabel,
    photoOrMeta.roomName,
    photoOrMeta.group,
    photoOrMeta.tag,
    photoOrMeta.category,
    photoOrMeta.subjectType,
    photoOrMeta.url,
    photoOrMeta.thumb,
    photoOrMeta.alt
  ];
  if (Array.isArray(photoOrMeta.tags)) {
    parts.push(photoOrMeta.tags.join(' '));
  } else if (typeof photoOrMeta.tags === 'string') {
    parts.push(photoOrMeta.tags);
  }
  return parts.filter(Boolean).join(' ');
}

function getRawPhotoUrl(item) {
  if (!item) return '';
  if (typeof item === 'string') return item.trim();
  if (typeof item === 'object') {
    return String(item.url || item.src || item.thumb || '').trim();
  }
  return '';
}

function isUsablePhotoUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  if (/^(?:data:|javascript:|vbscript:)/i.test(s)) return false;
  return /^(?:https?:\/\/|\.{0,2}\/)/i.test(s);
}

function isBrokenOrHiddenPhoto(item, hiddenSet = null, photoMeta = null) {
  if (!item) return true;
  const rawUrl = getRawPhotoUrl(item);
  if (!isUsablePhotoUrl(rawUrl)) return true;
  if (typeof item === 'object') {
    if (item.hidden === true || item.broken === true || item.error === true || item.failed === true) return true;
    if (String(item.status || '').toLowerCase() === 'error') return true;
    if (hiddenSet && item.id && hiddenSet.has(String(item.id))) return true;
  }
  const key = canonicalPhotoDedupeKey(rawUrl);
  if (hiddenSet && (hiddenSet.has(rawUrl) || (key && hiddenSet.has(key)))) return true;
  if (photoMeta && typeof photoMeta === 'object') {
    const meta = photoMeta[rawUrl] || (key && photoMeta[key]) || null;
    if (meta && (meta.hidden === true || meta.broken === true || meta.error === true)) return true;
  }
  return false;
}

/**
 * Pure predicate: returns true if a photo or its metadata indicates people / group / selfie / portrait subject.
 */
export function isPeopleSubjectPhoto(photoOrMeta) {
  if (!photoOrMeta) return false;
  if (typeof photoOrMeta === 'object') {
    if (photoOrMeta.hasPeople === true) return true;
    const subj = foldVietnameseText(photoOrMeta.subjectType || '').trim();
    if (subj && PEOPLE_SUBJECT_TYPES.has(subj)) return true;
  }
  const folded = foldVietnameseText(extractPhotoTextForClassification(photoOrMeta))
    .replace(/phong[-_\s]?khach/g, 'livingroom')
    .replace(/khach[-_\s]?san/g, 'hotel');
  if (!folded) return false;
  return PEOPLE_TOKEN_RE.test(folded);
}

function classifyPhotoTier(item, metaEntry = null) {
  const combinedText = foldVietnameseText(
    `${extractPhotoTextForClassification(item)} ${extractPhotoTextForClassification(metaEntry)}`
  );
  const w = Number(item?.width || metaEntry?.width || 0);
  const h = Number(item?.height || metaEntry?.height || 0);
  const isPortraitRatio = (w > 0 && h > 0 && h > w)
    || String(item?.orientation || metaEntry?.orientation || '').toLowerCase() === 'portrait';

  if (TIER1_OVERVIEW_RE.test(combinedText)) return isPortraitRatio ? 1.5 : 1;
  if (TIER2_AMENITY_RE.test(combinedText)) return 2;
  if (TIER3_ROOM_VIEW_RE.test(combinedText)) return 3;
  return isPortraitRatio ? 4.5 : 4;
}

function lookupPhotoMetaRaw(photoMeta, url) {
  if (!photoMeta || typeof photoMeta !== 'object' || !url) return null;
  const key = canonicalPhotoDedupeKey(url);
  if (photoMeta[url]) return photoMeta[url];
  if (key && photoMeta[key]) return photoMeta[key];
  if (key) {
    for (const [k, v] of Object.entries(photoMeta)) {
      if (canonicalPhotoDedupeKey(k) === key) return v;
    }
  }
  return null;
}

/**
 * Selects up to 5 non-people hotel photos in priority order:
 *   1. Horizontal overview / flycam / exterior
 *   2. Signature amenities (pool / beach / restaurant / spa / lobby)
 *   3. Room / suite / villa / view
 * Never backfills with people photos if fewer than 5 valid photos exist.
 *
 * Manual-lock invariant (The Secret Côn Đảo protection):
 *   If mediaDoc.manualPhotoLock === true OR admin-ordered URLs/pinnedOrder/photoOrderUpdatedAt exist
 *   and opts.forceAdminManualRun !== true, NEVER replace manually chosen photos.
 *   Only fills empty slots (< limit) from valid non-people photos when opts.fillMissingOnly === true.
 */
export function selectTopFiveNoPeoplePhotos(photos = [], opts = {}) {
  const safeOpts = (opts && typeof opts === 'object') ? opts : {};
  const limit = Math.max(1, Math.min(5, Number(safeOpts.limit || 5)));
  const mediaDoc = (safeOpts.mediaDoc && typeof safeOpts.mediaDoc === 'object') ? safeOpts.mediaDoc : null;
  const hm = (safeOpts.hm && typeof safeOpts.hm === 'object')
    ? safeOpts.hm
    : ((safeOpts.designHotelMedia && typeof safeOpts.designHotelMedia === 'object') ? safeOpts.designHotelMedia : null);
  const photoMeta = safeOpts.photoMeta || mediaDoc?.photoMeta || hm?.photoMeta || null;
  const hiddenSet = new Set(Array.isArray(mediaDoc?.hiddenIds) ? mediaDoc.hiddenIds.map(String) : []);

  const inputList = Array.isArray(photos) ? photos : [];
  const inputIsString = inputList.length > 0 && typeof inputList[0] === 'string';

  const byKey = new Map();
  const byId = new Map();
  for (const item of inputList) {
    const rawUrl = getRawPhotoUrl(item);
    if (!rawUrl) continue;
    const key = canonicalPhotoDedupeKey(rawUrl);
    if (key && !byKey.has(key)) byKey.set(key, item);
    if (item && typeof item === 'object' && item.id && !byId.has(String(item.id))) {
      byId.set(String(item.id), item);
    }
  }

  const mediaOrdered = Array.isArray(mediaDoc?.orderedUrls)
    ? mediaDoc.orderedUrls.map((u) => String(u || '').trim()).filter(Boolean)
    : [];
  const hmOrdered = Array.isArray(hm?.orderedUrls)
    ? hm.orderedUrls.map((u) => String(u || '').trim()).filter(Boolean)
    : [];
  const pinnedOrder = Array.isArray(mediaDoc?.pinnedOrder)
    ? mediaDoc.pinnedOrder.map((u) => String(u || '').trim()).filter(Boolean)
    : [];

  const hasManualLock = Boolean(
    mediaDoc?.manualPhotoLock === true
    || hm?.manualPhotoLock === true
    || mediaOrdered.length > 0
    || hmOrdered.length > 0
    || pinnedOrder.length > 0
    || mediaDoc?.photoOrderUpdatedAt
    || hm?.photoOrderUpdatedAt
  );

  // Build valid non-people candidate pool ordered by Tier 1 -> Tier 2 -> Tier 3 -> Tier 4
  const validCandidates = [];
  const seenCandidateKeys = new Set();
  inputList.forEach((item, idx) => {
    const rawUrl = getRawPhotoUrl(item);
    if (!rawUrl || isBrokenOrHiddenPhoto(item, hiddenSet, photoMeta)) return;
    const key = canonicalPhotoDedupeKey(rawUrl);
    if (!key || seenCandidateKeys.has(key)) return;
    const metaEntry = lookupPhotoMetaRaw(photoMeta, rawUrl);
    if (isPeopleSubjectPhoto(item) || (metaEntry && isPeopleSubjectPhoto(metaEntry))) return;
    seenCandidateKeys.add(key);
    validCandidates.push({
      item,
      key,
      tier: classifyPhotoTier(item, metaEntry),
      origIdx: idx
    });
  });

  validCandidates.sort((a, b) => (a.tier - b.tier) || (a.origIdx - b.origIdx));

  if (hasManualLock && safeOpts.forceAdminManualRun !== true) {
    const manualKeys = new Set();
    const manualSelected = [];
    const pushManual = (item) => {
      const rawUrl = getRawPhotoUrl(item);
      if (!rawUrl) return;
      const key = canonicalPhotoDedupeKey(rawUrl);
      if (!key || manualKeys.has(key)) return;
      manualKeys.add(key);
      manualSelected.push(item);
    };

    const mediaFresh = parseMediaFreshness(mediaDoc);
    const hmFresh = parseMediaFreshness(hm);
    const preferredOrdered = (mediaOrdered.length > 0 && (hmOrdered.length === 0 || mediaFresh >= hmFresh))
      ? mediaOrdered
      : (hmOrdered.length > 0 ? hmOrdered : []);

    if (preferredOrdered.length > 0) {
      for (const u of preferredOrdered) {
        const k = canonicalPhotoDedupeKey(u);
        const matched = (k && byKey.get(k)) || null;
        if (matched) {
          pushManual(matched);
        } else if (isUsablePhotoUrl(u)) {
          const norm = normalizeMediaUrl(u) || u;
          pushManual(inputIsString ? norm : { id: norm, url: norm, thumb: norm });
        }
        if (manualSelected.length >= limit) break;
      }
    } else if (pinnedOrder.length > 0) {
      for (const idOrUrl of pinnedOrder) {
        const k = canonicalPhotoDedupeKey(idOrUrl);
        const matched = byId.get(idOrUrl) || (k && byKey.get(k)) || null;
        if (matched) {
          pushManual(matched);
        } else if (isUsablePhotoUrl(idOrUrl)) {
          const norm = normalizeMediaUrl(idOrUrl) || idOrUrl;
          pushManual(inputIsString ? norm : { id: norm, url: norm, thumb: norm });
        }
        if (manualSelected.length >= limit) break;
      }
    } else {
      // manualPhotoLock or photoOrderUpdatedAt set on input photos directly: preserve input order untouched
      for (const item of inputList) {
        pushManual(item);
        if (manualSelected.length >= limit) break;
      }
    }

    if (safeOpts.fillMissingOnly === true && manualSelected.length < limit) {
      for (const cand of validCandidates) {
        if (manualSelected.length >= limit) break;
        if (manualKeys.has(cand.key)) continue;
        manualKeys.add(cand.key);
        manualSelected.push(cand.item);
      }
    }
    return manualSelected.slice(0, limit);
  }

  return validCandidates.slice(0, limit).map((c) => c.item);
}

/**
 * Resolves the square card thumbnail URL for a hotel product card on CTV Portal:
 *   1. Manually chosen cardThumbUrl (latest by mediaRev between mediaDoc & designHotelMedia, then hotel.cardThumbUrl)
 *   2. Valid cover photo (coverUrl / first valid non-hidden photo in orderedUrls / coverId / thumbnail)
 *   3. Next valid non-hidden/non-broken photo in album (customUploads / drivePhotos / photos / gallery)
 *   4. '' (empty string -> UI renders fallback star icon e.g. 5★)
 */
export function resolveCardThumbUrl(hotel, mediaDoc = null, designHotelMedia = null) {
  const safeHotel = (hotel && typeof hotel === 'object') ? hotel : {};
  const safeMedia = (mediaDoc && typeof mediaDoc === 'object') ? mediaDoc : null;
  const safeDesign = (designHotelMedia && typeof designHotelMedia === 'object') ? designHotelMedia : null;

  const hiddenSet = new Set(Array.isArray(safeMedia?.hiddenIds) ? safeMedia.hiddenIds.map(String) : []);
  const mediaFresh = parseMediaFreshness(safeMedia);
  const designFresh = parseMediaFreshness(safeDesign);
  const mergedPhotoMeta = (mediaFresh >= designFresh)
    ? { ...(safeDesign?.photoMeta || {}), ...(safeMedia?.photoMeta || {}) }
    : { ...(safeMedia?.photoMeta || {}), ...(safeDesign?.photoMeta || {}) };

  const normalizeValid = (raw) => {
    if (!raw) return '';
    const rawUrl = getRawPhotoUrl(raw);
    if (!isUsablePhotoUrl(rawUrl)) return '';
    if (typeof raw === 'object' && isBrokenOrHiddenPhoto(raw, hiddenSet, mergedPhotoMeta)) return '';
    return normalizeMediaUrl(rawUrl) || rawUrl;
  };

  // Priority 1: Manually chosen cardThumbUrl (latest by mediaRev)
  const mediaCardThumb = normalizeValid(safeMedia?.cardThumbUrl);
  const designCardThumb = normalizeValid(safeDesign?.cardThumbUrl);
  const hotelCardThumb = normalizeValid(safeHotel.cardThumbUrl);

  if (mediaCardThumb && designCardThumb) {
    return designFresh > mediaFresh ? designCardThumb : mediaCardThumb;
  }
  if (mediaCardThumb) return mediaCardThumb;
  if (designCardThumb) return designCardThumb;
  if (hotelCardThumb) return hotelCardThumb;

  const normalizeVisible = (raw) => {
    if (!raw) return '';
    if (isBrokenOrHiddenPhoto(raw, hiddenSet, mergedPhotoMeta)) return '';
    const rawUrl = getRawPhotoUrl(raw);
    return normalizeMediaUrl(rawUrl) || rawUrl;
  };

  // Priority 2: Valid coverUrl / first valid non-hidden ordered photo / coverId / thumbnail
  const orderedPrimary = (mediaFresh >= designFresh && Array.isArray(safeMedia?.orderedUrls) && safeMedia.orderedUrls.length)
    ? safeMedia.orderedUrls
    : (Array.isArray(safeDesign?.orderedUrls) && safeDesign.orderedUrls.length
        ? safeDesign.orderedUrls
        : (Array.isArray(safeMedia?.orderedUrls) ? safeMedia.orderedUrls : []));

  for (const u of orderedPrimary) {
    const valid = normalizeVisible(u);
    if (valid) return valid;
  }

  // Check explicit coverId in mediaDoc album
  if (safeMedia?.coverId) {
    const targetId = String(safeMedia.coverId).trim();
    const targetKey = canonicalPhotoDedupeKey(targetId);
    const mediaPool = [
      ...(Array.isArray(safeMedia.customUploads) ? safeMedia.customUploads : []),
      ...(Array.isArray(safeMedia.drivePhotos) ? safeMedia.drivePhotos : [])
    ];
    const matchedCover = mediaPool.find((p) => {
      if (!p) return false;
      const pid = typeof p === 'object' ? String(p.id || '') : '';
      const purl = getRawPhotoUrl(p);
      return pid === targetId || purl === targetId || (targetKey && canonicalPhotoDedupeKey(purl) === targetKey);
    });
    const validCover = normalizeVisible(matchedCover);
    if (validCover) return validCover;
  }

  const coverCandidates = [
    safeMedia?.coverUrl,
    safeDesign?.coverUrl,
    safeDesign?.thumbnail,
    safeHotel.coverUrl,
    safeHotel.cover,
    safeHotel.thumbnail,
    safeHotel.image,
    safeHotel.img,
    safeHotel.thumb
  ];
  for (const c of coverCandidates) {
    const valid = normalizeVisible(c);
    if (valid) return valid;
  }

  // Priority 3: Next valid photo in album (customUploads / drivePhotos / photos / gallery)
  const albumLists = [
    safeMedia?.customUploads,
    safeMedia?.drivePhotos,
    safeDesign?.customUploads,
    safeDesign?.drivePhotos,
    safeDesign?.gallery,
    safeHotel.customUploads,
    safeHotel.drivePhotos,
    safeHotel.photos,
    safeHotel.gallery,
    safeHotel.images
  ];
  for (const list of albumLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const valid = normalizeVisible(item);
      if (valid) return valid;
    }
  }

  // Priority 4: Empty string -> UI falls back to star badge
  return '';
}
