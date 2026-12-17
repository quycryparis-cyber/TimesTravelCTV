/* TimesTravelCTV v6.2 | 6 Fixed Hybrid Home Banners (auto/manual + expiresAt) & 4-Tier Image Auto-Fallback (0% empty pink boxes).
 * Slots: 2 New Hotels · 2 Commit Hotels · 1 Voucher/Appreciation · 1 Featured Hot Deal
 */
import { normalize, formatPrice } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { computeActiveMinRoomPrice } from '../PricingEngine.js';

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

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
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

/**
 * Resolves all 6 Hybrid Banner Slots deterministically (pure function — unit-testable!).
 */
export function resolveHomeBanners({ hotels = [], siteContent = {}, todayIso = todayVnIso() } = {}) {
  const design = siteContent?.design || {};
  const hotelMedia = design.hotelMedia || {};
  const deals = (siteContent?.deals || []).filter((d) => d && d.active !== false && d.kind !== 'STOP_SALES');
  const pushBonuses = (siteContent?.incentives?.pushBonuses || []).filter((b) => b && b.active !== false);
  const slotConfigs = mergeBannerSlotConfigs(design.homeBanners);
  const hotelById = new Map(hotels.map((h) => [h.id, h]));

  // Pre-sorted auto pools (prioritize hotels with real images, then newest/special)
  const newPool = [...hotels].sort((a, b) => {
    const aNew = hotelMedia[a.id]?.isNew ? 1 : 0;
    const bNew = hotelMedia[b.id]?.isNew ? 1 : 0;
    if (bNew !== aNew) return bNew - aNew;
    const aImg = hasHotelRealImage(a, hotelMedia) ? 1 : 0;
    const bImg = hasHotelRealImage(b, hotelMedia) ? 1 : 0;
    if (bImg !== aImg) return bImg - aImg;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  const commitPool = hotels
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

  const voucherPool = hotels
    .filter((h) => (h.specialTypes || []).some((k) => k === 'voucher' || k === 'top_account'))
    .sort((a, b) => (hasHotelRealImage(b, hotelMedia) ? 1 : 0) - (hasHotelRealImage(a, hotelMedia) ? 1 : 0));

  const usedHotelIds = new Set();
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
    return hotels[0] || null;
  };

  return slotConfigs.map((cfg) => {
    const manualActive = isSlotManualActive(cfg, todayIso);
    const expiredManual = cfg.mode === 'manual' && !manualActive && Boolean(cfg.expiresAt);

    if (manualActive) {
      const linkedHotel = cfg.hotelId ? hotelById.get(cfg.hotelId) || null : null;
      if (linkedHotel) usedHotelIds.add(linkedHotel.id);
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
        badge: cfg.badge || cfg.defaultBadge,
        title: cfg.title || linkedHotel?.hotelName || cfg.label,
        subtitle: cfg.subtitle || buildAutoSubtitle(linkedHotel, todayIso),
        ctaText: cfg.ctaText || 'Xem bảng giá',
        hotelId: linkedHotel?.id || '',
        linkUrl: cfg.linkUrl || '',
        targetTab: '',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl
      };
    }

    // Auto mode (or expired manual auto-reverted!)
    if (cfg.slotKind === 'new_hotel') {
      const h = pickNextFrom(newPool);
      const img = resolveBannerImage4Tier({ hotel: h, hotels, hotelMedia, slotKind: 'new_hotel' });
      return {
        id: cfg.id,
        slotKind: cfg.slotKind,
        label: cfg.label,
        effectiveMode: 'auto',
        configuredMode: cfg.mode,
        expiredManual,
        expiresAt: cfg.expiresAt || '',
        badge: cfg.defaultBadge,
        title: h?.hotelName || 'Khách sạn mới cập nhật',
        subtitle: buildAutoSubtitle(h, todayIso),
        ctaText: 'Xem bảng giá',
        hotelId: h?.id || '',
        linkUrl: '',
        targetTab: h ? '' : 'hotels',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl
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
        badge: cfg.defaultBadge,
        title: h?.hotelName || 'Quỹ phòng Commit giá tốt',
        subtitle: buildAutoSubtitle(h, todayIso),
        ctaText: 'Xem quỹ giá',
        hotelId: h?.id || '',
        linkUrl: '',
        targetTab: h ? '' : 'voucher',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl
      };
    }

    if (cfg.slotKind === 'voucher') {
      const bonus = pushBonuses[0] || null;
      const bonusHotel = bonus?.hotelId ? hotelById.get(bonus.hotelId) || null : null;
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
        badge: cfg.defaultBadge,
        title: bonus?.title || (h ? `Voucher · ${h.hotelName}` : 'Chương trình Thưởng & Tri ân CTV'),
        subtitle: bonus?.reward || (h ? buildAutoSubtitle(h, todayIso) : 'Tích lũy mốc đêm nhận thưởng trực tiếp từ Times Travel'),
        ctaText: bonus || h ? 'Xem ưu đãi' : 'Mở Góc CTV',
        hotelId: h?.id || '',
        linkUrl: '',
        targetTab: h ? '' : 'voucher',
        imageUrl: img.url,
        imageTier: img.tier,
        fallbackUrl: img.fallbackUrl
      };
    }

    // hot_deal
    const deal = deals[0] || null;
    const dealHotel = deal?.hotelId ? hotelById.get(deal.hotelId) || null : pickNextFrom(newPool);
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
      badge: deal?.badge || cfg.defaultBadge,
      title: deal?.title || dealHotel?.hotelName || 'Ưu đãi nổi bật trong tuần',
      subtitle: deal?.summary || buildAutoSubtitle(dealHotel, todayIso),
      ctaText: 'Xem ưu đãi',
      hotelId: dealHotel?.id || '',
      linkUrl: '',
      targetTab: dealHotel ? '' : 'hotels',
      imageUrl: img.url,
      imageTier: img.tier,
      fallbackUrl: img.fallbackUrl
    };
  });
}

export function renderHomeBannerGrid({ hotels = [], siteContent = {}, onSelectHotel, onSelectTab, onOpenCtvHub } = {}) {
  const banners = resolveHomeBanners({ hotels, siteContent });
  const sec = el('section', undefined, 'tt-hybrid-banners-sec');
  sec.setAttribute('data-tt-banner-grid', '6');

  const head = el('div', undefined, 'tt-hb-head');
  head.append(
    el('h2', 'Nổi bật hôm nay · 6 Điểm nhấn CTV'),
    el('span', '2 KS Mới · 2 Commit · 1 Voucher · 1 Ưu đãi', 'tt-hb-sub')
  );
  sec.append(head);

  const grid = el('div', undefined, 'tt-hb-grid');
  for (const b of banners) {
    const card = el('article', undefined, `tt-hb-card tt-hb-kind-${b.slotKind}`);
    card.setAttribute('data-tt-banner-slot', b.id);
    card.setAttribute('data-tt-banner-mode', b.effectiveMode);

    const media = el('div', undefined, 'tt-hb-media');
    const img = el('img', undefined, 'tt-hb-img');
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

    const badgeRow = el('div', undefined, 'tt-hb-badges');
    badgeRow.append(el('span', b.badge, 'tt-hb-badge'));
    if (b.effectiveMode === 'manual') {
      badgeRow.append(el('span', 'Ghim', 'tt-hb-pin-tag'));
    }
    media.append(badgeRow);

    const body = el('div', undefined, 'tt-hb-body');
    body.append(el('h3', b.title, 'tt-hb-title'));
    if (b.subtitle) body.append(el('p', b.subtitle, 'tt-hb-desc'));

    const cta = el('span', `${b.ctaText} →`, 'tt-hb-cta');
    body.append(cta);

    card.append(media, body);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const trigger = () => {
      if (b.hotelId && typeof onSelectHotel === 'function') {
        onSelectHotel(b.hotelId);
      } else if (b.linkUrl && /^https?:\/\//i.test(b.linkUrl)) {
        window.open(b.linkUrl, '_blank', 'noopener');
      } else if (b.targetTab && typeof onSelectTab === 'function') {
        onSelectTab(b.targetTab);
      } else if (b.slotKind === 'voucher' && typeof onOpenCtvHub === 'function') {
        onOpenCtvHub('favorites');
      }
    };
    card.onclick = trigger;
    card.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        trigger();
      }
    };
    grid.append(card);
  }
  sec.append(grid);
  return sec;
}
