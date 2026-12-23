/* TimesTravelCTV v6.6 | 6 Hybrid Home Banners (auto/manual + expiresAt + order + smart exclusion),
 * 1-Line Heading, Inline Draft Editor with SortableJS + HotelSearchPicker, & 4-Tier Image Auto-Fallback.
 * Zero-Emoji, Zero-CDN, Zero-KB CTV Isolation.
 */
import { normalize, formatPrice } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { computeActiveMinRoomPrice } from '../PricingEngine.js';
import { mountHotelSearchPicker } from '../utils/HotelSearchPicker.js';
import { loadSortable } from '../utils/lazyVendor.js';
import { resolveFontFamilyStack, collectDesignFontTokens, ensureFontsLoaded } from '../utils/FontRegistry.js';

export const HOME_BANNER_HEADING = 'Khách sạn và ưu đãi nổi bật hôm nay';
export const HOME_BANNER_EDIT_STYLE_ID = 'tt-home-banner-edit-styles';
export const DEAL_HOT_MOUNT_ANCHOR_BEFORE_GRID = 'deal-hot-below-stop-sales';

export const FALLBACK_BANNER_IMAGES = Object.freeze({
  island: './assets/fallback-banners/island.webp',
  mountain: './assets/fallback-banners/mountain.webp',
  central: './assets/fallback-banners/central.webp',
  north: './assets/fallback-banners/north.webp',
  south: './assets/fallback-banners/south.webp',
  luxury: './assets/fallback-banners/luxury.webp'
});

export const DEFAULT_HOME_BANNER_SLOTS = Object.freeze([
  { id: 'new_1', slotKind: 'new_hotel', label: 'Khách sạn mới #1', defaultBadge: 'KHÁCH SẠN MỚI', mode: 'auto', expiresAt: '', title: '', subtitle: '', badge: '', imageUrl: '', hotelId: '', linkUrl: '', ctaText: 'Xem bảng giá' },
  { id: 'new_2', slotKind: 'new_hotel', label: 'Khách sạn mới #2', defaultBadge: 'MỚI CẬP NHẬT', mode: 'auto', expiresAt: '', title: '', subtitle: '', badge: '', imageUrl: '', hotelId: '', linkUrl: '', ctaText: 'Xem bảng giá' },
  { id: 'commit_1', slotKind: 'commit', label: 'Khách sạn Commit #1', defaultBadge: 'QUỸ COMMIT', mode: 'auto', expiresAt: '', title: '', subtitle: '', badge: '', imageUrl: '', hotelId: '', linkUrl: '', ctaText: 'Xem quỹ giá' },
  { id: 'commit_2', slotKind: 'commit', label: 'Khách sạn Commit #2', defaultBadge: 'QUỸ COMMIT', mode: 'auto', expiresAt: '', title: '', subtitle: '', badge: '', imageUrl: '', hotelId: '', linkUrl: '', ctaText: 'Xem quỹ giá' },
  { id: 'voucher_1', slotKind: 'voucher', label: 'Voucher & Tri ân CTV', defaultBadge: 'VOUCHER · TRI ÂN', mode: 'auto', expiresAt: '', title: '', subtitle: '', badge: '', imageUrl: '', hotelId: '', linkUrl: '', ctaText: 'Xem ưu đãi' },
  { id: 'hot_1', slotKind: 'hot_deal', label: 'Ưu đãi nổi bật', defaultBadge: 'ƯU ĐÃI NỔI BẬT', mode: 'auto', expiresAt: '', title: '', subtitle: '', badge: '', imageUrl: '', hotelId: '', linkUrl: '', ctaText: 'Xem ngay' }
]);

const CANONICAL_SLOT_IDS = DEFAULT_HOME_BANNER_SLOTS.map((s) => s.id);

const HOME_BANNER_EDIT_CSS = `
.tt-hb-head, .tt-deals-sec-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  flex-wrap: nowrap; margin-bottom: 10px;
}
.tt-hb-head h2 {
  margin: 0; font-size: clamp(0.96rem, 2.4vw, 1.38rem); line-height: 1.28;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0;
}
.tt-deals-sec-head h2 { margin: 0; flex: 1; min-width: 0; }
.tt-banner-edit-toggle {
  flex-shrink: 0; min-height: 32px; padding: 5px 12px; font-size: 0.82rem;
  border-radius: 999px; cursor: pointer; white-space: nowrap;
}
.tt-banner-draft-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  flex-wrap: wrap; padding: 10px 12px; margin-bottom: 12px; border-radius: 10px;
  background: #f0fdf4; border: 1px solid #86efac; color: #064e3b; font-size: 0.84rem;
}
.tt-banner-draft-acts { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-banner-draft-status { font-size: 0.8rem; color: #0f766e; font-weight: 600; }
.tt-hb-card.is-banner-editing, .tt-deal-card.is-banner-editing {
  position: relative; outline: 1.5px dashed #0f766e; outline-offset: -1px;
}
.tt-hb-card.is-form-open, .tt-deal-card.is-form-open {
  grid-column: 1 / -1; overflow: visible !important; z-index: 35; outline: 2px solid #133c31;
}
.tt-banner-card-ctrls {
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
  padding: 6px 8px; background: rgba(15, 23, 42, 0.88); color: #ffffff;
  font-size: 0.76rem; z-index: 12; flex-wrap: wrap;
}
.tt-banner-card-ctrls-left, .tt-banner-card-ctrls-right {
  display: flex; align-items: center; gap: 4px;
}
.tt-banner-card-ctrls button {
  appearance: none; border: 1px solid rgba(255,255,255,0.26); background: rgba(255,255,255,0.12);
  color: #ffffff; border-radius: 6px; padding: 3px 8px; font: inherit; font-size: 0.75rem;
  cursor: pointer; min-height: 26px; line-height: 1.1;
}
.tt-banner-card-ctrls button:hover { background: rgba(255,255,255,0.24); }
.tt-banner-card-ctrls button.is-edit { background: #0f766e; border-color: #14b8a6; }
.tt-banner-card-ctrls button.is-delete { background: #991b1b; border-color: #f87171; }
.tt-banner-card-ctrls .tt-drag-handle { cursor: grab; font-weight: 700; letter-spacing: 1px; }
.tt-banner-inline-confirm {
  padding: 10px 12px; background: #fef2f2; border-top: 1px solid #fecaca;
  color: #7f1d1d; font-size: 0.82rem; display: flex; flex-direction: column; gap: 8px;
}
.tt-banner-inline-confirm-acts { display: flex; gap: 8px; flex-wrap: wrap; }
.tt-banner-inline-editor {
  padding: 12px; background: #f8fafc; border-top: 1px solid #cbd5e1;
  display: flex; flex-direction: column; gap: 9px; color: #0f172a; font-size: 0.84rem;
  cursor: default;
}
.tt-banner-field { display: flex; flex-direction: column; gap: 4px; }
.tt-banner-field > span { font-weight: 600; font-size: 0.78rem; color: #334155; }
.tt-banner-field input[type="text"], .tt-banner-field input[type="url"] {
  width: 100%; min-height: 36px; padding: 6px 10px; border: 1px solid #cbd5e1;
  border-radius: 8px; background: #ffffff; color: #0f172a; font: inherit; font-size: 0.86rem;
  box-sizing: border-box;
}
.tt-banner-editor-acts { display: flex; align-items: center; gap: 8px; margin-top: 4px; flex-wrap: wrap; }
.tt-slide-overlay,
.tt-hero-slide-content,
.tt-banner-caption {
  padding-inline: 52px;
  box-sizing: border-box;
}
@media (max-width: 767px) {
  .tt-slide-overlay,
  .tt-hero-slide-content,
  .tt-banner-caption {
    padding-inline: 44px;
  }
}
.tt-slide-overlay h2,
.tt-hero-slide-content h2,
.tt-banner-caption h2,
.tt-slide-tri-an h2,
.tt-slide-tri-an .tt-tri-an-heading,
[data-slide-slug="tri-an-cuoi-nam"] h2,
[data-slide-slug="tri-an-cuoi-nam"] .tt-tri-an-heading {
  font-family: 'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
.tt-slide-tri-an .tt-tri-an-heading,
[data-slide-slug="tri-an-cuoi-nam"] .tt-tri-an-heading {
  color: #FFFFFF !important;
}
.tt-slide-tri-an .tt-tri-an-gold-line,
[data-slide-slug="tri-an-cuoi-nam"] .tt-tri-an-gold-line {
  color: #FFE082;
  background: linear-gradient(135deg, #FFF3B0 0%, #FFD54F 38%, #FFF8DC 55%, #F5B041 85%, #FFE082 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 1px 2px rgba(92, 45, 12, 0.45));
  font-weight: 700;
}
.tt-slide-hyatt .tt-slide-overlay,
[data-slide-slug="hyatt-regency-ha-long-bay"] .tt-slide-overlay {
  padding-left: clamp(3.25rem, 6vw, 4.6rem) !important;
}
.tt-slide-hyatt h2,
.tt-slide-hyatt .tt-hyatt-heading,
[data-slide-slug="hyatt-regency-ha-long-bay"] h2,
[data-slide-slug="hyatt-regency-ha-long-bay"] .tt-hyatt-heading {
  color: #FFFFFF !important;
  -webkit-text-fill-color: #FFFFFF !important;
}
.tt-slide-hyatt .tt-hyatt-gold-line,
[data-slide-slug="hyatt-regency-ha-long-bay"] .tt-hyatt-gold-line {
  color: #FFE082;
  background: linear-gradient(135deg, #FFF3B0 0%, #FFD54F 38%, #FFF8DC 55%, #F5B041 85%, #FFE082 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 1px 2px rgba(92, 45, 12, 0.45));
  font-weight: 700;
}
`;

const HYATT_HALONG_SLIDE_RX = /hyatt\s+regency[\s\S]*h[ạa]\s*long|ưu\s*đãi\s*khai\s*trương[\s\S]*hyatt|hyatt[\s\S]*ưu\s*đãi\s*khai\s*trương/iu;

export function classifyHeroSlideHyatt(slideObj) {
  if (!slideObj || typeof slideObj !== 'object') return false;
  const slug = String(slideObj.slug || '').trim().toLowerCase();
  if (slug === 'hyatt-regency-ha-long-bay' || slug === 'uu-dai-khai-truong-hyatt') return true;
  const hay = [slideObj.badge, slideObj.title, slideObj.subtitle].filter(Boolean).join(' ');
  return HYATT_HALONG_SLIDE_RX.test(hay);
}

const SAFE_COLOR_RE = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]{3,40}\))$/i;

export function normalizeBannerText(raw) {
  if (raw === undefined || raw === null) return '';
  const str = String(raw);
  if (!str) return '';
  return typeof str.normalize === 'function' ? str.normalize('NFC') : str;
}

function normalizeElementTextNodesNfc(node) {
  if (!node) return;
  if (node.nodeType === 3 && typeof node.nodeValue === 'string') {
    const nfc = normalizeBannerText(node.nodeValue);
    if (nfc !== node.nodeValue) node.nodeValue = nfc;
    return;
  }
  if (node.childNodes && node.childNodes.length) {
    for (const child of node.childNodes) {
      normalizeElementTextNodesNfc(child);
    }
  } else if (typeof node.textContent === 'string' && node.textContent) {
    const nfc = normalizeBannerText(node.textContent);
    if (nfc !== node.textContent) node.textContent = nfc;
  }
}

export function applyBannerFieldStyle(elNode, styleObj, { allowBg = false } = {}) {
  if (!elNode) return elNode;
  normalizeElementTextNodesNfc(elNode);
  if (!elNode.style || !styleObj || typeof styleObj !== 'object') return elNode;
  const color = String(styleObj.color || '').trim();
  if (color && SAFE_COLOR_RE.test(color)) {
    elNode.style.color = color;
    elNode.style.webkitTextFillColor = color;
  }
  const fontTok = String(styleObj.fontFamily || styleObj.font || '').trim();
  if (fontTok) {
    elNode.style.fontFamily = resolveFontFamilyStack(fontTok);
  }
  if (allowBg) {
    const bg = String(styleObj.bgColor || styleObj.backgroundColor || '').trim();
    if (bg && SAFE_COLOR_RE.test(bg)) {
      elNode.style.backgroundColor = bg;
    }
  }
  return elNode;
}

export function extractVerifiedOpeningInfo(hotel, hotelMediaEntry = null) {
  if (!hotel || typeof hotel !== 'object') return null;
  const hm = hotelMediaEntry && typeof hotelMediaEntry === 'object' ? hotelMediaEntry : {};
  const rawDate = String(hm.openingDate || hotel.openingDate || '').trim();
  const rawYear = hm.openingYear ?? hotel.openingYear;

  if (rawDate) {
    const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(rawDate);
    if (iso) {
      const year = Number(iso[1]);
      if (year >= 2000 && year <= 2040) {
        return {
          year,
          sortKey: `${iso[1]}-${iso[2]}-${iso[3] || '01'}`,
          source: hm.openingDate ? 'admin_override' : 'catalog'
        };
      }
    }
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})$/.exec(rawDate);
    if (dmy) {
      const year = Number(dmy[3]);
      return {
        year,
        sortKey: `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`,
        source: hm.openingDate ? 'admin_override' : 'catalog'
      };
    }
  }

  const yr = Number(rawYear);
  if (Number.isInteger(yr) && yr >= 2000 && yr <= 2040) {
    return {
      year: yr,
      sortKey: `${yr}-01-01`,
      source: hm.openingYear !== undefined && hm.openingYear !== null && hm.openingYear !== '' ? 'admin_override' : 'catalog'
    };
  }
  return null;
}

export function pickVerifiedNewHotelForSlot1({
  hotels = [],
  hotelMedia = {},
  todayIso = todayVnIso(),
  usedHotelIds = new Set()
} = {}) {
  const curYear = Number(String(todayIso || '').slice(0, 4)) || new Date().getUTCFullYear();
  const prevYear = curYear - 1;
  const candidates = [];

  for (const h of (Array.isArray(hotels) ? hotels : [])) {
    if (!h || !h.id || usedHotelIds.has(h.id)) continue;
    const info = extractVerifiedOpeningInfo(h, hotelMedia?.[h.id]);
    if (!info) continue;
    if (info.year !== curYear && info.year !== prevYear) continue;
    const priceEval = computeActiveMinRoomPrice(h, todayIso);
    if (!priceEval || priceEval.status !== 'ACTIVE') continue;
    candidates.push({
      hotel: h,
      yearTier: info.year === curYear ? 2 : 1,
      sortKey: info.sortKey,
      hasRealImg: hasHotelRealImage(h, hotelMedia) ? 1 : 0
    });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    if (b.yearTier !== a.yearTier) return b.yearTier - a.yearTier;
    if (b.sortKey !== a.sortKey) return b.sortKey.localeCompare(a.sortKey);
    if (b.hasRealImg !== a.hasRealImg) return b.hasRealImg - a.hasRealImg;
    return String(a.hotel.hotelName || '').localeCompare(String(b.hotel.hotelName || ''), 'vi');
  });
  return candidates[0].hotel;
}

export function ensureHomeBannerEditStyles(doc = globalThis.document) {
  if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
  ensureFontsLoaded(['be_vietnam_pro'], doc);
  if (doc.getElementById(HOME_BANNER_EDIT_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = HOME_BANNER_EDIT_STYLE_ID;
  st.textContent = HOME_BANNER_EDIT_CSS;
  doc.head.appendChild(st);
}

export function canManageHomeBanners(userOrAuth = null) {
  if (!userOrAuth || typeof userOrAuth !== 'object') return false;
  if (userOrAuth.pendingVerify === true) return false;
  if (userOrAuth.isSuperAdmin === true) return true;
  const perms = userOrAuth.permissions;
  if (perms && typeof perms === 'object') {
    if (perms.design_media === true || perms.deals_stopsales === true) return true;
    if (('design_media' in perms || 'deals_stopsales' in perms) && !perms.design_media && !perms.deals_stopsales) {
      return userOrAuth.staffRole === 'admin' || userOrAuth.staffRole === 'super_admin';
    }
  }
  if (userOrAuth.isAdmin === true) {
    return userOrAuth.staffRole !== 'sales' && userOrAuth.staffRole !== 'ctv';
  }
  return userOrAuth.staffRole === 'super_admin' || userOrAuth.staffRole === 'admin';
}

export function normalizeHomeBannerOrder(rawOrder = []) {
  if (!Array.isArray(rawOrder) || !rawOrder.length) return [...CANONICAL_SLOT_IDS];
  const seen = new Set();
  const out = [];
  for (const id of rawOrder) {
    const clean = String(id || '').trim();
    if (CANONICAL_SLOT_IDS.includes(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  for (const defId of CANONICAL_SLOT_IDS) {
    if (!seen.has(defId)) out.push(defId);
  }
  return out;
}

const makeEl = (doc, tag, text, cls) => {
  const n = doc.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = normalizeBannerText(text);
  if (cls) n.className = cls;
  return n;
};

export function todayVnIso(nowDate = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(nowDate);
  } catch {
    return nowDate.toISOString().slice(0, 10);
  }
}

/**
 * Tier-4 regional WebP fallback selector — guarantees 0% empty pink boxes!
 */
export function resolveRegionalFallbackImage(provinceOrText = '', slotKind = '') {
  const k = normalize(provinceOrText);
  if (/phu quoc|con dao|nha trang|cam ranh|cat ba|ly son|vinh hy|phu yen|binh thuan|mui ne/.test(k)) {
    return FALLBACK_BANNER_IMAGES.island;
  }
  if (/sa pa|sapa|da lat|lam dong|ninh binh|mai chau|moc chau|ha giang|tam dao|ba vi|yen bai|hoa binh|pu luong|mang den/.test(k)) {
    return FALLBACK_BANNER_IMAGES.mountain;
  }
  if (/da nang|hoi an|quang nam|hue|quy nhon|binh dinh|quang binh|phong nha|nghe an|ha tinh|thanh hoa/.test(k)) {
    return FALLBACK_BANNER_IMAGES.central;
  }
  if (/ha noi|ha long|quang ninh|van don|hai phong|vinh phuc|bac ninh|phu tho|hai duong|nam dinh/.test(k)) {
    return FALLBACK_BANNER_IMAGES.north;
  }
  if (/ho chi minh|sai gon|vung tau|ho tram|ba ria|phan thiet|can tho|ben tre|tay ninh|dong nai|binh duong/.test(k)) {
    return FALLBACK_BANNER_IMAGES.south;
  }
  if (slotKind === 'voucher') return FALLBACK_BANNER_IMAGES.luxury;
  if (slotKind === 'commit') return FALLBACK_BANNER_IMAGES.island;
  if (slotKind === 'hot_deal') return FALLBACK_BANNER_IMAGES.central;
  return FALLBACK_BANNER_IMAGES.luxury;
}

/**
 * 4-Tier Image Auto-Fallback:
 *   Tier 1: Explicit slot / deal uploaded image
 *   Tier 2: Hotel media thumbnail / first gallery photo from design.hotelMedia
 *   Tier 3: Catalog hotel.thumbnail or same-province hotel thumbnail
 *   Tier 4: Bundled regional WebP fallback (0% empty placeholder!)
 */
export function resolveBannerImage4Tier({ explicitUrl = '', hotel = null, hotels = [], hotelMedia = {}, provinceHint = '', slotKind = '' } = {}) {
  const tier1 = normalizeMediaUrl(explicitUrl);
  if (tier1) return { url: tier1, tier: 1, fallbackUrl: resolveRegionalFallbackImage(provinceHint || hotel?.province || hotel?.area, slotKind) };

  const hid = hotel?.id || '';
  const hm = hid ? (hotelMedia?.[hid] || {}) : {};
  const tier2 = normalizeMediaUrl(hm.thumbnail) || (Array.isArray(hm.gallery) ? normalizeMediaUrl(hm.gallery[0]) : '');
  if (tier2) return { url: tier2, tier: 2, fallbackUrl: resolveRegionalFallbackImage(provinceHint || hotel?.province || hotel?.area, slotKind) };

  const tier3Self = normalizeMediaUrl(hotel?.thumbnail);
  if (tier3Self) return { url: tier3Self, tier: 3, fallbackUrl: resolveRegionalFallbackImage(provinceHint || hotel?.province || hotel?.area, slotKind) };

  const targetProv = normalize(provinceHint || hotel?.province || '');
  if (targetProv && Array.isArray(hotels)) {
    for (const cand of hotels) {
      if (!cand || cand.id === hid) continue;
      if (normalize(cand.province || '') !== targetProv) continue;
      const candHm = hotelMedia?.[cand.id] || {};
      const candUrl = normalizeMediaUrl(candHm.thumbnail) || normalizeMediaUrl(cand.thumbnail);
      if (candUrl) {
        return { url: candUrl, tier: 3, fallbackUrl: resolveRegionalFallbackImage(provinceHint || hotel?.province || hotel?.area, slotKind) };
      }
    }
  }

  const tier4 = resolveRegionalFallbackImage(provinceHint || hotel?.province || hotel?.area || hotel?.hotelName, slotKind);
  return { url: tier4, tier: 4, fallbackUrl: FALLBACK_BANNER_IMAGES.luxury };
}

export function isSlotManualActive(slot, todayIso = todayVnIso()) {
  if (!slot || slot.mode !== 'manual') return false;
  const exp = String(slot.expiresAt || '').trim();
  if (exp && /^\d{4}-\d{2}-\d{2}/.test(exp)) {
    const expDate = exp.slice(0, 10);
    if (todayIso > expDate) return false;
  }
  return Boolean(String(slot.title || '').trim() || String(slot.imageUrl || '').trim() || String(slot.hotelId || '').trim());
}

export function mergeBannerSlotConfigs(savedSlots = []) {
  const byId = new Map();
  for (const s of (Array.isArray(savedSlots) ? savedSlots : [])) {
    if (s && s.id) byId.set(s.id, s);
  }
  return DEFAULT_HOME_BANNER_SLOTS.map((def) => {
    const custom = byId.get(def.id) || {};
    return {
      ...def,
      ...custom,
      id: def.id,
      slotKind: def.slotKind,
      label: def.label,
      defaultBadge: def.defaultBadge,
      mode: custom.mode === 'manual' ? 'manual' : 'auto'
    };
  });
}

function hasHotelRealImage(h, hotelMedia) {
  const hm = hotelMedia?.[h.id] || {};
  return Boolean(normalizeMediaUrl(hm.thumbnail) || normalizeMediaUrl(hm.gallery?.[0]) || normalizeMediaUrl(h.thumbnail));
}

function buildAutoSubtitle(hotel, todayIso) {
  if (!hotel) return 'Cập nhật liên tục trên Cổng CTV Times Travel';
  const parts = [];
  if (hotel.province) parts.push(hotel.province);
  if (hotel.stars) parts.push(`${hotel.stars}★`);
  const evalP = computeActiveMinRoomPrice(hotel, todayIso);
  if (evalP.status === 'ACTIVE' && Number.isSafeInteger(evalP.amount)) {
    parts.push(`từ ${formatPrice(evalP.amount)}/đêm`);
  }
  return parts.join(' · ') || 'Bảng giá CTV cập nhật mới nhất';
}

function resolveAutoDealKey(deal) {
  if (!deal || typeof deal !== 'object') return '';
  if (deal.id) return String(deal.id).trim();
  if (deal.hotelId) return String(deal.hotelId).trim();
  const normT = normalize(deal.title || '');
  return normT ? `deal:${normT}` : '';
}

function resolveAutoBonusKey(bonus) {
  if (!bonus || typeof bonus !== 'object') return '';
  if (bonus.id) return String(bonus.id).trim();
  if (bonus.hotelId) return String(bonus.hotelId).trim();
  const normT = normalize(bonus.title || '');
  return normT ? `bonus:${normT}` : '';
}

/**
 * Smart deletion helper for Cluster 1 (6 Hybrid Home Banners):
 * - Manual card -> reverts slot back to auto mode.
 * - Auto card -> records the currently displayed entity ID into homeBannerExcludedIds so resolveHomeBanners
 *   excludes it and automatically fills the next eligible hotel/program while keeping 6 cards.
 */
export function applySmartDeleteHomeBannerSlot({
  slotId,
  resolvedBanner = null,
  draftHomeBanners = [],
  draftExcludedIds = []
} = {}) {
  const merged = mergeBannerSlotConfigs(draftHomeBanners);
  const nextExcluded = [...new Set((Array.isArray(draftExcludedIds) ? draftExcludedIds : []).map((x) => String(x || '').trim()).filter(Boolean))];
  const idx = merged.findIndex((s) => s.id === slotId);
  if (idx < 0) {
    return { homeBanners: merged, homeBannerExcludedIds: nextExcluded, action: 'noop' };
  }
  const slot = merged[idx];
  const isManual = resolvedBanner ? resolvedBanner.effectiveMode === 'manual' : slot.mode === 'manual';
  if (isManual) {
    const def = DEFAULT_HOME_BANNER_SLOTS.find((d) => d.id === slotId) || slot;
    merged[idx] = {
      ...def,
      mode: 'auto',
      expiresAt: '',
      title: '',
      subtitle: '',
      badge: '',
      imageUrl: '',
      hotelId: '',
      linkUrl: ''
    };
    return { homeBanners: merged, homeBannerExcludedIds: nextExcluded, action: 'reverted_to_auto' };
  }

  const candidates = [
    resolvedBanner?.autoEntityId,
    resolvedBanner?.hotelId
  ].map((x) => String(x || '').trim()).filter(Boolean);
  for (const cid of candidates) {
    if (!nextExcluded.includes(cid)) {
      nextExcluded.push(cid);
    }
  }
  return { homeBanners: merged, homeBannerExcludedIds: nextExcluded, action: 'excluded_auto' };
}

/**
 * Resolves all 6 Hybrid Banner Slots deterministically (pure function — unit-testable!).
 * When homeBannerOrder / excludedAutoIds are omitted, preserves 100% default 6-slot order
 * ['new_1', 'new_2', 'commit_1', 'commit_2', 'voucher_1', 'hot_1'].
 */
export function resolveHomeBanners({
  hotels = [],
  siteContent = {},
  todayIso = todayVnIso(),
  homeBannerOrder = null,
  excludedAutoIds = null
} = {}) {
  const design = siteContent?.design || {};
  const hotelMedia = design.hotelMedia || {};

  const rawOrder = Array.isArray(homeBannerOrder)
    ? homeBannerOrder
    : (Array.isArray(design.homeBannerOrder) ? design.homeBannerOrder : []);
  const rawExcluded = Array.isArray(excludedAutoIds)
    ? excludedAutoIds
    : (Array.isArray(design.homeBannerExcludedIds)
      ? design.homeBannerExcludedIds
      : (Array.isArray(design.excludedAutoIds) ? design.excludedAutoIds : []));

  const excludedSet = new Set(rawExcluded.map((x) => String(x || '').trim()).filter(Boolean));
  const isExcluded = (rawId, prefix = '') => {
    const id = String(rawId || '').trim();
    if (!id) return false;
    if (excludedSet.has(id)) return true;
    if (prefix && excludedSet.has(`${prefix}:${id}`)) return true;
    return false;
  };

  const baseConfigs = mergeBannerSlotConfigs(design.homeBanners);
  const configById = new Map(baseConfigs.map((c) => [c.id, c]));
  const orderedIds = rawOrder.length ? normalizeHomeBannerOrder(rawOrder) : CANONICAL_SLOT_IDS;
  const slotConfigs = orderedIds.map((id) => configById.get(id)).filter(Boolean);

  const hotelById = new Map(hotels.map((h) => [h.id, h]));
  const eligibleHotels = hotels.filter((h) => h && !isExcluded(h.id, 'hotel'));

  const deals = (siteContent?.deals || []).filter((d) => {
    if (!d || d.active === false || d.kind === 'STOP_SALES') return false;
    const dKey = resolveAutoDealKey(d);
    if (dKey && isExcluded(dKey, 'deal')) return false;
    if (d.id && isExcluded(d.id, 'deal')) return false;
    if (!d.id && d.hotelId && isExcluded(d.hotelId, 'hotel')) return false;
    return true;
  });

  const pushBonuses = (siteContent?.incentives?.pushBonuses || []).filter((b) => {
    if (!b || b.active === false) return false;
    const bKey = resolveAutoBonusKey(b);
    if (bKey && isExcluded(bKey, 'bonus')) return false;
    if (b.id && isExcluded(b.id, 'bonus')) return false;
    if (!b.id && b.hotelId && isExcluded(b.hotelId, 'hotel')) return false;
    return true;
  });

  // Pre-sorted auto pools (prioritize hotels with real images, then newest/special)
  const newPool = [...eligibleHotels].sort((a, b) => {
    const aNew = hotelMedia[a.id]?.isNew ? 1 : 0;
    const bNew = hotelMedia[b.id]?.isNew ? 1 : 0;
    if (bNew !== aNew) return bNew - aNew;
    const aImg = hasHotelRealImage(a, hotelMedia) ? 1 : 0;
    const bImg = hasHotelRealImage(b, hotelMedia) ? 1 : 0;
    if (bImg !== aImg) return bImg - aImg;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  const commitPool = eligibleHotels
    .filter((h) => (h.specialTypes || []).includes('commit') || hotelMedia[h.id]?.bestSeller)
    .sort((a, b) => {
      const aC = (a.specialTypes || []).includes('commit') ? 1 : 0;
      const bC = (b.specialTypes || []).includes('commit') ? 1 : 0;
      if (bC !== aC) return bC - aC;
      const aImg = hasHotelRealImage(a, hotelMedia) ? 1 : 0;
      const bImg = hasHotelRealImage(b, hotelMedia) ? 1 : 0;
      if (bImg !== aImg) return bImg - aImg;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });

  const voucherPool = eligibleHotels
    .filter((h) => (h.specialTypes || []).some((k) => k === 'voucher' || k === 'top_account'))
    .sort((a, b) => (hasHotelRealImage(b, hotelMedia) ? 1 : 0) - (hasHotelRealImage(a, hotelMedia) ? 1 : 0));

  const usedHotelIds = new Set();
  // Reserve manually pinned active hotels first so auto slots don't duplicate them
  for (const cfg of slotConfigs) {
    if (isSlotManualActive(cfg, todayIso) && cfg.hotelId && hotelById.has(cfg.hotelId)) {
      usedHotelIds.add(cfg.hotelId);
    }
  }

  const pickNextFrom = (pool, fallbackPool = newPool) => {
    for (const h of pool) {
      if (h && !usedHotelIds.has(h.id)) {
        usedHotelIds.add(h.id);
        return h;
      }
    }
    for (const h of fallbackPool) {
      if (h && !usedHotelIds.has(h.id)) {
        usedHotelIds.add(h.id);
        return h;
      }
    }
    return eligibleHotels[0] || null;
  };

  return slotConfigs.map((cfg) => {
    const manualActive = isSlotManualActive(cfg, todayIso);
    const expiredManual = cfg.mode === 'manual' && !manualActive && Boolean(cfg.expiresAt);

    if (manualActive) {
      const linkedHotel = cfg.hotelId ? hotelById.get(cfg.hotelId) || null : null;
      const img = resolveBannerImage4Tier({
        explicitUrl: cfg.imageUrl,
        hotel: linkedHotel,
        hotels,
        hotelMedia,
        provinceHint: linkedHotel?.province || cfg.title,
        slotKind: cfg.slotKind
      });
      return {
        id: cfg.id,
        slotKind: cfg.slotKind,
        label: cfg.label,
        effectiveMode: 'manual',
        configuredMode: 'manual',
        expiredManual: false,
        expiresAt: cfg.expiresAt || '',
        badge: normalizeBannerText(cfg.badge || cfg.defaultBadge),
        title: normalizeBannerText(cfg.title || linkedHotel?.hotelName || cfg.label),
        subtitle: normalizeBannerText(cfg.subtitle || buildAutoSubtitle(linkedHotel, todayIso)),
        ctaText: normalizeBannerText(cfg.ctaText || 'Xem bảng giá'),
        hotelId: linkedHotel?.id || (cfg.hotelId ? String(cfg.hotelId) : ''),
        autoEntityId: '',
        linkUrl: cfg.linkUrl || '',
        targetTab: '',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl,
        fieldStyles: cfg.fieldStyles && typeof cfg.fieldStyles === 'object' ? cfg.fieldStyles : null
      };
    }

    // Auto mode (or expired manual auto-reverted!)
    if (cfg.slotKind === 'new_hotel') {
      let h = null;
      if (cfg.id === 'new_1') {
        const verifiedNew = pickVerifiedNewHotelForSlot1({
          hotels: eligibleHotels,
          hotelMedia,
          todayIso,
          usedHotelIds
        });
        if (verifiedNew) {
          usedHotelIds.add(verifiedNew.id);
          h = verifiedNew;
        }
      }
      if (!h) h = pickNextFrom(newPool);
      const img = resolveBannerImage4Tier({ hotel: h, hotels, hotelMedia, slotKind: 'new_hotel' });
      return {
        id: cfg.id,
        slotKind: cfg.slotKind,
        label: cfg.label,
        effectiveMode: 'auto',
        configuredMode: cfg.mode,
        expiredManual,
        expiresAt: cfg.expiresAt || '',
        badge: normalizeBannerText(cfg.defaultBadge),
        title: normalizeBannerText(h?.hotelName || 'Khách sạn mới cập nhật'),
        subtitle: normalizeBannerText(buildAutoSubtitle(h, todayIso)),
        ctaText: normalizeBannerText('Xem bảng giá'),
        hotelId: h?.id || '',
        autoEntityId: h?.id || '',
        linkUrl: '',
        targetTab: h ? '' : 'hotels',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl,
        fieldStyles: cfg.fieldStyles && typeof cfg.fieldStyles === 'object' ? cfg.fieldStyles : null
      };
    }

    if (cfg.slotKind === 'commit') {
      const h = pickNextFrom(commitPool);
      const img = resolveBannerImage4Tier({ hotel: h, hotels, hotelMedia, slotKind: 'commit' });
      return {
        id: cfg.id,
        slotKind: cfg.slotKind,
        label: cfg.label,
        effectiveMode: 'auto',
        configuredMode: cfg.mode,
        expiredManual,
        expiresAt: cfg.expiresAt || '',
        badge: normalizeBannerText(cfg.defaultBadge),
        title: normalizeBannerText(h?.hotelName || 'Quỹ phòng Commit giá tốt'),
        subtitle: normalizeBannerText(buildAutoSubtitle(h, todayIso)),
        ctaText: normalizeBannerText('Xem quỹ giá'),
        hotelId: h?.id || '',
        autoEntityId: h?.id || '',
        linkUrl: '',
        targetTab: h ? '' : 'voucher',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl,
        fieldStyles: cfg.fieldStyles && typeof cfg.fieldStyles === 'object' ? cfg.fieldStyles : null
      };
    }

    if (cfg.slotKind === 'voucher') {
      const bonus = pushBonuses[0] || null;
      const bonusHotelCandidate = bonus?.hotelId ? hotelById.get(bonus.hotelId) || null : null;
      const bonusHotel = bonusHotelCandidate && !isExcluded(bonusHotelCandidate.id, 'hotel') ? bonusHotelCandidate : null;
      const h = bonusHotel || pickNextFrom(voucherPool, commitPool);
      const img = resolveBannerImage4Tier({ hotel: h, hotels, hotelMedia, slotKind: 'voucher' });
      return {
        id: cfg.id,
        slotKind: cfg.slotKind,
        label: cfg.label,
        effectiveMode: 'auto',
        configuredMode: cfg.mode,
        expiredManual,
        expiresAt: cfg.expiresAt || '',
        badge: normalizeBannerText(cfg.defaultBadge),
        title: normalizeBannerText(bonus?.title || (h ? `Voucher · ${h.hotelName}` : 'Chương trình Thưởng & Tri ân CTV')),
        subtitle: normalizeBannerText(bonus?.reward || (h ? buildAutoSubtitle(h, todayIso) : 'Tích lũy mốc đêm nhận thưởng trực tiếp từ Times Travel')),
        ctaText: normalizeBannerText(bonus || h ? 'Xem ưu đãi' : 'Mở Góc CTV'),
        hotelId: h?.id || '',
        autoEntityId: resolveAutoBonusKey(bonus) || h?.id || '',
        linkUrl: '',
        targetTab: h ? '' : 'voucher',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl,
        fieldStyles: cfg.fieldStyles && typeof cfg.fieldStyles === 'object' ? cfg.fieldStyles : null
      };
    }

    // hot_deal
    const deal = deals[0] || null;
    const linkedDealHotel = deal?.hotelId ? hotelById.get(deal.hotelId) || null : null;
    const validLinkedDealHotel = linkedDealHotel && !isExcluded(linkedDealHotel.id, 'hotel') ? linkedDealHotel : null;
    const dealHotel = deal ? validLinkedDealHotel : pickNextFrom(newPool);
    const img = resolveBannerImage4Tier({
      explicitUrl: deal?.imageUrl || '',
      hotel: dealHotel,
      hotels,
      hotelMedia,
      provinceHint: deal?.title || dealHotel?.province || '',
      slotKind: 'hot_deal'
    });
    return {
      id: cfg.id,
      slotKind: cfg.slotKind,
      label: cfg.label,
      effectiveMode: 'auto',
      configuredMode: cfg.mode,
      expiredManual,
      expiresAt: cfg.expiresAt || '',
      badge: normalizeBannerText(deal?.badge || cfg.defaultBadge),
      title: normalizeBannerText(deal?.title || dealHotel?.hotelName || 'Ưu đãi nổi bật trong tuần'),
      subtitle: normalizeBannerText(deal?.summary || buildAutoSubtitle(dealHotel, todayIso)),
      ctaText: normalizeBannerText('Xem ưu đãi'),
      hotelId: dealHotel?.id || '',
      autoEntityId: resolveAutoDealKey(deal) || dealHotel?.id || '',
      linkUrl: '',
      targetTab: dealHotel ? '' : 'hotels',
      imageUrl: img.url,
      imageTier: img.tier,
      fallbackUrl: img.fallbackUrl,
      fieldStyles: cfg.fieldStyles && typeof cfg.fieldStyles === 'object' ? cfg.fieldStyles : null
    };
  });
}

export function renderHomeBannerGrid({
  hotels = [],
  siteContent = {},
  onSelectHotel,
  onSelectTab,
  onOpenCtvHub,
  canEdit = null,
  user = null,
  catalog = null,
  getAdminToken = null,
  onSaveHomeBanners = null,
  onAfterDomUpdate = null,
  doc = null
} = {}) {
  const d = doc || globalThis.document;
  ensureHomeBannerEditStyles(d);

  const allowEdit = typeof canEdit === 'function'
    ? Boolean(canEdit())
    : (typeof canEdit === 'boolean' ? canEdit : canManageHomeBanners(user));

  let committedDesign = siteContent?.design || {};
  const editState = {
    isEditing: false,
    saving: false,
    statusMsg: '',
    draftHomeBanners: [],
    draftOrder: [],
    draftExcludedIds: [],
    editingSlotId: null,
    pendingFormValues: null,
    confirmDeleteSlotId: null
  };

  let activeSortable = null;
  let activePicker = null;

  const cleanupInteractive = () => {
    if (activeSortable) {
      try { activeSortable.destroy?.(); } catch (_) {}
      activeSortable = null;
    }
    if (activePicker) {
      try { activePicker.destroy?.(); } catch (_) {}
      activePicker = null;
    }
  };

  const sec = makeEl(d, 'section', undefined, 'tt-hybrid-banners-sec');
  sec.setAttribute('data-tt-banner-grid', '6');
  sec.setAttribute('data-tt-after-deal-hot', DEAL_HOT_MOUNT_ANCHOR_BEFORE_GRID);

  const flushOpenCardForm = () => {
    if (!editState.editingSlotId || !editState.pendingFormValues) return;
    const targetId = editState.editingSlotId;
    const vals = editState.pendingFormValues;
    editState.draftHomeBanners = mergeBannerSlotConfigs(editState.draftHomeBanners).map((slot) => {
      if (slot.id !== targetId) return slot;
      return {
        ...slot,
        mode: 'manual',
        title: String(vals.title || '').trim(),
        badge: String(vals.badge || '').trim(),
        subtitle: String(vals.subtitle || '').trim(),
        imageUrl: String(vals.imageUrl || '').trim(),
        hotelId: String(vals.hotelId || '').trim()
      };
    });
  };

  const enterEditMode = () => {
    editState.isEditing = true;
    editState.saving = false;
    editState.statusMsg = '';
    editState.draftHomeBanners = structuredClone(mergeBannerSlotConfigs(committedDesign.homeBanners));
    editState.draftOrder = [...normalizeHomeBannerOrder(committedDesign.homeBannerOrder)];
    editState.draftExcludedIds = [
      ...(Array.isArray(committedDesign.homeBannerExcludedIds) ? committedDesign.homeBannerExcludedIds : [])
    ].map((x) => String(x || '').trim()).filter(Boolean);
    editState.editingSlotId = null;
    editState.pendingFormValues = null;
    editState.confirmDeleteSlotId = null;
    renderSectionContent();
  };

  const cancelEditMode = () => {
    cleanupInteractive();
    editState.isEditing = false;
    editState.saving = false;
    editState.statusMsg = '';
    editState.draftHomeBanners = [];
    editState.draftOrder = [];
    editState.draftExcludedIds = [];
    editState.editingSlotId = null;
    editState.pendingFormValues = null;
    editState.confirmDeleteSlotId = null;
    renderSectionContent();
  };

  const saveEditMode = async () => {
    if (editState.saving) return;
    flushOpenCardForm();
    editState.saving = true;
    editState.statusMsg = 'Đang lưu thay đổi...';
    renderSectionContent();

    const patchPayload = {
      homeBanners: mergeBannerSlotConfigs(editState.draftHomeBanners),
      homeBannerOrder: normalizeHomeBannerOrder(editState.draftOrder),
      homeBannerExcludedIds: [...new Set(editState.draftExcludedIds.map((x) => String(x || '').trim()).filter(Boolean))]
    };

    try {
      if (typeof onSaveHomeBanners === 'function') {
        await onSaveHomeBanners(patchPayload);
      } else if (catalog && typeof catalog.patchDesignSection === 'function') {
        const tok = typeof getAdminToken === 'function' ? await getAdminToken() : null;
        await catalog.patchDesignSection(patchPayload, null, tok);
      }
      committedDesign = {
        ...committedDesign,
        ...patchPayload
      };
      if (siteContent && typeof siteContent === 'object') {
        siteContent.design = committedDesign;
      }
      cleanupInteractive();
      editState.isEditing = false;
      editState.saving = false;
      editState.statusMsg = '';
      editState.editingSlotId = null;
      editState.pendingFormValues = null;
      editState.confirmDeleteSlotId = null;
      renderSectionContent();
    } catch (err) {
      editState.saving = false;
      editState.statusMsg = 'Chưa lưu được: ' + (err?.message || 'Vui lòng thử lại');
      renderSectionContent();
    }
  };

  const moveSlotInDraft = (slotId, delta) => {
    flushOpenCardForm();
    const order = [...normalizeHomeBannerOrder(editState.draftOrder)];
    const curIdx = order.indexOf(slotId);
    if (curIdx < 0) return;
    const nextIdx = curIdx + delta;
    if (nextIdx < 0 || nextIdx >= order.length) return;
    const [moved] = order.splice(curIdx, 1);
    order.splice(nextIdx, 0, moved);
    editState.draftOrder = order;
    renderSectionContent();
  };

  const executeDeleteSlot = (banner) => {
    const res = applySmartDeleteHomeBannerSlot({
      slotId: banner.id,
      resolvedBanner: banner,
      draftHomeBanners: editState.draftHomeBanners,
      draftExcludedIds: editState.draftExcludedIds
    });
    editState.draftHomeBanners = res.homeBanners;
    editState.draftExcludedIds = res.homeBannerExcludedIds;
    if (editState.editingSlotId === banner.id) {
      editState.editingSlotId = null;
      editState.pendingFormValues = null;
    }
    editState.confirmDeleteSlotId = null;
    renderSectionContent();
  };

  const requestDeleteSlot = (banner) => {
    const win = d.defaultView || globalThis.window;
    const confirmMsg = banner.effectiveMode === 'manual'
      ? `Xóa nội dung ghim thủ công của thẻ "${banner.title}" và chuyển về tự động điền khách sạn kế tiếp?`
      : `Xóa "${banner.title}" khỏi cụm 6 thẻ nổi bật và tự động điền khách sạn/ưu đãi kế tiếp?`;
    if (win && typeof win.confirm === 'function') {
      if (!win.confirm(confirmMsg)) return;
      executeDeleteSlot(banner);
      return;
    }
    editState.confirmDeleteSlotId = banner.id;
    renderSectionContent();
  };

  const renderSectionContent = () => {
    cleanupInteractive();
    sec.replaceChildren();
    sec.classList.toggle('is-banner-cluster-editing', editState.isEditing);

    const effectiveSiteContent = editState.isEditing
      ? {
        ...siteContent,
        design: {
          ...committedDesign,
          homeBanners: editState.draftHomeBanners,
          homeBannerOrder: editState.draftOrder,
          homeBannerExcludedIds: editState.draftExcludedIds
        }
      }
      : { ...siteContent, design: committedDesign };

    ensureFontsLoaded(['be_vietnam_pro', ...collectDesignFontTokens(effectiveSiteContent.design)], d);
    const banners = resolveHomeBanners({
      hotels,
      siteContent: effectiveSiteContent,
      homeBannerOrder: editState.isEditing ? editState.draftOrder : committedDesign.homeBannerOrder,
      excludedAutoIds: editState.isEditing ? editState.draftExcludedIds : committedDesign.homeBannerExcludedIds
    });

    const head = makeEl(d, 'div', undefined, 'tt-hb-head');
    head.append(makeEl(d, 'h2', HOME_BANNER_HEADING));

    if (allowEdit && !editState.isEditing) {
      const editBtn = makeEl(d, 'button', 'Chỉnh sửa', 'action soft tt-banner-edit-toggle');
      editBtn.type = 'button';
      editBtn.setAttribute('data-banner-ctrl', '1');
      editBtn.setAttribute('data-banner-action', 'enter-edit');
      editBtn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        enterEditMode();
      };
      head.append(editBtn);
    }
    sec.append(head);

    if (allowEdit && editState.isEditing) {
      const draftBar = makeEl(d, 'div', undefined, 'tt-banner-draft-bar');
      draftBar.setAttribute('data-banner-ctrl', '1');
      const hint = makeEl(d, 'span', 'Chế độ chỉnh sửa cụm 6 thẻ: Kéo thả đổi vị trí, Sửa hoặc Xóa thẻ (chỉ ghi lên hệ thống khi bấm Lưu).');
      const acts = makeEl(d, 'div', undefined, 'tt-banner-draft-acts');

      if (editState.statusMsg) {
        acts.append(makeEl(d, 'span', editState.statusMsg, 'tt-banner-draft-status'));
      }

      const saveBtn = makeEl(d, 'button', editState.saving ? 'Đang lưu...' : 'Lưu', 'action p4primary');
      saveBtn.type = 'button';
      saveBtn.disabled = editState.saving;
      saveBtn.setAttribute('data-banner-ctrl', '1');
      saveBtn.setAttribute('data-banner-action', 'save-draft');
      saveBtn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        saveEditMode();
      };

      const cancelBtn = makeEl(d, 'button', 'Hủy', 'action soft');
      cancelBtn.type = 'button';
      cancelBtn.disabled = editState.saving;
      cancelBtn.setAttribute('data-banner-ctrl', '1');
      cancelBtn.setAttribute('data-banner-action', 'cancel-draft');
      cancelBtn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        cancelEditMode();
      };

      acts.append(saveBtn, cancelBtn);
      draftBar.append(hint, acts);
      sec.append(draftBar);
    }

    const slotCfgMap = new Map(
      mergeBannerSlotConfigs(editState.isEditing ? editState.draftHomeBanners : committedDesign.homeBanners).map((s) => [s.id, s])
    );

    const grid = makeEl(d, 'div', undefined, 'tt-hb-grid');
    banners.forEach((b, idx) => {
      const isFormOpen = editState.isEditing && editState.editingSlotId === b.id;
      const cardCls = `tt-hb-card tt-hb-kind-${b.slotKind}`
        + (editState.isEditing ? ' is-banner-editing' : '')
        + (isFormOpen ? ' is-form-open' : '');
      const card = makeEl(d, 'article', undefined, cardCls);
      card.setAttribute('data-tt-banner-slot', b.id);
      card.setAttribute('data-tt-banner-mode', b.effectiveMode);
      if (b.hotelId) card.setAttribute('data-tt-banner-hotel', b.hotelId);

      if (editState.isEditing) {
        const ctrls = makeEl(d, 'div', undefined, 'tt-banner-card-ctrls');
        ctrls.setAttribute('data-banner-ctrl', '1');
        ctrls.onclick = (ev) => ev.stopPropagation();

        const leftCtrls = makeEl(d, 'div', undefined, 'tt-banner-card-ctrls-left');
        const dragBtn = makeEl(d, 'button', '::', 'tt-drag-handle');
        dragBtn.type = 'button';
        dragBtn.setAttribute('data-banner-ctrl', '1');
        dragBtn.setAttribute('aria-label', 'Kéo thả đổi vị trí thẻ');
        dragBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); };

        const prevBtn = makeEl(d, 'button', 'Trước', 'tt-banner-ctrl-btn');
        prevBtn.type = 'button';
        prevBtn.disabled = idx === 0;
        prevBtn.setAttribute('data-banner-ctrl', '1');
        prevBtn.setAttribute('data-banner-action', 'move-prev');
        prevBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); moveSlotInDraft(b.id, -1); };

        const nextBtn = makeEl(d, 'button', 'Sau', 'tt-banner-ctrl-btn');
        nextBtn.type = 'button';
        nextBtn.disabled = idx === banners.length - 1;
        nextBtn.setAttribute('data-banner-ctrl', '1');
        nextBtn.setAttribute('data-banner-action', 'move-next');
        nextBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); moveSlotInDraft(b.id, 1); };

        leftCtrls.append(dragBtn, prevBtn, nextBtn);

        const rightCtrls = makeEl(d, 'div', undefined, 'tt-banner-card-ctrls-right');
        const editCardBtn = makeEl(d, 'button', 'Sửa', 'tt-banner-ctrl-btn is-edit');
        editCardBtn.type = 'button';
        editCardBtn.setAttribute('data-banner-ctrl', '1');
        editCardBtn.setAttribute('data-banner-action', 'edit-card');
        editCardBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          flushOpenCardForm();
          if (editState.editingSlotId === b.id) {
            editState.editingSlotId = null;
            editState.pendingFormValues = null;
          } else {
            const rawCfg = slotCfgMap.get(b.id) || {};
            editState.editingSlotId = b.id;
            editState.confirmDeleteSlotId = null;
            editState.pendingFormValues = {
              title: rawCfg.mode === 'manual' && rawCfg.title ? rawCfg.title : b.title,
              badge: rawCfg.mode === 'manual' && rawCfg.badge ? rawCfg.badge : b.badge,
              subtitle: rawCfg.mode === 'manual' && rawCfg.subtitle ? rawCfg.subtitle : b.subtitle,
              imageUrl: rawCfg.mode === 'manual' && rawCfg.imageUrl ? rawCfg.imageUrl : '',
              hotelId: rawCfg.mode === 'manual' ? (rawCfg.hotelId || '') : (b.hotelId || '')
            };
          }
          renderSectionContent();
        };

        const delCardBtn = makeEl(d, 'button', 'Xóa', 'tt-banner-ctrl-btn is-delete');
        delCardBtn.type = 'button';
        delCardBtn.setAttribute('data-banner-ctrl', '1');
        delCardBtn.setAttribute('data-banner-action', 'delete-card');
        delCardBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          requestDeleteSlot(b);
        };

        rightCtrls.append(editCardBtn, delCardBtn);
        ctrls.append(leftCtrls, rightCtrls);
        card.append(ctrls);
      }

      const media = makeEl(d, 'div', undefined, 'tt-hb-media');
      const img = makeEl(d, 'img', undefined, 'tt-hb-img');
      img.src = b.imageUrl;
      img.alt = b.title;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = () => {
        if (img.dataset.fbApplied) return;
        img.dataset.fbApplied = '1';
        img.src = b.fallbackUrl || FALLBACK_BANNER_IMAGES.luxury;
      };
      media.append(img);

      const badgeRow = makeEl(d, 'div', undefined, 'tt-hb-badges');
      const badgeEl = makeEl(d, 'span', b.badge, 'tt-hb-badge');
      applyBannerFieldStyle(badgeEl, b.fieldStyles?.badge, { allowBg: true });
      badgeRow.append(badgeEl);
      if (b.effectiveMode === 'manual') {
        badgeRow.append(makeEl(d, 'span', 'Ghim', 'tt-hb-pin-tag'));
      }
      media.append(badgeRow);

      const body = makeEl(d, 'div', undefined, 'tt-hb-body');
      const titleEl = makeEl(d, 'h3', b.title, 'tt-hb-title');
      applyBannerFieldStyle(titleEl, b.fieldStyles?.title);
      body.append(titleEl);
      if (b.subtitle) {
        const descEl = makeEl(d, 'p', b.subtitle, 'tt-hb-desc');
        applyBannerFieldStyle(descEl, b.fieldStyles?.subtitle);
        body.append(descEl);
      }

      const cta = makeEl(d, 'span', `${b.ctaText} →`, 'tt-hb-cta');
      applyBannerFieldStyle(cta, b.fieldStyles?.ctaText || b.fieldStyles?.cta);
      body.append(cta);

      card.append(media, body);

      if (editState.isEditing && editState.confirmDeleteSlotId === b.id) {
        const confirmBox = makeEl(d, 'div', undefined, 'tt-banner-inline-confirm');
        confirmBox.setAttribute('data-banner-ctrl', '1');
        confirmBox.setAttribute('data-banner-confirm', b.id);
        confirmBox.onclick = (ev) => ev.stopPropagation();
        confirmBox.append(makeEl(
          d,
          'span',
          b.effectiveMode === 'manual'
            ? `Xác nhận bỏ ghim thẻ "${b.title}" và chuyển về tự động?`
            : `Xác nhận xóa "${b.title}" và tự động điền khách sạn/ưu đãi kế tiếp?`
        ));
        const cActs = makeEl(d, 'div', undefined, 'tt-banner-inline-confirm-acts');
        const yesBtn = makeEl(d, 'button', 'Xác nhận xóa', 'action p4primary');
        yesBtn.type = 'button';
        yesBtn.setAttribute('data-banner-ctrl', '1');
        yesBtn.setAttribute('data-banner-action', 'confirm-delete');
        yesBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          executeDeleteSlot(b);
        };
        const noBtn = makeEl(d, 'button', 'Giữ lại', 'action soft');
        noBtn.type = 'button';
        noBtn.setAttribute('data-banner-ctrl', '1');
        noBtn.setAttribute('data-banner-action', 'cancel-delete');
        noBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          editState.confirmDeleteSlotId = null;
          renderSectionContent();
        };
        cActs.append(yesBtn, noBtn);
        confirmBox.append(cActs);
        card.append(confirmBox);
      }

      if (isFormOpen && editState.pendingFormValues) {
        const formBox = makeEl(d, 'div', undefined, 'tt-banner-inline-editor');
        formBox.setAttribute('data-banner-ctrl', '1');
        formBox.setAttribute('data-editing-slot', b.id);
        formBox.onclick = (ev) => ev.stopPropagation();

        const mkField = (labelTxt, fieldKey, placeholder = '') => {
          const wrap = makeEl(d, 'label', undefined, 'tt-banner-field');
          wrap.append(makeEl(d, 'span', labelTxt));
          const inp = d.createElement('input');
          inp.type = 'text';
          inp.name = fieldKey;
          inp.setAttribute('data-banner-ctrl', '1');
          inp.setAttribute('data-banner-field', fieldKey);
          inp.placeholder = placeholder;
          inp.value = String(editState.pendingFormValues[fieldKey] || '');
          inp.addEventListener('input', () => {
            if (editState.pendingFormValues) {
              editState.pendingFormValues[fieldKey] = inp.value;
            }
          });
          wrap.append(inp);
          return { wrap, inp };
        };

        const fTitle = mkField('Tiêu đề thẻ', 'title', 'Nhập tiêu đề hiển thị...');
        const fBadge = mkField('Nhãn góc trên', 'badge', b.badge || 'KHÁCH SẠN MỚI');
        const fSub = mkField('Mô tả ngắn', 'subtitle', 'Tỉnh thành · Hạng sao · Giá từ...');
        const fImg = mkField('URL ảnh (tùy chọn)', 'imageUrl', 'https://... (để trống tự lấy ảnh khách sạn)');

        const pickerField = makeEl(d, 'div', undefined, 'tt-banner-field');
        pickerField.append(makeEl(d, 'span', 'Khách sạn gắn kết'));
        const pickerHost = makeEl(d, 'div', undefined, 'tt-banner-picker-host');
        pickerHost.setAttribute('data-banner-ctrl', '1');
        pickerField.append(pickerHost);

        activePicker = mountHotelSearchPicker(pickerHost, {
          hotels,
          value: editState.pendingFormValues.hotelId || '',
          emptyLabel: 'Không gắn khách sạn',
          onChange: (nextHotelId, hotelObj) => {
            if (!editState.pendingFormValues) return;
            editState.pendingFormValues.hotelId = nextHotelId || '';
            if (hotelObj && !String(editState.pendingFormValues.title || '').trim()) {
              editState.pendingFormValues.title = hotelObj.hotelName || '';
              fTitle.inp.value = editState.pendingFormValues.title;
            }
          }
        });

        const fActs = makeEl(d, 'div', undefined, 'tt-banner-editor-acts');
        const applyBtn = makeEl(d, 'button', 'Áp dụng vào nháp', 'action p4primary');
        applyBtn.type = 'button';
        applyBtn.setAttribute('data-banner-ctrl', '1');
        applyBtn.setAttribute('data-banner-action', 'apply-card-edit');
        applyBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          flushOpenCardForm();
          editState.editingSlotId = null;
          editState.pendingFormValues = null;
          renderSectionContent();
        };

        const closeFormBtn = makeEl(d, 'button', 'Đóng', 'action soft');
        closeFormBtn.type = 'button';
        closeFormBtn.setAttribute('data-banner-ctrl', '1');
        closeFormBtn.setAttribute('data-banner-action', 'cancel-card-edit');
        closeFormBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          editState.editingSlotId = null;
          editState.pendingFormValues = null;
          renderSectionContent();
        };

        fActs.append(applyBtn, closeFormBtn);
        formBox.append(fTitle.wrap, fBadge.wrap, fSub.wrap, fImg.wrap, pickerField, fActs);
        card.append(formBox);
      }

      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      const trigger = (ev) => {
        if (editState.isEditing) return;
        if (ev?.target?.closest?.('[data-banner-ctrl]')) return;
        if (b.hotelId && typeof onSelectHotel === 'function') {
          onSelectHotel(b.hotelId);
        } else if (b.linkUrl && /^https?:\/\//i.test(b.linkUrl)) {
          const win = d.defaultView || globalThis.window;
          win?.open?.(b.linkUrl, '_blank', 'noopener');
        } else if (b.targetTab && typeof onSelectTab === 'function') {
          onSelectTab(b.targetTab);
        } else if (b.slotKind === 'voucher' && typeof onOpenCtvHub === 'function') {
          onOpenCtvHub('favorites');
        }
      };
      card.onclick = (ev) => trigger(ev);
      card.onkeydown = (e) => {
        if (editState.isEditing) return;
        if (e.target?.closest?.('[data-banner-ctrl]')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          trigger(e);
        }
      };
      grid.append(card);
    });

    sec.append(grid);

    if (editState.isEditing) {
      loadSortable().then((SortableMod) => {
        if (!editState.isEditing || !grid.isConnected && !sec.contains(grid)) return;
        const SortableCls = SortableMod?.create ? SortableMod : (SortableMod?.Sortable || SortableMod?.default);
        if (!SortableCls || typeof SortableCls.create !== 'function') return;
        activeSortable = SortableCls.create(grid, {
          handle: '.tt-drag-handle',
          animation: 150,
          delay: 80,
          delayOnTouchOnly: true,
          fallbackOnBody: false,
          ghostClass: 'tt-sortable-ghost',
          chosenClass: 'tt-sortable-chosen',
          onEnd: (evt) => {
            if (!editState.isEditing) return;
            flushOpenCardForm();
            const domIds = [...grid.querySelectorAll('[data-tt-banner-slot]')]
              .map((node) => node.getAttribute('data-tt-banner-slot'))
              .filter(Boolean);
            const prevIds = normalizeHomeBannerOrder(editState.draftOrder);
            const domChanged = domIds.length === prevIds.length && domIds.some((id, i) => id !== prevIds[i]);
            if (domChanged) {
              editState.draftOrder = normalizeHomeBannerOrder(domIds);
              renderSectionContent();
              return;
            }
            if (Number.isInteger(evt?.oldIndex) && Number.isInteger(evt?.newIndex) && evt.oldIndex !== evt.newIndex) {
              const nextOrder = [...prevIds];
              if (evt.oldIndex >= 0 && evt.oldIndex < nextOrder.length && evt.newIndex >= 0 && evt.newIndex < nextOrder.length) {
                const [moved] = nextOrder.splice(evt.oldIndex, 1);
                nextOrder.splice(evt.newIndex, 0, moved);
                editState.draftOrder = nextOrder;
                renderSectionContent();
              }
            }
          }
        });
      }).catch(() => {});
    }

    if (typeof onAfterDomUpdate === 'function') {
      onAfterDomUpdate(sec);
    }
  };

  renderSectionContent();
  return sec;
}
