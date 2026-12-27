/* Times Travel CTV v6.11.8 — Single Source of Truth for Company Contact Links & Normalized Staff Directory
 * Zero-DOM runtime dependency, Zero-Emoji, Zero-CDN, 0-KB Ops isolation safe.
 */
import { normalizeDirectoryStaffList } from './StaffDirectoryRules.js';

export const COMPANY_HOTLINE = Object.freeze({
  display: '0969.024.222',
  tel: '0969024222',
  href: 'tel:0969024222',
  label: 'Gọi hotline'
});

export const COMPANY_ZALO_OA = Object.freeze({
  id: '1876348467505639140',
  label: 'Zalo OA',
  fullLabel: 'Zalo OA Times Travel',
  url: 'https://zalo.me/1876348467505639140?src=qr'
});

export const COMPANY_ZALO_GROUPS = Object.freeze([
  Object.freeze({
    id: 'zalo-group-1',
    index: 1,
    label: 'Nhóm Zalo 1',
    shortLabel: 'Nhóm Zalo 1',
    url: 'https://zalo.me/g/hhqzzj354'
  }),
  Object.freeze({
    id: 'zalo-group-2',
    index: 2,
    label: 'Nhóm Zalo 2',
    shortLabel: 'Nhóm Zalo 2',
    url: 'https://zalo.me/g/mrnlbq266'
  }),
  Object.freeze({
    id: 'zalo-group-3',
    index: 3,
    label: 'Nhóm Zalo 3',
    shortLabel: 'Nhóm Zalo 3',
    url: 'https://zalo.me/g/shnhwq822'
  })
]);

export function isSafeHttpsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getCompanyHotline(directory = null) {
  const raw = String(directory?.hotline || COMPANY_HOTLINE.display).trim() || COMPANY_HOTLINE.display;
  const digits = raw.replace(/[^\d+]/g, '') || COMPANY_HOTLINE.tel;
  return {
    display: raw,
    tel: digits,
    href: `tel:${digits}`,
    label: COMPANY_HOTLINE.label
  };
}

export function getCompanyZaloOa(directory = null) {
  const dirOa = directory?.zaloOa;
  const candidateUrl = typeof dirOa === 'string'
    ? dirOa
    : (dirOa && typeof dirOa === 'object' ? dirOa.url : '');
  const url = isSafeHttpsUrl(candidateUrl) ? String(candidateUrl).trim() : COMPANY_ZALO_OA.url;
  return {
    id: String((dirOa && typeof dirOa === 'object' && dirOa.id) || COMPANY_ZALO_OA.id),
    label: COMPANY_ZALO_OA.label,
    fullLabel: COMPANY_ZALO_OA.fullLabel,
    url
  };
}

export function getCompanyZaloGroups(directory = null) {
  const custom = Array.isArray(directory?.zaloGroups) ? directory.zaloGroups : [];
  const merged = COMPANY_ZALO_GROUPS.map((def, idx) => {
    const override = custom[idx];
    const overrideUrl = typeof override === 'string'
      ? override
      : (override && typeof override === 'object' ? override.url : '');
    const legacyFirst = idx === 0 && typeof directory?.zaloGroup === 'string' ? directory.zaloGroup : '';
    const url = isSafeHttpsUrl(overrideUrl)
      ? String(overrideUrl).trim()
      : (isSafeHttpsUrl(legacyFirst) ? String(legacyFirst).trim() : def.url);
    return {
      id: def.id,
      index: def.index,
      label: def.label,
      shortLabel: def.shortLabel,
      url
    };
  });
  return merged;
}

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Renders the canonical inline "Nhóm Zalo 1 | Nhóm Zalo 2 | Nhóm Zalo 3" bar (T23-M15 + [15.1])
 * without increasing header height.
 */
export function buildZaloGroupsCompactMarkup(directory = null, { className = 'tt-zalo-groups-inline' } = {}) {
  const groups = getCompanyZaloGroups(directory);
  const links = groups.map((g, idx) => {
    const sep = idx > 0 ? '<span class="tt-zalo-sep" aria-hidden="true">|</span>' : '';
    return `${sep}<a class="tt-zalo-group-link" data-tt-zalo-group="${g.index}" href="${escapeAttr(g.url)}" target="_blank" rel="noopener noreferrer">${escapeAttr(g.label)}</a>`;
  }).join('');
  return `<span class="${escapeAttr(className)}" data-tt-zalo-groups="3">${links}</span>`;
}

/**
 * Renders the canonical "Zalo OA" HTTPS button placed beside "Gọi hotline" (T23-M17 + [17.1]).
 * Strictly separate from the 3 CTV Zalo groups and NEVER injected into Combo client quote text.
 */
export function buildZaloOaLinkMarkup(directory = null, { className = 'action soft tt-zalo-oa-btn', label = COMPANY_ZALO_OA.label } = {}) {
  const oa = getCompanyZaloOa(directory);
  return `<a class="${escapeAttr(className)}" data-tt-zalo-oa="1" href="${escapeAttr(oa.url)}" target="_blank" rel="noopener noreferrer">${escapeAttr(label || oa.label)}</a>`;
}

/**
 * Returns the canonical active public staff list normalized through StaffDirectoryRules
 * (hides departed/paused staff, strips "thử việc", enforces verified phones/emails).
 */
export function getNormalizedDirectoryStaff(directory = null, options = {}) {
  const rawStaff = Array.isArray(directory)
    ? directory
    : (Array.isArray(directory?.staff) ? directory.staff : []);
  return normalizeDirectoryStaffList(rawStaff, {
    includeInactive: false,
    ensureVerifiedActiveStaff: true,
    ...(options && typeof options === 'object' ? options : {})
  });
}

/**
 * Returns normalized active Sales contacts with valid email for Sales dropdown selectors.
 */
export function getVerifiedSalesContacts(directory = null) {
  return getNormalizedDirectoryStaff(directory, { includeInactive: false, ensureVerifiedActiveStaff: true })
    .filter((s) => Boolean(s.email) && s.groupKey === 'sales_product');
}
