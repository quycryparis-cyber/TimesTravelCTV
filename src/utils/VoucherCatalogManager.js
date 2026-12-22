/* TimesTravelCTV v6.7.0 | Truthful Voucher/Commit Catalog Manager
 * - Unified filtering & counting for Voucher/Commit tab across all 4 BenchmarkHub touchpoints
 * - Rule [4.4]: Never fabricate 'Commit' or 'Voucher' badges for manually included hotels
 * - CTV safety: always hide PAUSED_ERROR or EXPIRED hotels for non-staff viewers, even if in includedIds
 * - Zero-Emoji, Zero-CDN, ESLint clean
 */

import { normalizeVoucherCatalogConfig } from '../FirestoreCatalog.js';
import { computeActiveMinRoomPrice } from '../PricingEngine.js';

const SPECIAL_VOUCHER_KEYS = Object.freeze(['commit', 'voucher', 'top_account']);
const INACTIVE_HOTEL_STATUSES = new Set([
  'PAUSED_ERROR',
  'DRAFT',
  'HIDDEN',
  'ARCHIVED',
  'DELETED',
  'INACTIVE',
  'EXPIRED'
]);

function resolveTodayIso(nowDate) {
  if (typeof nowDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(nowDate.trim())) {
    return nowDate.trim().slice(0, 10);
  }
  if (nowDate instanceof Date && Number.isFinite(nowDate.getTime())) {
    return new Date(nowDate.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  }
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

/**
 * Checks whether a hotel should be hidden from CTV due to paused/inactive status or expired pricing.
 * Valid CONTACT_SALES hotels (without PAUSED_ERROR and without expired programs) remain visible.
 */
export function isHotelExpiredOrPausedForCtv(hotel, nowDate) {
  if (!hotel || typeof hotel !== 'object') return true;
  if (hotel.ctvVisible === false || hotel.active === false || hotel.hidden === true || hotel.expired === true) {
    return true;
  }
  const st = String(hotel.status || '').trim().toUpperCase();
  if (st && INACTIVE_HOTEL_STATUSES.has(st)) {
    return true;
  }
  const todayIso = resolveTodayIso(nowDate);
  const exp = String(hotel.expiresAt || '').trim();
  if (exp && /^\d{4}-\d{2}-\d{2}/.test(exp) && todayIso > exp.slice(0, 10)) {
    return true;
  }
  if (Array.isArray(hotel.programs) && hotel.programs.length > 0) {
    const allExpiredOrPaused = hotel.programs.every((p) => {
      if (!p || typeof p !== 'object') return true;
      if (p.expired === true) return true;
      const pStatus = String(p.status || '').trim().toUpperCase();
      return pStatus === 'PAUSED_ERROR' || pStatus === 'EXPIRED';
    });
    if (allExpiredOrPaused) return true;
  }
  const priceEval = computeActiveMinRoomPrice(hotel, todayIso);
  if (priceEval && priceEval.status === 'EXPIRED') {
    return true;
  }
  return false;
}

export function hasNativeVoucherSpecialType(hotel) {
  if (!hotel || typeof hotel !== 'object') return false;
  const types = Array.isArray(hotel.specialTypes) ? hotel.specialTypes : [];
  return types.some((k) => SPECIAL_VOUCHER_KEYS.includes(String(k || '').trim()));
}

function checkMembership(hotel, includedSet, excludedSet, { isStaff = false, todayIso }) {
  if (!hotel || typeof hotel !== 'object') return false;
  const id = String(hotel.id || '').trim();
  if (!id) return false;
  if (excludedSet.has(id)) return false;

  const isNative = hasNativeVoucherSpecialType(hotel);
  const isManualIncluded = includedSet.has(id);
  if (!isNative && !isManualIncluded) return false;

  if (!isStaff && isHotelExpiredOrPausedForCtv(hotel, todayIso)) {
    return false;
  }
  return true;
}

/**
 * Determines whether a single hotel belongs in the Voucher/Commit catalog view.
 */
export function isHotelInVoucherCatalog(hotel, voucherCatalog = null, { isStaff = false, nowDate } = {}) {
  const cfg = normalizeVoucherCatalogConfig(voucherCatalog);
  const includedSet = new Set(cfg.includedIds);
  const excludedSet = new Set(cfg.excludedIds);
  const todayIso = resolveTodayIso(nowDate);
  return checkMembership(hotel, includedSet, excludedSet, { isStaff: Boolean(isStaff), todayIso });
}

/**
 * Filters an array of hotels into the active Voucher/Commit catalog list.
 */
export function filterVoucherCatalogHotels(hotels = [], voucherCatalog = null, { isStaff = false, nowDate } = {}) {
  const arr = Array.isArray(hotels) ? hotels : [];
  if (!arr.length) return [];
  const cfg = normalizeVoucherCatalogConfig(voucherCatalog);
  const includedSet = new Set(cfg.includedIds);
  const excludedSet = new Set(cfg.excludedIds);
  const todayIso = resolveTodayIso(nowDate);
  const staffFlag = Boolean(isStaff);
  return arr.filter((h) => checkMembership(h, includedSet, excludedSet, { isStaff: staffFlag, todayIso }));
}

/**
 * Truthful badge label resolver (Rule [4.4]):
 * Returns ONLY real specialTypes labels ('Commit', 'Voucher', 'Ưu đãi riêng').
 * Returns '' (empty string) if hotel has no real specialTypes — NEVER fabricates 'Commit / Voucher'.
 */
export function resolveVoucherBadgeLabel(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  const types = Array.isArray(hotel.specialTypes) ? hotel.specialTypes : [];
  const labels = [];
  const seen = new Set();
  for (const raw of types) {
    const k = String(raw || '').trim();
    let lbl = '';
    if (k === 'commit') lbl = 'Commit';
    else if (k === 'voucher') lbl = 'Voucher';
    else if (k === 'top_account') lbl = 'Ưu đãi riêng';
    if (lbl && !seen.has(lbl)) {
      seen.add(lbl);
      labels.push(lbl);
    }
  }
  return labels.join(' · ');
}

/**
 * v6.8.26 (#2): Canonical Voucher – Commit section title & fixed 12 hotels (10 Top Account + 2 Commit)
 * plus hotels that actually carry a Voucher table in Sheet #1 (File Chuẩn).
 */
export const VOUCHER_COMMIT_SECTION_TITLE = 'Voucher – Commit';

export const FIXED_12_VOUCHER_COMMIT_HOTELS = Object.freeze([
  // 10 Top Account (NEVER counted toward Commit quota)
  { key: 'park_hyatt_phu_quoc', name: 'Park Hyatt Phú Quốc', group: 'top_account', countsTowardCommitQuota: false, tokens: ['park hyatt', 'phu quoc'] },
  { key: 'silk_path_grand_sapa', name: 'Silk Path Grand Sa Pa', group: 'top_account', countsTowardCommitQuota: false, tokens: ['silk path', 'sa pa'], altTokens: ['silk path', 'sapa'] },
  { key: 'intercontinental_da_nang', name: 'InterContinental Đà Nẵng', group: 'top_account', countsTowardCommitQuota: false, tokens: ['intercontinental', 'da nang'] },
  { key: 'moire_hoi_an', name: 'Moire Hội An', group: 'top_account', countsTowardCommitQuota: false, tokens: ['moire', 'hoi an'] },
  { key: 'new_world_hoiana_hotel', name: 'New World Hoiana Hotel', group: 'top_account', countsTowardCommitQuota: false, tokens: ['new world hoiana hotel'], excludeTokens: ['beach resort'] },
  { key: 'new_world_hoiana_beach_resort', name: 'New World Hoiana Beach Resort', group: 'top_account', countsTowardCommitQuota: false, tokens: ['new world hoiana', 'beach resort'] },
  { key: 'hoi_an_marriott', name: 'Hoi An Marriott Resort & Spa', group: 'top_account', countsTowardCommitQuota: false, tokens: ['marriott', 'hoi an'] },
  { key: 'zannier_bai_san_ho', name: 'Zannier Bãi San Hô', group: 'top_account', countsTowardCommitQuota: false, tokens: ['zannier'] },
  { key: 'regent_phu_quoc', name: 'Regent Phú Quốc', group: 'top_account', countsTowardCommitQuota: false, tokens: ['regent', 'phu quoc'] },
  { key: 'intercontinental_phu_quoc', name: 'InterContinental Phú Quốc', group: 'top_account', countsTowardCommitQuota: false, tokens: ['intercontinental', 'phu quoc'] },
  // 2 Commit (when quota is unverified, show 'Chưa có chỉ tiêu', NEVER balance 0 or deduct)
  { key: 'namia_river_retreat', name: 'Namia River Retreat Hội An', group: 'commit', countsTowardCommitQuota: true, unverifiedQuotaLabel: 'Chưa có chỉ tiêu', tokens: ['namia'] },
  { key: 'silk_path_grand_hue', name: 'Silk Path Grand Huế', group: 'commit', countsTowardCommitQuota: true, unverifiedQuotaLabel: 'Chưa có chỉ tiêu', tokens: ['silk path', 'hue'] }
]);

function normVoucherHotelName(raw) {
  return String(raw || '')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchFixed12VoucherCommitHotel(hotel) {
  const hay = normVoucherHotelName(typeof hotel === 'string' ? hotel : (hotel?.hotelName || hotel?.name || hotel?.title || ''));
  if (!hay) return null;
  for (const spec of FIXED_12_VOUCHER_COMMIT_HOTELS) {
    if (Array.isArray(spec.excludeTokens) && spec.excludeTokens.some((ex) => hay.includes(ex))) continue;
    const hitMain = spec.tokens.every((tk) => hay.includes(tk));
    const hitAlt = Array.isArray(spec.altTokens) && spec.altTokens.every((tk) => hay.includes(tk));
    if (hitMain || hitAlt) return spec;
  }
  return null;
}

export function hasRealVoucherTableInSource(hotel) {
  if (!hotel || typeof hotel !== 'object') return false;
  const types = Array.isArray(hotel.specialTypes) ? hotel.specialTypes.map((t) => String(t || '').trim().toLowerCase()) : [];
  if (types.includes('voucher')) return true;
  if (Array.isArray(hotel.programs)) {
    for (const p of hotel.programs) {
      const title = normVoucherHotelName(p?.title || p?.name || p?.programTitle || '');
      if (/\bvoucher\b/.test(title) && p?.expired !== true) return true;
    }
  }
  return false;
}

export function evaluateVoucherCommitCatalogV6826(hotels = [], voucherCatalog = null, { isStaff = false, nowDate } = {}) {
  const arr = Array.isArray(hotels) ? hotels : [];
  const cfg = normalizeVoucherCatalogConfig(voucherCatalog);
  const excludedSet = new Set(cfg.excludedIds);
  const includedSet = new Set(cfg.includedIds);
  const todayIso = resolveTodayIso(nowDate);
  const seenIds = new Set();
  const out = [];
  for (const h of arr) {
    if (!h || typeof h !== 'object') continue;
    const id = String(h.id || '').trim();
    if (!id || seenIds.has(id) || excludedSet.has(id)) continue;
    const fixed = matchFixed12VoucherCommitHotel(h);
    const hasVoucher = hasRealVoucherTableInSource(h);
    const isManual = includedSet.has(id);
    if (!fixed && !hasVoucher && !isManual) continue;
    if (!isStaff && isHotelExpiredOrPausedForCtv(h, todayIso)) continue;
    seenIds.add(id);
    out.push({
      ...h,
      voucherCommitMatch: fixed ? fixed.group : (hasVoucher ? 'voucher' : 'manual'),
      countsTowardCommitQuota: fixed ? fixed.countsTowardCommitQuota : false,
      unverifiedQuotaLabel: fixed?.unverifiedQuotaLabel || ''
    });
  }
  return out;
}
