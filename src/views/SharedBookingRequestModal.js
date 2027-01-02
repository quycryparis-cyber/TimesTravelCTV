/**
 * Times Travel CTV v6.8.29 — Shared Booking Request Modal (Mục 09 Thẻ 19)
 * Single unified modal across all 8 CTV entry points:
 *   hotel | combo | allotment | commit_voucher | landtour | ticket | flight | ctv_corner
 * Features:
 *   - 1 deterministic Request ID across Web / Email / Zalo (zero duplicate requests)
 *   - Sales selector (pre-selects CTV assigned active Sales, switchable to any active Sales or Admin queue)
 *   - Optional Guest Name input with live sync into editable mail-style textarea
 *   - Line 1 `MÃ BÁO GIÁ: BG000xxx` when present; `'Nhờ Sales xác nhận'` instead of fake `'0đ'`
 *   - Strict NET / NCC cost firewall (0 NET leakage)
 *   - Non-blocking manual-edit mismatch warning against structured quote snapshot
 *   - Honest Zalo handoff status (never fakes `'sent_verified'`)
 *   - Zero Unicode Emoji (clean inline SVG icons only), responsive Desktop & Mobile
 */

import {
  getCompanyHotline,
  getCompanyZaloOa
} from '../utils/CompanyContactsConfig.js';
import {
  isStaffActiveForPublicDirectory,
  normalizeDirectoryEmail,
  normalizeDirectoryStaffList
} from '../utils/StaffDirectoryRules.js';
import {
  CTV_OFFER_HELP_TEXT_MUC_E,
  DEFAULT_COMPANY_DIRECTORY,
  LOYALTY_RULES_LINK_LABEL
} from '../FirestoreCatalog.js';
import {
  evaluateLandtourDateAndTetPricing,
  isLandtourDiscontinued,
  LANDTOUR_DISCONTINUED_IDS
} from '../utils/LandtourPricingSchema.js';

export function evaluateSharedModalLandtourGuard(opts = {}, draft = {}, extraBodyText = '') {
  const isLtEntry = String(draft?.entryPoint || opts?.entryPoint || '').trim().toLowerCase() === 'landtour';
  const cartLines = Array.isArray(draft?.cartLines) ? draft.cartLines : (Array.isArray(opts?.cartLines) ? opts.cartLines : []);
  const ltLines = cartLines.filter((l) => String(l?.serviceType || '').trim().toLowerCase() === 'landtour');
  if (!isLtEntry && !ltLines.length) {
    return { blocked: false, errorCode: '', message: '' };
  }

  // 1) Check discontinued on direct tour or any landtour cart line
  const tourObj = opts?.tour && typeof opts.tour === 'object' ? opts.tour : null;
  const directTourId = String(opts?.tourId || opts?.productId || opts?.id || tourObj?.id || '').trim().toLowerCase();
  const directDiscontinued = Boolean(
    opts?.discontinued === true
    || opts?.active === false
    || (tourObj && isLandtourDiscontinued(tourObj))
    || (directTourId && LANDTOUR_DISCONTINUED_IDS.includes(directTourId) && tourObj?.active !== true && opts?.active !== true)
  );
  if (directDiscontinued) {
    const res = evaluateLandtourDateAndTetPricing({ tour: { discontinued: true, active: false } });
    return { blocked: true, errorCode: res.errorCode, message: res.message };
  }
  for (const ln of ltLines) {
    const pid = String(ln?.productId || ln?.tourId || '').trim().toLowerCase();
    if (isLandtourDiscontinued(ln) || (pid && LANDTOUR_DISCONTINUED_IDS.includes(pid) && ln?.active !== true)) {
      const res = evaluateLandtourDateAndTetPricing({ tour: { discontinued: true, active: false } });
      return { blocked: true, errorCode: res.errorCode, message: res.message };
    }
  }

  // 2) Check Tet 2027 blackout dates (05-06/02/2027) on direct booking, cart lines, or edited text
  const dateProbes = [];
  if (isLtEntry) {
    dateProbes.push(opts?.useDate, opts?.departureDate, opts?.checkIn, opts?.stayDates, draft?.useDate, draft?.stayDates, extraBodyText);
  }
  for (const ln of ltLines) {
    dateProbes.push(ln?.useDate, ln?.checkIn);
  }
  for (const probe of dateProbes) {
    if (!probe) continue;
    const ev = evaluateLandtourDateAndTetPricing({
      tour: tourObj,
      useDate: String(probe)
    });
    if (ev.blocked) {
      return { blocked: true, errorCode: ev.errorCode, message: ev.message };
    }
  }

  return { blocked: false, errorCode: '', message: '' };
}

export const SHARED_BOOKING_ENTRY_POINTS = Object.freeze([
  'hotel',
  'combo',
  'allotment',
  'commit_voucher',
  'landtour',
  'ticket',
  'flight',
  'ctv_corner'
]);

export const SHARED_BOOKING_CHANNELS = Object.freeze(['web', 'email', 'zalo']);

export const ENTRY_POINT_LABELS = Object.freeze({
  hotel: 'Khách sạn & Resort',
  combo: 'Combo du lịch',
  allotment: 'Quỹ phòng / Quỹ Ôm',
  commit_voucher: 'Commit / Voucher',
  landtour: 'Landtour',
  ticket: 'Vé vui chơi',
  flight: 'Vé máy bay',
  ctv_corner: 'Góc CTV'
});

export const CHANNEL_LABELS = Object.freeze({
  web: 'Gửi yêu cầu trên Web',
  email: 'Gửi email Sales',
  zalo: 'Gửi qua Zalo'
});

export const OFFER_WEB_ONLY_CAPTION =
  'Chỉ áp dụng trên Web: 1 voucher hoặc đổi điểm.';

export const OFFER_STRIPPED_EMAIL_NOTICE =
  'Ưu đãi chỉ áp dụng khi gửi trực tiếp trên Web nên đã được tự động bỏ khỏi nội dung Email (giữ nguyên giá gốc).';

export const OFFER_STRIPPED_ZALO_NOTICE =
  'Ưu đãi chỉ áp dụng khi gửi trực tiếp trên Web nên đã được tự động bỏ khỏi nội dung Zalo (giữ nguyên giá gốc).';

export const MANUAL_EDIT_MISMATCH_WARNING =
  'Nội dung chỉnh tay khác dữ liệu báo giá gốc — Sales sẽ kiểm tra lại trước khi chốt';

export const ZALO_HANDOFF_HONEST_STATUS =
  'Đã tạo mã yêu cầu trên Web & mở Zalo — vui lòng bấm Gửi trong Zalo';

export const CTV_DIRECT_REQUEST_PLACEHOLDER =
  'Dán nội dung yêu cầu của khách hoặc nhập yêu cầu...';

export function buildCtvRequestStandardText({
  bodyText = '',
  requestId = '',
  ctvName = '',
  ctvCode = '',
  ctvPhone = '',
  salesLabel = '',
  guestName = '',
  salesNote = '',
  quoteCode = '',
  cartLines = null,
  webOfferLabel = ''
} = {}) {
  const cleanBody = stripNetPriceLinesFromBookingText(bodyText || '')
    .replace(/\r\n/g, '\n')
    .replace(/^Dear team Times Travel\s*\n+Mình cần request như sau:\s*\n*/i, '')
    .replace(/\n*Trân trọng\.?\s*$/i, '')
    .trim();

  const headerAndBody = [
    'Dear team Times Travel',
    '',
    'Mình cần request như sau:',
    '',
    cleanBody || '[Nội dung yêu cầu]',
    '',
    'Trân trọng.'
  ].join('\n');

  const metaLines = [];
  if (requestId) metaLines.push(`- Mã yêu cầu: ${normalizeBookingTextNfc(requestId).trim().slice(0, 48)}`);
  if (quoteCode) metaLines.push(`- Mã báo giá: ${normalizeBookingTextNfc(quoteCode).trim().toUpperCase().slice(0, 48)}`);
  if (Array.isArray(cartLines) && cartLines.length > 0) {
    metaLines.push(`- Số dịch vụ trong giỏ: ${cartLines.length} mục`);
  }
  if (ctvName || ctvCode) {
    const label = [
      normalizeBookingTextNfc(ctvName).trim().slice(0, 120),
      ctvCode ? `(${normalizeBookingTextNfc(ctvCode).trim().slice(0, 32)})` : ''
    ].filter(Boolean).join(' ');
    metaLines.push(`- CTV/Đại lý: ${label}`);
  }
  if (ctvPhone) metaLines.push(`- SĐT liên hệ: ${normalizeBookingTextNfc(ctvPhone).trim().slice(0, 32)}`);
  if (salesLabel) metaLines.push(`- Sales tiếp nhận: ${normalizeBookingTextNfc(salesLabel).trim().slice(0, 120)}`);
  if (guestName) metaLines.push(`- Tên khách: ${normalizeBookingTextNfc(guestName).trim().slice(0, 120)}`);
  const cleanNote = stripNetPriceLinesFromBookingText(salesNote || '').replace(/\r?\n/g, ' ').trim();
  if (cleanNote && !cleanBody.toLowerCase().includes(`ghi chú cho sales: ${cleanNote.toLowerCase()}`)) {
    metaLines.push(`- Ghi chú cho Sales: ${cleanNote.slice(0, 500)}`);
  }
  const cleanWebOffer = stripNetPriceLinesFromBookingText(webOfferLabel || '').replace(/\r?\n/g, ' ').trim();
  if (cleanWebOffer) {
    metaLines.push(`- Ưu đãi Web: ${cleanWebOffer.slice(0, 160)}`);
  }

  if (metaLines.length === 0) return headerAndBody;
  return `${headerAndBody}\n\n---\n${metaLines.join('\n')}`;
}

export function isEmptyOrGreetingOnlyRequestText(raw) {
  const normalized = normalizeBookingTextNfc(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/Dear\s+team\s+Times\s+Travel/gi, ' ')
    .replace(/M[ìi]nh\s+c[ầa]n\s+request\s+nh[ưu]\s+sau\s*:?/gi, ' ')
    .replace(/Tr[âa]n\s+tr[ọo]ng\.?/gi, ' ')
    .replace(/\b(?:xin\s+ch[àa]o|ch[àa]o\s+(?:team|sales|em|anh|ch[ịi]|b[ạa]n)|hello|hi|dear\s+team|thanks?|c[ảa]m\s+[ơo]n(?:\s+(?:team|sales|em|anh|ch[ịi]|nhi[ềe]u))?)\b/gi, ' ')
    .replace(/\[Nội dung yêu cầu\]/gi, ' ')
    .replace(/[-–—_.,;:!?'"()[\]{}\s]+/g, '')
    .trim();
  return normalized.length < 2;
}

const ADMIN_QUEUE_VALUE = '__ADMIN_QUEUE__';
const MODAL_STYLE_ID = 'tt-shared-booking-modal-styles';
const MODAL_DOM_ID = 'tt-shared-booking-request-modal';
export const REF_STAFF_CODE_STORAGE_KEY = 'tt_ref_staff_code_v1';

export function resolveBookingReferralStaffCode(opts = {}) {
  const cleanCode = (raw) => {
    const up = String(raw || '').trim().toUpperCase();
    return /^[A-Z0-9_-]{2,32}$/.test(up) ? up : '';
  };
  const explicit = cleanCode(opts?.referralStaffCode || opts?.refStaffCode || opts?.ref);
  if (explicit) return explicit;
  try {
    const loc = opts?.location || globalThis.location;
    if (loc) {
      const sp = new URLSearchParams(String(loc.search || ''));
      let fromUrl = cleanCode(sp.get('ref'));
      if (!fromUrl && String(loc.hash || '').includes('?')) {
        const h = String(loc.hash);
        fromUrl = cleanCode(new URLSearchParams(h.slice(h.indexOf('?') + 1)).get('ref'));
      }
      if (fromUrl) {
        try { (opts?.sessionStorage || globalThis.sessionStorage)?.setItem?.(REF_STAFF_CODE_STORAGE_KEY, fromUrl); } catch (_) {}
        return fromUrl;
      }
    }
  } catch (_) {}
  try {
    const stored = cleanCode((opts?.sessionStorage || globalThis.sessionStorage)?.getItem?.(REF_STAFF_CODE_STORAGE_KEY));
    if (stored) return stored;
  } catch (_) {}
  return '';
}

export function resolveBookingSourceType(opts = {}) {
  const explicit = String(opts?.sourceType || '').trim().toUpperCase();
  if (explicit === 'CTV' || explicit === 'RETAIL') return explicit;
  const uid = String(opts?.ctvUid || '').trim();
  const isQuickCode = Boolean(
    opts?.isQuickCode === true
    || opts?.isQuickCodeUser === true
    || uid.startsWith('ctv_code_')
  );
  if (isQuickCode) return 'RETAIL';
  const rawVouchers = Array.isArray(opts?.availableVouchers)
    ? opts.availableVouchers
    : (Array.isArray(opts?.vouchers) ? opts.vouchers : []);
  const usablePoints = Math.max(0, Math.floor(Number(opts?.usablePoints ?? opts?.loyaltySummary?.usablePoints ?? 0) || 0));
  const loggedInCtv = Boolean(
    opts?.isCtvLoggedIn === true
    || uid
    || String(opts?.ctvCode || '').trim()
    || String(opts?.ctvEmail || '').trim()
    || rawVouchers.length > 0
    || usablePoints > 0
  );
  return loggedInCtv ? 'CTV' : 'RETAIL';
}

const NET_LINE_PATTERN =
  /(?:^|[\s\-|*;(])(gi[aá]\s*net|net\s*(?:ncc|nh[aà]\s*cung\s*c[aấ]p|price|cost|rate|total|ph[oò]ng|g[oố]c|đ[oơ]n\s*v[iị])|unitnet|itemnettotal|linenettotal|totalnet|net_price|unit_net|item_net|gi[aá]\s*g[oố]c\s*ncc|gi[aá]\s*nh[aậ]p(?:\s*ncc)?|chi\s*ph[ií]\s*ncc|gi[aá]\s*v[oố]n\s*ncc|l[oợ]i\s*nhu[aậ]n\s*n[oộ]i\s*b[oộ]|\bnet\s*[:=]\s*[\d.,]+)/i;

const INLINE_NET_CLAUSE_PATTERN =
  /\s*[\(\[]\s*(?:gi[aá]\s*net|net(?:\s*ncc|\s*price|\s*cost)?|unitnet|itemnettotal|gi[aá]\s*g[oố]c\s*ncc|gi[aá]\s*nh[aậ]p)\s*[:=]?\s*[^\)\]]*[\)\]]/gi;

const FORBIDDEN_NET_OBJECT_KEY =
  /^(?:unitnet|itemnettotal|linenettotal|totalnet|netprice|netcost|suppliernet|nccnet|net_price|unit_net|item_net|profit|margin|internalnet|basecost|gianet)$/i;

const OFFER_LINE_PATTERN =
  /^\s*(?:[-*•]\s*)?(?:ưu\s*đãi(?:\s*(?:web|áp\s*dụng))?|voucher(?:\s*(?:áp\s*dụng|ctv|sinh\s*nhật|đổi\s*điểm))?|mã\s*voucher|đổi\s*điểm(?:\s*trực\s*tiếp)?|giảm\s*giá\s*(?:ưu\s*đãi|voucher)|tổng\s*(?:tiền\s*)?sau\s*(?:ưu\s*đãi|giảm))\s*:/i;

export function stripOfferLinesFromBookingText(raw, extraVoucherCode = '') {
  const code = String(extraVoucherCode || '').trim().toUpperCase();
  return normalizeBookingTextNfc(raw || '')
    .split(/\r?\n/)
    .filter((line) => {
      if (OFFER_LINE_PATTERN.test(line)) return false;
      if (code && line.toUpperCase().includes(code)) return false;
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeBookingTextNfc(raw) {
  return String(raw ?? '').normalize('NFC');
}

export function stripNetPriceLinesFromBookingText(raw) {
  return normalizeBookingTextNfc(raw)
    .split(/\r?\n/)
    .map((line) => line.replace(INLINE_NET_CLAUSE_PATTERN, '').trimEnd())
    .filter((line) => !NET_LINE_PATTERN.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function sanitizeBookingSnapshotNoNet(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return stripNetPriceLinesFromBookingText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((item) => sanitizeBookingSnapshotNoNet(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const compactKey = String(k || '').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
      if (FORBIDDEN_NET_OBJECT_KEY.test(compactKey) || /net(?:total|price|cost|ncc|rate)|unitnet/i.test(compactKey)) {
        continue;
      }
      out[k] = sanitizeBookingSnapshotNoNet(v, depth + 1);
    }
    return out;
  }
  return null;
}

export function buildClientBookingRequestId({
  entryPoint = 'hotel',
  quoteCode = '',
  senderKey = '',
  itemKey = '',
  hourBucket = ''
} = {}) {
  const bucket = hourBucket || new Date().toISOString().slice(0, 13);
  const raw = [
    String(entryPoint || 'hotel').trim().toLowerCase(),
    String(quoteCode || '').trim().toUpperCase(),
    String(senderKey || 'anon').trim().toLowerCase(),
    String(itemKey || '').trim().toLowerCase().slice(0, 80),
    bucket
  ].join('|');
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `REQ-${(h >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

function formatVndPrice(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 'Nhờ Sales xác nhận';
  const rounded = Math.round(n);
  return `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 10) return '0' + digits.slice(2);
  return digits;
}

function isSalesEntryInactive(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.active === false || item.departed === true) return true;
  const st = String(item.status || '').trim().toUpperCase();
  if (st === 'INACTIVE' || st === 'DEPARTED' || st === 'REVOKED' || st === 'LEFT' || st === 'PAUSED') return true;
  if (!isStaffActiveForPublicDirectory(item)) return true;
  return false;
}

function resolveFallbackActiveSalesList(opts = {}) {
  if (Array.isArray(opts.activeSalesList) && opts.activeSalesList.length > 0) {
    return opts.activeSalesList;
  }
  const winRef = opts.document?.defaultView || globalThis?.window || null;
  const candidates = [
    opts.directory?.staff,
    opts.siteContent?.directory?.staff,
    opts.siteContent?.publicSales,
    opts.publicSales,
    winRef?.__ttActiveSalesList,
    winRef?.__ttSiteContent?.directory?.staff,
    winRef?.__ttSiteContent?.publicSales,
    DEFAULT_COMPANY_DIRECTORY?.staff
  ];
  for (const raw of candidates) {
    if (!Array.isArray(raw) || raw.length === 0) continue;
    const normalized = normalizeDirectoryStaffList(raw, {
      includeInactive: false,
      ensureVerifiedActiveStaff: true
    });
    const salesOnly = normalized.filter((s) => (
      s
      && typeof s === 'object'
      && Boolean(s.email)
      && isStaffActiveForPublicDirectory(s)
      && s.active !== false
      && s.departed !== true
      && s.acceptingOrders !== false
      && (s.groupKey === 'sales_product' || s.acceptingOrders === true)
    ));
    if (salesOnly.length > 0) return salesOnly;
    if (normalized.length > 0) return normalized;
  }
  return [];
}

function normalizeSalesList(activeSalesList, assignedSalesEmail = '', assignedSalesName = '') {
  const seen = new Set();
  const out = [];
  const normAssigned = normalizeBookingTextNfc(assignedSalesEmail || '').trim().toLowerCase();
  const rawList = Array.isArray(activeSalesList) ? activeSalesList : [];
  let assignedFoundActive = false;

  const pushNormalized = (entry, isDefault = false) => {
    const email = normalizeBookingTextNfc(entry.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) return;
    seen.add(email);
    const name = normalizeBookingTextNfc(entry.name || email.split('@')[0]).trim() || email;
    const zaloPhone = normalizePhoneDigits(entry.zaloPhone || entry.phoneRaw || entry.phone || '');
    const phone = normalizePhoneDigits(entry.phoneRaw || entry.phone || entry.zaloPhone || '');
    out.push({
      email,
      name,
      role: entry.roleDisplay || entry.role || '',
      zaloPhone,
      phone,
      branchCode: normalizeBookingTextNfc(entry.branchCode || '').trim(),
      isDefault
    });
  };

  for (const s of rawList) {
    if (!s) continue;
    if (typeof s === 'string') {
      const email = normalizeBookingTextNfc(s).trim().toLowerCase();
      if (!email || !email.includes('@')) continue;
      const isMatch = Boolean(normAssigned && email === normAssigned);
      if (isMatch) assignedFoundActive = true;
      pushNormalized({ email, name: email.split('@')[0], zaloPhone: '', phone: '', branchCode: '' }, isMatch);
      continue;
    }
    if (typeof s !== 'object') continue;
    if (isSalesEntryInactive(s)) continue;
    const rawEmail = normalizeBookingTextNfc(s.email || s.salesEmail || '').trim().toLowerCase();
    const candidate = {
      ...s,
      name: s.name || s.displayName || s.salesName || (rawEmail ? rawEmail.split('@')[0] : ''),
      email: rawEmail,
      phone: s.phone || s.zaloPhone || s.zalo || '',
      zaloPhone: s.zaloPhone || s.zalo || s.phone || ''
    };
    const [norm] = normalizeDirectoryStaffList([candidate], {
      includeInactive: false,
      ensureVerifiedActiveStaff: false
    });
    if (!norm) continue;
    const finalEmail = norm.email || rawEmail;
    if (!finalEmail || !finalEmail.includes('@')) continue;
    const isMatch = Boolean(normAssigned && (finalEmail === normAssigned || rawEmail === normAssigned));
    if (isMatch) assignedFoundActive = true;
    pushNormalized({ ...norm, email: finalEmail }, isMatch);
  }

  if (normAssigned && normAssigned.includes('@') && !seen.has(normAssigned)) {
    const explicitlyInactive = rawList.some((s) => {
      if (!s || typeof s !== 'object') return false;
      const e = String(s.email || s.salesEmail || '').trim().toLowerCase();
      if (e !== normAssigned) return false;
      return isSalesEntryInactive(s);
    });
    const assignedNameCandidate = normalizeBookingTextNfc(assignedSalesName || normAssigned.split('@')[0]).trim() || normAssigned;
    const assignedAllowed = !explicitlyInactive && isStaffActiveForPublicDirectory({ name: assignedNameCandidate, email: normAssigned });
    if (assignedAllowed) {
      const verifiedEmail = normalizeDirectoryEmail(normAssigned, '');
      out.unshift({
        email: verifiedEmail || normAssigned,
        name: assignedNameCandidate,
        role: '',
        zaloPhone: '',
        phone: '',
        branchCode: '',
        isDefault: true
      });
      assignedFoundActive = true;
    }
  }

  return {
    sales: out,
    defaultSelectedEmail: assignedFoundActive ? (out.find((x) => x.isDefault)?.email || normAssigned) : (out[0]?.email || ADMIN_QUEUE_VALUE),
    hasAssignedActiveSales: assignedFoundActive
  };
}

export function syncGuestNameInBookingText(currentText, guestName) {
  const cleanGuest = stripNetPriceLinesFromBookingText(guestName || '').replace(/\r?\n/g, ' ').trim();
  const text = normalizeBookingTextNfc(currentText || '');
  const lines = text ? text.split(/\r?\n/) : [];
  const guestIdx = lines.findIndex((ln) => /^\s*T[eê]n\s*kh[aá]ch\s*:/i.test(ln));

  if (!cleanGuest) {
    if (guestIdx >= 0) lines.splice(guestIdx, 1);
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const nextLine = `Tên khách: ${cleanGuest}`;
  if (guestIdx >= 0) {
    lines[guestIdx] = nextLine;
    return lines.join('\n').trim();
  }

  const totalIdx = lines.findIndex((ln) => /^\s*T[oổ]ng\s*ti[eề]n\s*d[uự]\s*ki[eế]n\s*:/i.test(ln));
  if (totalIdx >= 0) {
    lines.splice(totalIdx, 0, nextLine);
  } else {
    lines.push(nextLine);
  }
  return lines.join('\n').trim();
}

export function syncSalesNoteInBookingText(currentText, salesNote) {
  const cleanNote = stripNetPriceLinesFromBookingText(salesNote || '').replace(/\r?\n/g, ' ').trim();
  const text = normalizeBookingTextNfc(currentText || '');
  const lines = text ? text.split(/\r?\n/) : [];
  const noteIdx = lines.findIndex((ln) => /^\s*Ghi\s*ch[uú]\s*cho\s*Sales\s*:/i.test(ln));

  if (!cleanNote) {
    if (noteIdx >= 0) lines.splice(noteIdx, 1);
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const nextLine = `Ghi chú cho Sales: ${cleanNote}`;
  if (noteIdx >= 0) {
    lines[noteIdx] = nextLine;
    return lines.join('\n').trim();
  }
  lines.push(nextLine);
  return lines.join('\n').trim();
}

function normalizeForCompare(str) {
  return normalizeBookingTextNfc(str || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectManualEditMismatch(editedText, structuredSnapshot = {}) {
  const snap = structuredSnapshot && typeof structuredSnapshot === 'object' ? structuredSnapshot : {};
  const text = normalizeBookingTextNfc(editedText || '');
  const normText = normalizeForCompare(text);
  const reasons = [];

  const quoteCode = String(snap.quoteCode || '').trim().toUpperCase();
  if (quoteCode && !text.toUpperCase().includes(quoteCode)) {
    reasons.push('quoteCode');
  }

  const hasCartLines = Array.isArray(snap.cartLines) && snap.cartLines.length > 0;
  if (hasCartLines) {
    const missingLineName = snap.cartLines.some((ln) => {
      const nm = normalizeForCompare(ln?.productName || '');
      return Boolean(nm && !normText.includes(nm));
    });
    if (missingLineName) {
      reasons.push('productTitle');
    }
  } else {
    const productTitle = normalizeForCompare(snap.productTitle || '');
    if (productTitle && !normText.includes(productTitle)) {
      reasons.push('productTitle');
    }

    const dateText = normalizeForCompare(snap.stayDates || snap.useDate || '');
    if (dateText && !normText.includes(dateText)) {
      reasons.push('date');
    }

    const paxText = normalizeForCompare(snap.paxSummary || '');
    if (paxText && !normText.includes(paxText)) {
      reasons.push('pax');
    }
  }

  const totalVnd = Number(snap.totalVnd);
  if (Number.isFinite(totalVnd) && totalVnd > 0) {
    const rounded = Math.round(totalVnd);
    const dotFmt = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const commaFmt = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const plainFmt = String(rounded);
    const hasExpectedPrice =
      text.includes(dotFmt) || text.includes(commaFmt) || text.includes(plainFmt);
    if (!hasExpectedPrice) {
      reasons.push('totalVnd');
    } else {
      const totalLine = text.split(/\r?\n/).find((ln) => /^\s*T[oổ]ng\s*ti[eề]n\s*d[uự]\s*ki[eế]n\s*:/i.test(ln));
      if (totalLine) {
        const digitsOnly = totalLine.replace(/[^\d]/g, '');
        if (digitsOnly && Number(digitsOnly) !== rounded) {
          reasons.push('totalVnd');
        }
      }
    }
  } else {
    const totalLine = text.split(/\r?\n/).find((ln) => /^\s*T[oổ]ng\s*ti[eề]n\s*d[uự]\s*ki[eế]n\s*:/i.test(ln));
    if (totalLine && /\d{4,}/.test(totalLine.replace(/[.,\s]/g, ''))) {
      reasons.push('totalVnd');
    }
  }

  const diverged = reasons.length > 0;
  return {
    diverged,
    reasons,
    warningText: diverged ? MANUAL_EDIT_MISMATCH_WARNING : ''
  };
}

export function buildSharedBookingRequestDraft(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const entryPoint = SHARED_BOOKING_ENTRY_POINTS.includes(src.entryPoint) ? src.entryPoint : 'hotel';
  const entryPointLabel = ENTRY_POINT_LABELS[entryPoint] || ENTRY_POINT_LABELS.hotel;
  const quoteCode = normalizeBookingTextNfc(src.quoteCode || src.sourceQuoteCode || '').trim().toUpperCase();
  const cartLines = Array.isArray(src.cartLines) ? src.cartLines.filter(Boolean).map((l) => sanitizeBookingSnapshotNoNet(l)) : [];
  const productTitle = stripNetPriceLinesFromBookingText(src.productTitle || src.hotelName || src.title || '');
  const roomName = stripNetPriceLinesFromBookingText(src.roomName || '');
  const stayDatesRaw = normalizeBookingTextNfc(
    src.stayDates || ([src.checkIn || src.fromDate, src.checkOut || src.toDate].filter(Boolean).join(' - '))
  ).trim();
  const useDate = normalizeBookingTextNfc(src.useDate || '').trim();
  const dateLabel = stayDatesRaw || useDate;
  const paxSummary = normalizeBookingTextNfc(
    src.paxSummary || (
      src.adults
        ? `${src.adults} người lớn${Number(src.children || 0) > 0 ? `, ${src.children} trẻ em` : ''}${Number(src.roomsCount || src.rooms || 0) > 0 ? ` (${src.roomsCount || src.rooms} phòng)` : ''}`
        : ''
    )
  ).trim();
  const pickupPoint = stripNetPriceLinesFromBookingText(src.pickupPoint || '');
  const priceGroup = stripNetPriceLinesFromBookingText(src.priceGroup || '');
  const guestName = stripNetPriceLinesFromBookingText(src.guestName || '').replace(/\r?\n/g, ' ').trim();

  const rawTotal = src.totalVnd === null || src.totalVnd === undefined || src.totalVnd === ''
    ? NaN
    : Number(src.totalVnd);
  const totalVnd = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : null;
  const priceText = formatVndPrice(totalVnd);

  // T21-M16E: Direct request from Góc làm việc (ctv_corner) starts clean with NO "Phân hệ: Góc CTV" boilerplate
  const isDirectCornerMode = Boolean(
    src.directCornerMode === true
    || (
      entryPoint === 'ctv_corner'
      && !quoteCode
      && cartLines.length === 0
      && (!productTitle || productTitle === 'Yêu cầu đặt dịch vụ từ Góc CTV')
      && !stayDatesRaw
      && !useDate
      && !src.extraBody
    )
  );

  let bodyText = '';
  if (isDirectCornerMode) {
    bodyText = '';
  } else if (cartLines.length > 0 && src.extraBody) {
    const cartLinesBlock = [];
    if (quoteCode) cartLinesBlock.push(`MÃ BÁO GIÁ: ${quoteCode}`);
    cartLinesBlock.push(stripNetPriceLinesFromBookingText(src.extraBody));
    if (guestName) cartLinesBlock.push(`Tên khách: ${guestName}`);
    bodyText = stripNetPriceLinesFromBookingText(cartLinesBlock.join('\n'));
  } else {
    const lines = [];
    if (quoteCode) lines.push(`MÃ BÁO GIÁ: ${quoteCode}`);
    if (entryPoint !== 'ctv_corner') {
      lines.push(`Phân hệ: ${entryPointLabel}`);
    }
    if (productTitle) lines.push(`Sản phẩm: ${productTitle}`);
    if (roomName && !productTitle.toLowerCase().includes(roomName.toLowerCase())) {
      lines.push(`Hạng phòng / Dịch vụ: ${roomName}`);
    }
    if (stayDatesRaw) {
      lines.push(`Thời gian: ${stayDatesRaw}`);
    } else if (useDate) {
      lines.push(`Ngày sử dụng: ${useDate}`);
    }
    if (pickupPoint) lines.push(`Điểm đón: ${pickupPoint}`);
    if (priceGroup) lines.push(`Nhóm giá: ${priceGroup}`);
    if (paxSummary) lines.push(`Số lượng: ${paxSummary}`);
    if (guestName) lines.push(`Tên khách: ${guestName}`);
    lines.push(`Tổng tiền dự kiến: ${priceText}`);
    if (src.extraBody) {
      const cleanExtra = stripNetPriceLinesFromBookingText(src.extraBody);
      if (cleanExtra) lines.push(cleanExtra);
    }
    bodyText = stripNetPriceLinesFromBookingText(lines.join('\n'));
  }

  const explicitReqId = String(src.clientRequestId || src.idempotencyKey || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 80);
  const requestId = explicitReqId || buildClientBookingRequestId({
    entryPoint,
    quoteCode,
    senderKey: src.ctvUid || src.ctvEmail || src.ctvPhone || src.phone || 'ctv',
    itemKey: cartLines.length
      ? cartLines.map((l) => l.cartLineId || l.productId || l.productName).join(',')
      : (src.hotelPublicId || src.hotelId || productTitle || entryPoint),
    hourBucket: src.hourBucket || ''
  });

  const structuredSnapshot = sanitizeBookingSnapshotNoNet({
    entryPoint,
    quoteCode,
    productTitle,
    roomName,
    stayDates: stayDatesRaw,
    useDate,
    dateLabel,
    paxSummary,
    pickupPoint,
    priceGroup,
    totalVnd,
    priceText,
    cartLines: cartLines.length ? cartLines : undefined,
    serviceCount: cartLines.length || (productTitle ? 1 : 0),
    checkIn: src.checkIn || src.fromDate || '',
    checkOut: src.checkOut || src.toDate || '',
    roomsCount: Number(src.roomsCount || src.rooms || 0) || null,
    nightsCount: Number(src.nightsCount || src.nights || 0) || null,
    adults: Number(src.adults || 0) || null,
    children: Number(src.children || 0) || null
  });

  return {
    entryPoint,
    entryPointLabel,
    directCornerMode: isDirectCornerMode,
    quoteCode,
    sourceQuoteCode: quoteCode,
    cartLines,
    serviceCount: cartLines.length || (productTitle ? 1 : 0),
    productTitle,
    roomName,
    stayDates: stayDatesRaw,
    useDate,
    paxSummary,
    guestName,
    totalVnd,
    priceText,
    bodyText,
    requestId,
    idempotencyKey: requestId,
    structuredSnapshot
  };
}

const MODAL_CSS = `
dialog.tt-sbm-dialog {
  width: min(540px, calc(100vw - 20px));
  max-width: 100%;
  max-height: calc(100dvh - 20px);
  margin: auto;
  padding: 0;
  border: 1px solid #dce6e1;
  border-radius: 20px;
  background: #ffffff;
  color: #162621;
  box-shadow: 0 22px 54px rgba(15, 36, 30, 0.24);
  overflow: hidden;
  font-family: inherit;
}
dialog.tt-sbm-dialog::backdrop {
  background: rgba(15, 36, 30, 0.52);
  backdrop-filter: blur(2px);
}
.tt-sbm-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 20px);
  background: #ffffff;
}
.tt-sbm-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 18px 18px 10px;
  background: #ffffff;
}
.tt-sbm-header-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.tt-sbm-eyebrow {
  margin: 0 0 2px;
  font-size: 0.72rem;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #9c4a35;
}
.tt-sbm-title {
  margin: 0;
  font-size: 1.32rem;
  font-weight: 800;
  color: #11382e;
  line-height: 1.24;
}
.tt-sbm-subtitle {
  margin: 4px 0 0;
  font-size: 0.85rem;
  color: #5e706a;
  line-height: 1.35;
}
.tt-sbm-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-sbm-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.tt-sbm-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 700;
  background: #eaf4ef;
  color: #14493b;
}
.tt-sbm-badge--quote {
  background: #fef3c7;
  color: #92400e;
}
.tt-sbm-req-id {
  font-size: 0.8rem;
  font-weight: 500;
  color: #63756f;
  white-space: nowrap;
}
.tt-sbm-close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  border: 1px solid #dbe5e0;
  background: #f9fbfa;
  color: #213d35;
  cursor: pointer;
}
.tt-sbm-body {
  padding: 6px 18px 12px;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tt-sbm-info-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.tt-sbm-info-title {
  font-size: 0.94rem;
  font-weight: 750;
  color: #132d26;
}
.tt-sbm-copy-inline {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  background: transparent;
  color: #144b3d;
  font: inherit;
  font-size: 0.84rem;
  font-weight: 700;
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 8px;
}
.tt-sbm-copy-inline:hover {
  background: #eef6f2;
}
.tt-sbm-summary-card {
  border: 1px solid #dfe8e3;
  border-radius: 14px;
  background: #ffffff;
  overflow: hidden;
}
.tt-sbm-svc-list {
  display: flex;
  flex-direction: column;
}
.tt-sbm-svc-item {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-sbm-svc-item + .tt-sbm-svc-item {
  border-top: 1px solid #eaf0ed;
}
.tt-sbm-svc-cat {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #5b6f68;
}
.tt-sbm-svc-name {
  font-size: 1.04rem;
  font-weight: 800;
  color: #113028;
  line-height: 1.28;
  overflow-wrap: anywhere;
}
.tt-sbm-svc-variant {
  font-size: 0.85rem;
  color: #5d706a;
  line-height: 1.35;
}
.tt-sbm-svc-meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
  padding-top: 8px;
  margin-top: 2px;
  border-top: 1px solid #edf2ef;
}
.tt-sbm-svc-meta-lbl {
  font-size: 0.76rem;
  color: #6a7d77;
  line-height: 1.3;
}
.tt-sbm-svc-meta-val {
  font-size: 0.84rem;
  font-weight: 750;
  color: #162e27;
  line-height: 1.35;
  margin-top: 2px;
}
.tt-sbm-svc-item-price {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.8rem;
  color: #4f665f;
  padding-top: 4px;
}
.tt-sbm-svc-item-price strong {
  color: #14493b;
  font-weight: 750;
}
.tt-sbm-total-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  background: #eaf4ef;
  color: #1c4439;
}
.tt-sbm-total-lbl {
  font-size: 0.88rem;
  font-weight: 600;
  color: #26483e;
}
.tt-sbm-total-val {
  font-size: 1.18rem;
  font-weight: 800;
  color: #113d32;
  text-align: right;
  white-space: nowrap;
}
.tt-sbm-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.tt-sbm-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 0.86rem;
  font-weight: 700;
  color: #142f28;
}
.tt-sbm-field-lbl {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  font-size: 0.88rem;
  font-weight: 750;
  color: #142f28;
}
.tt-sbm-opt-tag {
  font-weight: 400;
  color: #6a7d77;
  font-size: 0.83rem;
}
.tt-sbm-field input,
.tt-sbm-field select,
.tt-sbm-field textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #d5e0db;
  border-radius: 12px;
  padding: 10px 12px;
  font: inherit;
  font-weight: 400;
  font-size: 0.9rem;
  color: #162621;
  background: #ffffff;
}
.tt-sbm-field input.tt-sbm-note-input {
  border-width: 0 0 1px 0;
  border-radius: 0;
  border-color: #dce5e0;
  padding: 6px 2px 8px;
  background: transparent;
}
.tt-sbm-field input.tt-sbm-note-input:focus {
  outline: none;
  border-bottom-color: #14493b;
}
.tt-sbm-field textarea {
  min-height: 140px;
  resize: vertical;
  line-height: 1.48;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.84rem;
}
.tt-sbm-offer-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-sbm-voucher-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.tt-sbm-help-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  border: 1px solid #c9d8d1;
  background: #ffffff;
  color: #163a32;
  font-size: 0.8rem;
  font-weight: 800;
  cursor: pointer;
}
.tt-sbm-help-popover {
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid #d1dfd8;
  background: #f8fbf9;
  color: #254038;
  font-size: 0.8rem;
  line-height: 1.45;
}
.tt-sbm-help-popover[hidden] { display: none; }
.tt-sbm-offer-select {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #d5e0db;
  border-radius: 12px;
  padding: 10px 12px;
  font: inherit;
  font-size: 0.9rem;
  background: #ffffff;
  color: #162621;
}
.tt-sbm-hint {
  margin: 0;
  font-size: 0.78rem;
  font-weight: 400;
  color: #5c706a;
  line-height: 1.38;
}
.tt-sbm-advanced {
  border-top: 1px dashed #e2eae6;
  padding-top: 8px;
}
.tt-sbm-advanced > summary {
  cursor: pointer;
  font-size: 0.78rem;
  color: #5b716a;
  font-weight: 600;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.tt-sbm-advanced > summary::-webkit-details-marker { display: none; }
.tt-sbm-advanced-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}
.tt-sbm-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 10px;
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #92400e;
  font-size: 0.82rem;
  line-height: 1.4;
}
.tt-sbm-warning[hidden] { display: none; }
.tt-sbm-offer-notice {
  padding: 9px 11px;
  border-radius: 10px;
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #92400e;
  font-size: 0.82rem;
  font-weight: 600;
  line-height: 1.4;
}
.tt-sbm-offer-notice[hidden] { display: none; }
.tt-sbm-status {
  padding: 9px 11px;
  border-radius: 10px;
  font-size: 0.83rem;
  line-height: 1.4;
  background: #eef6f2;
  border: 1px solid #bdd8cb;
  color: #143a30;
}
.tt-sbm-status[hidden] { display: none; }
.tt-sbm-status.is-error {
  background: #fef2f2;
  border-color: #fca5a5;
  color: #991b1b;
}
.tt-sbm-status.is-warn {
  background: #fffbeb;
  border-color: #fcd34d;
  color: #92400e;
}
.tt-sbm-footer {
  padding: 10px 18px 16px;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.tt-sbm-actions-primary {
  display: flex;
  width: 100%;
}
.tt-sbm-actions-secondary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.tt-sbm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  min-height: 44px;
  padding: 9px 12px;
  border-radius: 12px;
  border: 1px solid #d4dfda;
  background: #ffffff;
  color: #163a32;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.tt-sbm-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.tt-sbm-btn--web {
  min-height: 48px;
  border-radius: 14px;
  background: #113d32;
  border-color: #113d32;
  color: #ffffff;
  font-size: 0.94rem;
}
.tt-sbm-btn--email {
  background: #ffffff;
  border-color: #cfdcd6;
  color: #12332b;
}
.tt-sbm-btn--zalo {
  background: #ffffff;
  border-color: #cfdcd6;
  color: #0068ff;
}
.tt-sbm-copy-btn {
  border: 0;
  background: transparent;
  color: #1d5748;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  padding: 4px 2px;
  text-decoration: underline;
}
.tt-sbm-hotline-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: nowrap;
  padding-top: 4px;
}
.tt-sbm-hotline-label {
  font-size: 0.86rem;
  color: #163a32;
  font-weight: 750;
  white-space: nowrap;
}
.tt-sbm-hotline-actions {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  flex-wrap: nowrap;
}
.tt-sbm-hotline-link,
.tt-sbm-zalo-oa-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 2px 2px;
  font-size: 0.85rem;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}
.tt-sbm-hotline-link {
  color: #14493b;
}
.tt-sbm-zalo-oa-link {
  color: #0068ff;
}
.tt-sbm-track-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid #b9dfcd;
  background: #f2fbf6;
  color: #11382e;
  font-size: 0.84rem;
}
.tt-sbm-track-box[hidden] {
  display: none;
}
.tt-sbm-track-title {
  font-weight: 800;
  color: #11382e;
}
.tt-sbm-track-code {
  font-size: 0.82rem;
  color: #2f5549;
  font-weight: 700;
}
.tt-sbm-track-url-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-sbm-track-link {
  flex: 1 1 200px;
  font-size: 0.8rem;
  color: #0f5132;
  word-break: break-all;
  text-decoration: underline;
}
.tt-sbm-track-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 11px;
  border-radius: 9px;
  border: 1px solid #14493b;
  background: #14493b;
  color: #ffffff;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-sbm-track-copy-btn:hover {
  background: #0f382d;
}
@media (max-width: 600px) {
  .tt-sbm-grid { grid-template-columns: 1fr; }
  dialog.tt-sbm-dialog {
    width: calc(100vw - 14px);
    max-height: calc(100dvh - 14px);
    border-radius: 18px;
  }
  .tt-sbm-header {
    padding: 15px 15px 8px;
  }
  .tt-sbm-body {
    padding: 4px 15px 10px;
  }
  .tt-sbm-footer {
    padding: 8px 15px 14px;
  }
  .tt-sbm-title {
    font-size: 1.24rem;
  }
  .tt-sbm-btn {
    font-size: 0.84rem;
    padding: 8px 8px;
  }
}
`;

function ensureModalStyles(doc) {
  if (!doc || !doc.head || doc.getElementById(MODAL_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = MODAL_STYLE_ID;
  st.textContent = MODAL_CSS;
  doc.head.appendChild(st);
}

function makeSvgIcon(doc, kind, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const node = doc.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  };
  if (kind === 'close') {
    add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
    add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
  } else if (kind === 'warn') {
    add('path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' });
    add('line', { x1: '12', y1: '9', x2: '12', y2: '13' });
    add('line', { x1: '12', y1: '17', x2: '12.01', y2: '17' });
  } else if (kind === 'web') {
    add('line', { x1: '22', y1: '2', x2: '11', y2: '13' });
    add('polygon', { points: '22 2 15 22 11 13 2 9 22 2' });
  } else if (kind === 'email') {
    add('rect', { x: '2', y: '4', width: '20', height: '16', rx: '2' });
    add('path', { d: 'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7' });
  } else if (kind === 'zalo') {
    add('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' });
  } else if (kind === 'copy') {
    add('rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' });
    add('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' });
  } else if (kind === 'building') {
    add('rect', { x: '4', y: '2', width: '16', height: '20', rx: '2' });
    add('path', { d: 'M9 22v-4h6v4' });
    add('line', { x1: '8', y1: '6', x2: '8.01', y2: '6' });
    add('line', { x1: '12', y1: '6', x2: '12.01', y2: '6' });
    add('line', { x1: '16', y1: '6', x2: '16.01', y2: '6' });
    add('line', { x1: '8', y1: '10', x2: '8.01', y2: '10' });
    add('line', { x1: '12', y1: '10', x2: '12.01', y2: '10' });
    add('line', { x1: '16', y1: '10', x2: '16.01', y2: '10' });
    add('line', { x1: '8', y1: '14', x2: '8.01', y2: '14' });
    add('line', { x1: '12', y1: '14', x2: '12.01', y2: '14' });
    add('line', { x1: '16', y1: '14', x2: '16.01', y2: '14' });
  }
  return svg;
}

function parseSimpleDateParts(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return { d: m[3].padStart(2, '0'), m: m[2].padStart(2, '0'), y: m[1] };
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return { d: m[1].padStart(2, '0'), m: m[2].padStart(2, '0'), y: m[3] };
  return null;
}

function formatCompactDateRange(checkIn, checkOut, nights, fallbackText = '') {
  const p1 = parseSimpleDateParts(checkIn);
  const p2 = parseSimpleDateParts(checkOut);
  const nVal = Math.max(0, Math.floor(Number(nights) || 0));
  if (p1 && p2) {
    let range = '';
    if (p1.y === p2.y && p1.m === p2.m) {
      range = `${p1.d} – ${p2.d}/${p2.m}/${p2.y}`;
    } else if (p1.y === p2.y) {
      range = `${p1.d}/${p1.m} – ${p2.d}/${p2.m}/${p2.y}`;
    } else {
      range = `${p1.d}/${p1.m}/${p1.y} – ${p2.d}/${p2.m}/${p2.y}`;
    }
    return nVal > 0 ? `${range} · ${nVal} đêm` : range;
  }
  if (p1) {
    return `${p1.d}/${p1.m}/${p1.y}`;
  }
  const cleanFallback = normalizeBookingTextNfc(fallbackText || '').trim();
  if (!cleanFallback) return 'Theo yêu cầu';
  if (nVal > 0 && !/đêm/i.test(cleanFallback)) {
    return `${cleanFallback} · ${nVal} đêm`;
  }
  return cleanFallback;
}

function buildDisplayServiceCards(draft, opts) {
  if (Array.isArray(draft.cartLines) && draft.cartLines.length > 0) {
    return draft.cartLines.map((ln) => {
      const sType = String(ln.serviceType || 'other').toLowerCase();
      const isStay = sType === 'hotel' || sType === 'combo' || sType === 'allotment';
      const catLabel = normalizeBookingTextNfc(
        ln.serviceLabel || ENTRY_POINT_LABELS[sType] || 'Dịch vụ'
      ).toUpperCase();
      const dateHeading = (ln.checkIn && ln.checkOut) || isStay ? 'Nhận – trả phòng' : 'Ngày sử dụng';
      const dateDisplay = formatCompactDateRange(
        ln.checkIn || ln.useDate || '',
        ln.checkOut || '',
        ln.nights,
        ln.useDate || ln.checkIn || ''
      );
      const paxHeading = isStay ? 'Số phòng & khách' : 'Số lượng & khách';
      const qtyNum = Math.max(1, Number(ln.qty) || 1);
      let paxDisplay = '';
      if (isStay) {
        if (ln.paxSummary && /phòng/i.test(ln.paxSummary)) {
          paxDisplay = ln.paxSummary;
        } else if (ln.paxSummary) {
          paxDisplay = `${qtyNum} phòng · ${ln.paxSummary}`;
        } else {
          paxDisplay = `${qtyNum} phòng`;
        }
      } else {
        paxDisplay = ln.paxSummary ? `${qtyNum} × ${ln.paxSummary}` : `SL: ${qtyNum}`;
      }
      const hasPrice = ln.priceConfirmed !== false && Number.isFinite(Number(ln.totalVnd)) && Number(ln.totalVnd) > 0;
      const priceDisplay = hasPrice
        ? formatVndPrice(ln.totalVnd)
        : normalizeBookingTextNfc(ln.priceStatusLabel || 'Cần Sales kiểm');
      return {
        categoryLabel: catLabel,
        title: normalizeBookingTextNfc(ln.productName || 'Dịch vụ').trim(),
        variant: normalizeBookingTextNfc(ln.roomOrVariant || '').trim(),
        dateHeading,
        dateDisplay,
        paxHeading,
        paxDisplay: normalizeBookingTextNfc(paxDisplay).trim(),
        priceDisplay,
        hasPrice,
        totalVnd: hasPrice ? Math.round(Number(ln.totalVnd)) : null
      };
    });
  }

  if (!draft.directCornerMode && draft.productTitle) {
    const isStay = draft.entryPoint === 'hotel' || draft.entryPoint === 'combo' || draft.entryPoint === 'allotment' || draft.entryPoint === 'commit_voucher';
    const checkIn = String(opts.checkIn || opts.fromDate || '').trim();
    const checkOut = String(opts.checkOut || opts.toDate || '').trim();
    const nights = Number(opts.nightsCount || opts.nights || 0) || 0;
    const rooms = Number(opts.roomsCount || opts.rooms || 0) || 0;
    const dateHeading = (checkIn && checkOut) || draft.stayDates ? 'Nhận – trả phòng' : 'Ngày sử dụng';
    const dateDisplay = formatCompactDateRange(checkIn || draft.useDate, checkOut, nights, draft.stayDates || draft.useDate);
    const paxHeading = isStay ? 'Số phòng & khách' : 'Số lượng & khách';
    let paxDisplay = draft.paxSummary || '';
    if (isStay && rooms > 0 && paxDisplay && !/phòng/i.test(paxDisplay)) {
      paxDisplay = `${rooms} phòng · ${paxDisplay}`;
    } else if (!paxDisplay && rooms > 0) {
      paxDisplay = `${rooms} phòng`;
    }
    return [{
      categoryLabel: normalizeBookingTextNfc(draft.entryPointLabel || 'Dịch vụ').toUpperCase(),
      title: draft.productTitle,
      variant: draft.roomName || '',
      dateHeading,
      dateDisplay,
      paxHeading,
      paxDisplay: paxDisplay || 'Theo yêu cầu',
      priceDisplay: draft.priceText,
      hasPrice: draft.totalVnd !== null,
      totalVnd: draft.totalVnd
    }];
  }

  return [];
}

function computeSummaryTotalDisplay(draft, displayCards) {
  if (Array.isArray(draft.cartLines) && draft.cartLines.length > 0) {
    let confirmedSum = 0;
    let confirmedCount = 0;
    let pendingCount = 0;
    for (const c of displayCards) {
      if (c.hasPrice && c.totalVnd > 0) {
        confirmedSum += c.totalVnd;
        confirmedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
    if (confirmedCount > 0 && pendingCount > 0) {
      return `${formatVndPrice(confirmedSum)} (+ ${pendingCount} mục Cần Sales kiểm)`;
    }
    if (confirmedCount > 0) return formatVndPrice(confirmedSum);
    return 'Nhờ Sales xác nhận';
  }
  return draft.priceText;
}

function buildZaloDeepLink(salesRecord) {
  const phone = normalizePhoneDigits(salesRecord?.zaloPhone || salesRecord?.phone || '');
  if (phone && phone.length >= 9) return `https://zalo.me/${encodeURIComponent(phone)}`;
  return 'https://chat.zalo.me/';
}

const DIRECT_REDEEM_TIERS = Object.freeze([
  Object.freeze({ points: 50, valueVnd: 50000 }),
  Object.freeze({ points: 100, valueVnd: 100000 }),
  Object.freeze({ points: 150, valueVnd: 150000 }),
  Object.freeze({ points: 200, valueVnd: 200000 })
]);

export function openSharedBookingRequestModal(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const draft = buildSharedBookingRequestDraft(opts);

  if (typeof document === 'undefined' || opts.headless === true || opts.forceFallback === true) {
    if (typeof opts.onFallback === 'function') {
      return opts.onFallback(draft);
    }
    return draft;
  }

  const doc = opts.document || document;
  ensureModalStyles(doc);

  const prev = doc.getElementById(MODAL_DOM_ID);
  if (prev) prev.remove();

  const effectiveSalesSource = resolveFallbackActiveSalesList(opts);
  const salesState = normalizeSalesList(
    effectiveSalesSource,
    opts.assignedSalesEmail || '',
    opts.assignedSalesName || ''
  );

  const rawVouchers = Array.isArray(opts.availableVouchers)
    ? opts.availableVouchers
    : (Array.isArray(opts.vouchers) ? opts.vouchers : []);
  const usablePoints = Math.max(0, Math.floor(Number(opts.usablePoints ?? opts.loyaltySummary?.usablePoints ?? 0) || 0));
  const pointDebt = Math.max(0, Math.floor(Number(opts.pointDebt ?? opts.loyaltySummary?.pointDebt ?? 0) || 0));
  const sourceType = resolveBookingSourceType(opts);
  const referralStaffCode = resolveBookingReferralStaffCode(opts);
  const isCtvLoggedIn = sourceType === 'CTV';
  const eligibleVouchers = rawVouchers
    .filter((v) => v && typeof v === 'object')
    .map((v) => {
      const code = String(v.voucherCode || v.code || '').trim().toUpperCase();
      const rawSt = String(v.status || v.state || 'AVAILABLE').trim().toUpperCase();
      const rawSrc = String(v.sourceType || '').trim().toUpperCase();
      const sourceType = (rawSrc === 'BIRTHDAY' || /^BDAY\d{4}-/i.test(code))
        ? 'BIRTHDAY'
        : (rawSrc === 'WELCOME' ? 'WELCOME' : 'POINT_REDEEM');
      const valueVnd = Math.max(0, Math.round(Number(v.valueVnd || 0) || 0));
      const minOrderVnd = Math.max(0, Math.round(Number(v.minOrderVnd || (sourceType === 'BIRTHDAY' ? 1000000 : 0)) || 0));
      const expMs = v.expiresAt ? Date.parse(String(v.expiresAt)) : NaN;
      const expired = Number.isFinite(expMs) && expMs <= Date.now();
      return {
        code,
        title: normalizeBookingTextNfc(v.title || v.name || (sourceType === 'BIRTHDAY' ? 'Voucher Sinh nhật' : 'Voucher đổi điểm')).trim(),
        sourceType,
        valueVnd,
        minOrderVnd,
        available: !expired && (rawSt === 'AVAILABLE' || rawSt === 'ACTIVE' || rawSt === '')
      };
    })
    .filter((v) => v.code && v.available);

  const isCompactServiceMode = !draft.directCornerMode;
  const displayCards = buildDisplayServiceCards(draft, opts);
  const initialSalesNote = stripNetPriceLinesFromBookingText(opts.salesNote || '').replace(/\r?\n/g, ' ').trim();

  const state = {
    requestId: draft.requestId,
    idempotencyKey: draft.idempotencyKey,
    sourceType,
    referralStaffCode,
    publicTrackUrl: '',
    entryPoint: draft.entryPoint,
    quoteCode: draft.quoteCode,
    guestName: draft.guestName,
    salesNote: initialSalesNote,
    bodyText: initialSalesNote && isCompactServiceMode
      ? syncSalesNoteInBookingText(draft.bodyText, initialSalesNote)
      : draft.bodyText,
    selectedSalesEmail: salesState.defaultSelectedEmail,
    selectedVoucherOption: '',
    appliedVoucherCode: '',
    appliedVoucherSourceType: '',
    appliedVoucherValueVnd: 0,
    directRedeemPoints: 0,
    directRedeemValueVnd: 0,
    manualEditDiverged: false,
    mismatchReasons: [],
    channelsDispatched: [],
    submitting: false,
    lastResponse: null,
    lastOfferStripNotice: ''
  };

  const dialog = doc.createElement('dialog');
  dialog.id = MODAL_DOM_ID;
  dialog.className = 'tt-sbm-dialog';
  dialog.dataset.entryPoint = draft.entryPoint;
  dialog.dataset.requestId = state.requestId;
  dialog.dataset.layoutMode = isCompactServiceMode ? 'compact_cart_v28' : 'direct_corner';
  dialog.setAttribute('aria-label', 'Gửi yêu cầu tới Sales');

  const shell = doc.createElement('div');
  shell.className = 'tt-sbm-shell';

  // Header (IMG_09)
  const header = doc.createElement('div');
  header.className = 'tt-sbm-header';
  const headerTop = doc.createElement('div');
  headerTop.className = 'tt-sbm-header-top';

  const headLeft = doc.createElement('div');
  const eyebrowEl = doc.createElement('p');
  eyebrowEl.className = 'tt-sbm-eyebrow';
  eyebrowEl.dataset.ttSbm = 'eyebrow';
  eyebrowEl.textContent = 'ĐẶT DỊCH VỤ';

  const titleEl = doc.createElement('h3');
  titleEl.className = 'tt-sbm-title';
  titleEl.dataset.ttSbm = 'title';
  titleEl.textContent = 'Gửi yêu cầu tới Sales';

  const subtitleEl = doc.createElement('p');
  subtitleEl.className = 'tt-sbm-subtitle';
  subtitleEl.dataset.ttSbm = 'subtitle';
  subtitleEl.textContent = 'Kiểm tra thông tin trước khi gửi yêu cầu nhé!';
  headLeft.append(eyebrowEl, titleEl, subtitleEl);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'tt-sbm-close';
  closeBtn.dataset.ttSbm = 'btn-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.appendChild(makeSvgIcon(doc, 'close', 18));
  headerTop.append(headLeft, closeBtn);

  const metaRow = doc.createElement('div');
  metaRow.className = 'tt-sbm-meta-row';
  const badges = doc.createElement('div');
  badges.className = 'tt-sbm-badges';

  const countPill = doc.createElement('span');
  countPill.className = 'tt-sbm-badge';
  countPill.dataset.ttSbm = 'cart-count-badge';
  countPill.textContent = draft.serviceCount > 0
    ? `${draft.serviceCount} dịch vụ`
    : draft.entryPointLabel;
  badges.appendChild(countPill);

  if (draft.quoteCode) {
    const quoteBadge = doc.createElement('span');
    quoteBadge.className = 'tt-sbm-badge tt-sbm-badge--quote';
    quoteBadge.dataset.ttSbm = 'quote-code-badge';
    quoteBadge.textContent = `Báo giá: ${draft.quoteCode}`;
    badges.appendChild(quoteBadge);
  }

  const reqBadge = doc.createElement('span');
  reqBadge.className = 'tt-sbm-req-id';
  reqBadge.dataset.ttSbm = 'request-id-badge';
  reqBadge.textContent = `Mã yêu cầu: ${state.requestId}`;

  metaRow.append(badges, reqBadge);
  header.append(headerTop, metaRow);

  // Body
  const body = doc.createElement('div');
  body.className = 'tt-sbm-body';

  // Sales Selector (always mounted for StaffDirectoryRules normalization & Sales switching)
  const salesField = doc.createElement('label');
  salesField.className = 'tt-sbm-field';
  salesField.textContent = 'Sales tiếp nhận';
  const salesSelect = doc.createElement('select');
  salesSelect.dataset.ttSbm = 'sales-select';
  for (const s of salesState.sales) {
    const opt = doc.createElement('option');
    opt.value = s.email;
    opt.textContent = s.isDefault ? `${s.name} (Sales phụ trách)` : `${s.name} (${s.email})`;
    salesSelect.appendChild(opt);
  }
  const adminOpt = doc.createElement('option');
  adminOpt.value = ADMIN_QUEUE_VALUE;
  adminOpt.textContent = 'Hàng chờ Quản trị (Admin phân công Sales)';
  salesSelect.appendChild(adminOpt);
  salesSelect.value = state.selectedSalesEmail;
  salesField.appendChild(salesSelect);
  if (salesState.hasAssignedActiveSales) {
    const salesOverrideNote = doc.createElement('small');
    salesOverrideNote.className = 'tt-sbm-sales-note';
    salesOverrideNote.dataset.ttSbm = 'sales-override-note';
    salesOverrideNote.style.display = 'block';
    salesOverrideNote.style.marginTop = '4px';
    salesOverrideNote.style.fontSize = '12px';
    salesOverrideNote.style.color = '#5b6762';
    salesOverrideNote.textContent = 'Không đổi Sales quản lý lâu dài — chọn Sales khác chỉ áp dụng cho yêu cầu này.';
    salesField.appendChild(salesOverrideNote);
  }

  // Editable raw textarea (directly visible in directCornerMode; synced & inside collapsed details in compact mode)
  const textField = doc.createElement('label');
  textField.className = 'tt-sbm-field';
  textField.textContent = 'Nội dung gửi Sales';
  const textarea = doc.createElement('textarea');
  textarea.dataset.ttSbm = 'body-textarea';
  textarea.maxLength = 4000;
  textarea.placeholder = CTV_DIRECT_REQUEST_PLACEHOLDER;
  textarea.value = state.bodyText;
  textField.appendChild(textarea);

  // Copy button (positioned in Thông tin gửi Sales header matching IMG_09)
  const copyBtn = doc.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'tt-sbm-copy-inline';
  copyBtn.dataset.ttSbm = 'btn-copy';
  const copyLbl = doc.createElement('span');
  copyLbl.textContent = 'Sao chép';
  copyBtn.append(makeSvgIcon(doc, 'copy', 15), copyLbl);

  // Optional Guest Name (IMG_09: direct clean input, zero pink box)
  const guestField = doc.createElement('label');
  guestField.className = 'tt-sbm-field';
  const guestLblRow = doc.createElement('span');
  guestLblRow.className = 'tt-sbm-field-lbl';
  const guestStrong = doc.createElement('span');
  guestStrong.textContent = 'Tên khách';
  const guestOptTag = doc.createElement('span');
  guestOptTag.className = 'tt-sbm-opt-tag';
  guestOptTag.textContent = '(tùy chọn)';
  guestLblRow.append(guestStrong, guestOptTag);
  const guestInput = doc.createElement('input');
  guestInput.type = 'text';
  guestInput.maxLength = 120;
  guestInput.value = state.guestName;
  guestInput.placeholder = 'Nhập tên khách';
  guestInput.dataset.ttSbm = 'guest-name';
  guestField.append(guestLblRow, guestInput);

  // Voucher / Point-redeem selector (IMG_09 + T26-M02 + [5.1])
  let voucherSelect = null;
  let voucherSelectedNote = null;
  let voucherBox = null;
  const shouldRenderOfferSelector = isCompactServiceMode || opts.showOfferSelector === true;
  if (shouldRenderOfferSelector) {
    voucherBox = doc.createElement('div');
    voucherBox.className = 'tt-sbm-offer-block';
    voucherBox.dataset.ttSbm = 'ctv-voucher-box';

    const vHead = doc.createElement('div');
    vHead.className = 'tt-sbm-voucher-head';
    const vTitle = doc.createElement('span');
    vTitle.className = 'tt-sbm-field-lbl';
    vTitle.textContent = 'Ưu đãi';
    const vHelpBtn = doc.createElement('button');
    vHelpBtn.type = 'button';
    vHelpBtn.className = 'tt-sbm-help-btn';
    vHelpBtn.dataset.ttSbm = 'voucher-help-btn';
    vHelpBtn.setAttribute('aria-label', 'Hướng dẫn áp dụng voucher và đổi điểm trên Web');
    vHelpBtn.setAttribute('aria-expanded', 'false');
    vHelpBtn.textContent = '?';
    vHead.append(vTitle, vHelpBtn);

    const vHelpPop = doc.createElement('div');
    vHelpPop.className = 'tt-sbm-help-popover';
    vHelpPop.dataset.ttSbm = 'voucher-help-popover';
    vHelpPop.setAttribute('role', 'region');
    vHelpPop.hidden = true;
    const vHelpCopy = doc.createElement('p');
    vHelpCopy.style.margin = '0 0 6px';
    vHelpCopy.setAttribute('data-offer-help-copy', '1');
    vHelpCopy.textContent = CTV_OFFER_HELP_TEXT_MUC_E;
    const vRulesDetail = doc.createElement('div');
    vRulesDetail.setAttribute('data-loyalty-rules-inline-detail', '1');
    vRulesDetail.hidden = true;
    vRulesDetail.style.cssText = 'margin-top:6px;padding-top:6px;border-top:1px dashed #c6d7cf;font-size:0.78rem;color:#3f5c53';
    vRulesDetail.textContent = 'Quy chế điểm & hạng: Tối đa 1 ưu đãi/đơn, không cộng dồn, không quy đổi tiền mặt hoặc trả lại tiền thừa. Đơn ngoài Web/Zalo không áp dụng ưu đãi. Voucher sinh nhật áp dụng đơn Khách sạn/Villa/Combo từ 1.000.000đ trong 30 ngày.';
    const vRulesLink = doc.createElement('button');
    vRulesLink.type = 'button';
    vRulesLink.className = 'tt-sbm-copy-btn';
    vRulesLink.setAttribute('data-loyalty-rules-link', '1');
    vRulesLink.textContent = LOYALTY_RULES_LINK_LABEL;
    vRulesLink.addEventListener('click', () => {
      if (typeof opts.onOpenLoyaltyRules === 'function') {
        opts.onOpenLoyaltyRules();
        return;
      }
      vRulesDetail.hidden = !vRulesDetail.hidden;
    });
    vHelpPop.append(vHelpCopy, vRulesLink, vRulesDetail);

    vHelpBtn.addEventListener('click', () => {
      const nextOpen = vHelpPop.hidden;
      vHelpPop.hidden = !nextOpen;
      vHelpBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    voucherSelect = doc.createElement('select');
    voucherSelect.className = 'tt-sbm-offer-select';
    voucherSelect.dataset.ttSbm = 'voucher-select';
    voucherSelect.setAttribute('aria-label', 'Ưu đãi');

    const noneOpt = doc.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'Không áp dụng ưu đãi';
    voucherSelect.appendChild(noneOpt);

    if (eligibleVouchers.length > 0) {
      const vcGroup = doc.createElement('optgroup');
      vcGroup.label = 'Voucher khả dụng (Sinh nhật / Đổi điểm)';
      for (const vc of eligibleVouchers) {
        const opt = doc.createElement('option');
        opt.value = `voucher:${vc.code}`;
        const belowMin = vc.minOrderVnd > 0 && draft.totalVnd !== null && draft.totalVnd < vc.minOrderVnd;
        const valTxt = vc.valueVnd > 0 ? ` (-${formatVndPrice(vc.valueVnd)})` : '';
        opt.textContent = `${vc.code} · ${vc.title}${valTxt}${belowMin ? ` [Cần đơn >= ${formatVndPrice(vc.minOrderVnd)}]` : ''}`;
        if (belowMin) opt.disabled = true;
        vcGroup.appendChild(opt);
      }
      voucherSelect.appendChild(vcGroup);
    }

    if (isCtvLoggedIn) {
      const rdGroup = doc.createElement('optgroup');
      rdGroup.label = `Đổi điểm trực tiếp (Khả dụng: ${usablePoints} điểm · 1 điểm = 1.000đ)`;
      for (const tier of DIRECT_REDEEM_TIERS) {
        const opt = doc.createElement('option');
        opt.value = `redeem:${tier.points}`;
        const lockedDebt = pointDebt > 0;
        const notEnough = usablePoints < tier.points;
        let suffix = '';
        if (lockedDebt) suffix = ` [Khóa do công nợ ${pointDebt} điểm]`;
        else if (notEnough) suffix = ` [Cần thêm ${tier.points - usablePoints} điểm]`;
        opt.textContent = `Đổi ${tier.points} điểm -> Giảm ${formatVndPrice(tier.valueVnd)}${suffix}`;
        if (lockedDebt || notEnough) opt.disabled = true;
        rdGroup.appendChild(opt);
      }
      voucherSelect.appendChild(rdGroup);
    }

    voucherSelectedNote = doc.createElement('p');
    voucherSelectedNote.className = 'tt-sbm-hint';
    voucherSelectedNote.dataset.ttSbm = 'voucher-selected-note';
    voucherSelectedNote.textContent = OFFER_WEB_ONLY_CAPTION;

    const syncVoucherChoice = () => {
      const val = String(voucherSelect.value || '').trim();
      state.selectedVoucherOption = val;
      state.appliedVoucherCode = '';
      state.appliedVoucherSourceType = '';
      state.appliedVoucherValueVnd = 0;
      state.directRedeemPoints = 0;
      state.directRedeemValueVnd = 0;
      if (val.startsWith('voucher:')) {
        const code = val.slice('voucher:'.length);
        const found = eligibleVouchers.find((v) => v.code === code);
        if (found) {
          state.appliedVoucherCode = found.code;
          state.appliedVoucherSourceType = found.sourceType;
          state.appliedVoucherValueVnd = found.valueVnd;
        }
      } else if (val.startsWith('redeem:')) {
        const pts = Number(val.slice('redeem:'.length));
        const tier = DIRECT_REDEEM_TIERS.find((t) => t.points === pts);
        if (tier && pointDebt === 0 && usablePoints >= tier.points) {
          state.directRedeemPoints = tier.points;
          state.directRedeemValueVnd = tier.valueVnd;
        }
      }
      voucherSelectedNote.textContent = OFFER_WEB_ONLY_CAPTION;
    };
    voucherSelect.addEventListener('change', syncVoucherChoice);

    voucherBox.append(vHead, vHelpPop, voucherSelect, voucherSelectedNote);
  }

  // Optional direct Sales Note (IMG_09: direct input, zero pink box)
  let salesNoteInput = null;
  let salesNoteField = null;
  if (isCompactServiceMode) {
    salesNoteField = doc.createElement('label');
    salesNoteField.className = 'tt-sbm-field';
    const noteLblRow = doc.createElement('span');
    noteLblRow.className = 'tt-sbm-field-lbl';
    const noteStrong = doc.createElement('span');
    noteStrong.textContent = 'Ghi chú cho Sales';
    const noteOptTag = doc.createElement('span');
    noteOptTag.className = 'tt-sbm-opt-tag';
    noteOptTag.textContent = '(tùy chọn)';
    noteLblRow.append(noteStrong, noteOptTag);
    salesNoteInput = doc.createElement('input');
    salesNoteInput.type = 'text';
    salesNoteInput.className = 'tt-sbm-note-input';
    salesNoteInput.maxLength = 500;
    salesNoteInput.value = state.salesNote;
    salesNoteInput.placeholder = 'Nhập ghi chú...';
    salesNoteInput.dataset.ttSbm = 'sales-note';
    salesNoteField.append(noteLblRow, salesNoteInput);
  }

  // Manual-Edit Mismatch Warning (non-blocking)
  const warnBox = doc.createElement('div');
  warnBox.className = 'tt-sbm-warning';
  warnBox.dataset.ttSbm = 'mismatch-warning';
  warnBox.setAttribute('role', 'alert');
  warnBox.hidden = true;
  const warnTextEl = doc.createElement('span');
  warnTextEl.textContent = MANUAL_EDIT_MISMATCH_WARNING;
  warnBox.append(makeSvgIcon(doc, 'warn'), warnTextEl);

  // [5.1] Inline concise notice when offer is stripped on Email/Zalo
  const offerStripNotice = doc.createElement('div');
  offerStripNotice.className = 'tt-sbm-offer-notice';
  offerStripNotice.dataset.ttSbm = 'offer-strip-notice';
  offerStripNotice.setAttribute('role', 'status');
  offerStripNotice.hidden = true;

  // Delivery Status Box
  const statusBox = doc.createElement('div');
  statusBox.className = 'tt-sbm-status';
  statusBox.dataset.ttSbm = 'status-box';
  statusBox.setAttribute('role', 'status');
  statusBox.hidden = true;

  // M34.01: Secure Tracking Link Box (for RETAIL / when server returns publicTrackUrl)
  const trackBox = doc.createElement('div');
  trackBox.className = 'tt-sbm-track-box';
  trackBox.dataset.ttSbm = 'public-track-box';
  trackBox.hidden = true;
  const trackTitle = doc.createElement('div');
  trackTitle.className = 'tt-sbm-track-title';
  trackTitle.textContent = 'Đường link theo dõi hồ sơ bảo mật';
  const trackCodeEl = doc.createElement('div');
  trackCodeEl.className = 'tt-sbm-track-code';
  trackCodeEl.dataset.ttSbm = 'public-track-code';
  const trackUrlRow = doc.createElement('div');
  trackUrlRow.className = 'tt-sbm-track-url-row';
  const trackLinkEl = doc.createElement('a');
  trackLinkEl.className = 'tt-sbm-track-link';
  trackLinkEl.dataset.ttSbm = 'public-track-link';
  trackLinkEl.target = '_blank';
  trackLinkEl.rel = 'noopener noreferrer';
  const trackCopyBtn = doc.createElement('button');
  trackCopyBtn.type = 'button';
  trackCopyBtn.className = 'tt-sbm-track-copy-btn';
  trackCopyBtn.dataset.ttSbm = 'btn-copy-track-url';
  const trackCopyLbl = doc.createElement('span');
  trackCopyLbl.textContent = 'Sao chép link';
  trackCopyBtn.append(makeSvgIcon(doc, 'copy', 14), trackCopyLbl);
  const trackHint = doc.createElement('div');
  trackHint.className = 'tt-sbm-hint';
  trackHint.textContent = 'Lưu lại link này để xem tiến độ xử lý, bấm Chốt đơn hoặc Gửi phản hồi trực tiếp mà không cần tạo yêu cầu mới.';
  trackUrlRow.append(trackLinkEl, trackCopyBtn);
  trackBox.append(trackTitle, trackCodeEl, trackUrlRow, trackHint);

  const getSelectedSalesRecord = () => {
    const val = salesSelect.value;
    if (!val || val === ADMIN_QUEUE_VALUE) {
      return { email: '', name: 'Chờ Quản trị phân công', zaloPhone: '', phone: '', isAdminQueue: true };
    }
    const found = salesState.sales.find((s) => s.email === val);
    return found ? { ...found, isAdminQueue: false } : { email: val, name: val, zaloPhone: '', phone: '', isAdminQueue: false };
  };

  let advancedSummaryEl = null;

  if (isCompactServiceMode) {
    // Upper section: Thông tin gửi Sales + Sao chép + Service Card(s) + Tổng tiền dự kiến
    const infoHead = doc.createElement('div');
    infoHead.className = 'tt-sbm-info-head';
    const infoTitle = doc.createElement('span');
    infoTitle.className = 'tt-sbm-info-title';
    infoTitle.dataset.ttSbm = 'info-heading';
    infoTitle.textContent = 'Thông tin gửi Sales';
    infoHead.append(infoTitle, copyBtn);
    body.appendChild(infoHead);

    if (displayCards.length > 0) {
      const summaryCard = doc.createElement('div');
      summaryCard.className = 'tt-sbm-summary-card';
      summaryCard.dataset.ttSbm = 'service-summary-card';

      const svcList = doc.createElement('div');
      svcList.className = 'tt-sbm-svc-list';
      for (const item of displayCards) {
        const cardItem = doc.createElement('div');
        cardItem.className = 'tt-sbm-svc-item';
        cardItem.dataset.ttSbm = 'service-item';

        const catRow = doc.createElement('div');
        catRow.className = 'tt-sbm-svc-cat';
        catRow.append(makeSvgIcon(doc, 'building', 14), doc.createTextNode(item.categoryLabel));
        cardItem.appendChild(catRow);

        const nameEl = doc.createElement('div');
        nameEl.className = 'tt-sbm-svc-name';
        nameEl.textContent = item.title;
        cardItem.appendChild(nameEl);

        if (item.variant) {
          const varEl = doc.createElement('div');
          varEl.className = 'tt-sbm-svc-variant';
          varEl.textContent = item.variant;
          cardItem.appendChild(varEl);
        }

        const metaGrid = doc.createElement('div');
        metaGrid.className = 'tt-sbm-svc-meta-grid';

        const colDate = doc.createElement('div');
        const colDateLbl = doc.createElement('div');
        colDateLbl.className = 'tt-sbm-svc-meta-lbl';
        colDateLbl.textContent = item.dateHeading;
        const colDateVal = doc.createElement('div');
        colDateVal.className = 'tt-sbm-svc-meta-val';
        colDateVal.textContent = item.dateDisplay;
        colDate.append(colDateLbl, colDateVal);

        const colPax = doc.createElement('div');
        const colPaxLbl = doc.createElement('div');
        colPaxLbl.className = 'tt-sbm-svc-meta-lbl';
        colPaxLbl.textContent = item.paxHeading;
        const colPaxVal = doc.createElement('div');
        colPaxVal.className = 'tt-sbm-svc-meta-val';
        colPaxVal.textContent = item.paxDisplay;
        colPax.append(colPaxLbl, colPaxVal);

        metaGrid.append(colDate, colPax);
        cardItem.appendChild(metaGrid);

        if (displayCards.length > 1) {
          const itemPriceRow = doc.createElement('div');
          itemPriceRow.className = 'tt-sbm-svc-item-price';
          const pLbl = doc.createElement('span');
          pLbl.textContent = 'Tạm tính mục này';
          const pVal = doc.createElement('strong');
          pVal.textContent = item.priceDisplay;
          itemPriceRow.append(pLbl, pVal);
          cardItem.appendChild(itemPriceRow);
        }

        svcList.appendChild(cardItem);
      }

      const totalBar = doc.createElement('div');
      totalBar.className = 'tt-sbm-total-bar';
      totalBar.dataset.ttSbm = 'total-bar';
      const totalLbl = doc.createElement('span');
      totalLbl.className = 'tt-sbm-total-lbl';
      totalLbl.textContent = 'Tổng tiền dự kiến';
      const totalVal = doc.createElement('strong');
      totalVal.className = 'tt-sbm-total-val';
      totalVal.dataset.ttSbm = 'total-price';
      totalVal.textContent = computeSummaryTotalDisplay(draft, displayCards);
      totalBar.append(totalLbl, totalVal);

      summaryCard.append(svcList, totalBar);
      body.appendChild(summaryCard);
    }

    // Lower compact section: Tên khách -> Ưu đãi -> Ghi chú cho Sales
    body.appendChild(guestField);
    if (voucherBox) body.appendChild(voucherBox);
    if (salesNoteField) body.appendChild(salesNoteField);

    // Collapsed subtle options for switching Sales / inspecting raw text (preserves v6.11.8 & v6.8.29 contracts)
    const advDetails = doc.createElement('details');
    advDetails.className = 'tt-sbm-advanced';
    advDetails.dataset.ttSbm = 'advanced-options';
    advancedSummaryEl = doc.createElement('summary');
    const initSalesRec = getSelectedSalesRecord();
    advancedSummaryEl.textContent = `Sales tiếp nhận: ${initSalesRec.name} · Đổi Sales / sửa nội dung`;
    const advBody = doc.createElement('div');
    advBody.className = 'tt-sbm-advanced-body';
    advBody.append(salesField, textField);
    advDetails.append(advancedSummaryEl, advBody);
    body.append(advDetails, warnBox, offerStripNotice, statusBox, trackBox);
  } else {
    // Direct Góc làm việc mode: exact 3 visible inputs (salesSelect, guestInput, textarea)
    const topGrid = doc.createElement('div');
    topGrid.className = 'tt-sbm-grid';
    topGrid.append(salesField, guestField);
    const infoHead = doc.createElement('div');
    infoHead.className = 'tt-sbm-info-head';
    const infoTitle = doc.createElement('span');
    infoTitle.className = 'tt-sbm-info-title';
    infoTitle.dataset.ttSbm = 'info-heading';
    infoTitle.textContent = 'Thông tin gửi Sales';
    infoHead.append(infoTitle, copyBtn);
    body.append(topGrid, infoHead, textField, warnBox, offerStripNotice, statusBox, trackBox);
  }

  // Footer: Primary full-width Web CTA + 2-column Email/Zalo row + 1-line Hotline/Zalo OA (IMG_09)
  const footer = doc.createElement('div');
  footer.className = 'tt-sbm-footer';

  const makeChannelBtn = (channel, label, cls) => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `tt-sbm-btn ${cls}`;
    btn.dataset.ttSbm = `btn-${channel}`;
    btn.dataset.channel = channel;
    const span = doc.createElement('span');
    span.textContent = label;
    btn.append(makeSvgIcon(doc, channel, 16), span);
    return btn;
  };

  const btnWeb = makeChannelBtn('web', CHANNEL_LABELS.web, 'tt-sbm-btn--web');
  const btnEmail = makeChannelBtn('email', CHANNEL_LABELS.email, 'tt-sbm-btn--email');
  const btnZalo = makeChannelBtn('zalo', CHANNEL_LABELS.zalo, 'tt-sbm-btn--zalo');

  const primaryActions = doc.createElement('div');
  primaryActions.className = 'tt-sbm-actions-primary';
  primaryActions.appendChild(btnWeb);

  const secondaryActions = doc.createElement('div');
  secondaryActions.className = 'tt-sbm-actions-secondary';
  secondaryActions.append(btnEmail, btnZalo);

  const hotlineCfg = getCompanyHotline(opts.directory || null);
  const zaloOaCfg = getCompanyZaloOa(opts.directory || null);
  const hotlineRow = doc.createElement('div');
  hotlineRow.className = 'tt-sbm-hotline-row';
  hotlineRow.dataset.ttSbm = 'hotline-oa-row';
  const hotlineLabel = doc.createElement('span');
  hotlineLabel.className = 'tt-sbm-hotline-label';
  hotlineLabel.dataset.ttSbm = 'hotline-number';
  hotlineLabel.textContent = hotlineCfg.display;
  const hotlineActions = doc.createElement('div');
  hotlineActions.className = 'tt-sbm-hotline-actions';
  const hotlineLink = doc.createElement('a');
  hotlineLink.className = 'tt-sbm-hotline-link tt-hotline-call-btn';
  hotlineLink.dataset.ttSbm = 'btn-hotline';
  hotlineLink.href = hotlineCfg.href;
  hotlineLink.textContent = hotlineCfg.label;
  const zaloOaLink = doc.createElement('a');
  zaloOaLink.className = 'tt-sbm-zalo-oa-link tt-zalo-oa-btn';
  zaloOaLink.dataset.ttSbm = 'btn-zalo-oa';
  zaloOaLink.setAttribute('data-tt-zalo-oa', '1');
  zaloOaLink.href = zaloOaCfg.url;
  zaloOaLink.target = '_blank';
  zaloOaLink.rel = 'noopener noreferrer';
  zaloOaLink.textContent = zaloOaCfg.label;
  hotlineActions.append(hotlineLink, zaloOaLink);
  hotlineRow.append(hotlineLabel, hotlineActions);

  footer.append(primaryActions, secondaryActions, hotlineRow);
  shell.append(header, body, footer);
  dialog.appendChild(shell);

  const updateMismatchUi = () => {
    if (draft.directCornerMode) {
      state.manualEditDiverged = false;
      state.mismatchReasons = [];
      warnBox.hidden = true;
      return;
    }
    const res = detectManualEditMismatch(textarea.value, draft.structuredSnapshot);
    state.manualEditDiverged = res.diverged;
    state.mismatchReasons = res.reasons;
    warnBox.hidden = !res.diverged;
    if (res.diverged) warnTextEl.textContent = res.warningText;
  };

  const showStatus = (msg, tone = 'ok') => {
    statusBox.hidden = false;
    statusBox.className = `tt-sbm-status${tone === 'error' ? ' is-error' : (tone === 'warn' ? ' is-warn' : '')}`;
    statusBox.textContent = normalizeBookingTextNfc(msg);
  };

  const showOfferStripNotice = (msg) => {
    const clean = normalizeBookingTextNfc(msg || '').trim();
    state.lastOfferStripNotice = clean;
    if (!clean) {
      offerStripNotice.hidden = true;
      offerStripNotice.textContent = '';
      return;
    }
    offerStripNotice.hidden = false;
    offerStripNotice.textContent = clean;
  };

  const setButtonsDisabled = (flag) => {
    btnWeb.disabled = flag;
    btnEmail.disabled = flag;
    btnZalo.disabled = flag;
  };

  const hasSelectedOffer = () => Boolean(state.appliedVoucherCode || state.directRedeemPoints > 0);

  const getSelectedWebOfferLabel = () => {
    if (state.appliedVoucherCode) {
      const valTxt = state.appliedVoucherValueVnd > 0 ? ` (-${formatVndPrice(state.appliedVoucherValueVnd)})` : '';
      return `Voucher ${state.appliedVoucherCode}${valTxt}`;
    }
    if (state.directRedeemPoints > 0) {
      return `Đổi ${state.directRedeemPoints} điểm (-${formatVndPrice(state.directRedeemValueVnd)})`;
    }
    return '';
  };

  const buildStandardOutgoingText = (rawBody, salesRec, cleanGuest, { channel = 'copy', cleanNote = '' } = {}) => {
    const isWeb = channel === 'web';
    const sanitizedBody = isWeb
      ? stripNetPriceLinesFromBookingText(rawBody)
      : stripOfferLinesFromBookingText(stripNetPriceLinesFromBookingText(rawBody), state.appliedVoucherCode);
    const webOfferLabel = (isWeb && isCtvLoggedIn) ? getSelectedWebOfferLabel() : '';
    return buildCtvRequestStandardText({
      bodyText: sanitizedBody,
      requestId: state.requestId,
      ctvName: normalizeBookingTextNfc(opts.ctvName || opts.name || '').trim(),
      ctvCode: String(opts.ctvCode || '').trim(),
      ctvPhone: String(opts.phone || opts.ctvPhone || '').trim(),
      salesLabel: salesRec?.name || '',
      guestName: cleanGuest,
      salesNote: cleanNote,
      quoteCode: draft.quoteCode,
      cartLines: draft.cartLines,
      webOfferLabel
    });
  };

  const buildPayloadForChannel = (channel) => {
    const isWeb = channel === 'web';
    const rawCleanBody = stripNetPriceLinesFromBookingText(textarea.value);
    const cleanBody = isWeb
      ? rawCleanBody
      : stripOfferLinesFromBookingText(rawCleanBody, state.appliedVoucherCode);
    const salesRec = getSelectedSalesRecord();
    const cleanGuest = stripNetPriceLinesFromBookingText(guestInput.value).replace(/\r?\n/g, ' ').trim();
    const cleanNote = salesNoteInput
      ? stripNetPriceLinesFromBookingText(salesNoteInput.value).replace(/\r?\n/g, ' ').trim()
      : '';
    const mismatch = draft.directCornerMode
      ? { diverged: false, reasons: [] }
      : detectManualEditMismatch(cleanBody, draft.structuredSnapshot);
    state.manualEditDiverged = mismatch.diverged;
    state.mismatchReasons = mismatch.reasons;
    const standardBodyText = buildStandardOutgoingText(cleanBody, salesRec, cleanGuest, { channel, cleanNote });

    const offerSelectedNow = hasSelectedOffer();
    const canAttachWebVoucher = isWeb && isCtvLoggedIn && offerSelectedNow;
    const appliedVoucherCode = canAttachWebVoucher ? state.appliedVoucherCode : '';
    const appliedVoucherSourceType = canAttachWebVoucher ? state.appliedVoucherSourceType : '';
    const appliedVoucherValueVnd = canAttachWebVoucher ? state.appliedVoucherValueVnd : 0;
    const directRedeemPoints = canAttachWebVoucher ? state.directRedeemPoints : 0;
    const directRedeemValueVnd = canAttachWebVoucher ? state.directRedeemValueVnd : 0;
    const offerStrippedForNonWebChannel = !isWeb && offerSelectedNow;

    return {
      intent: opts.intent || opts.requestKind || 'CONFIRM_BOOKING',
      requestKind: opts.intent || opts.requestKind || 'CONFIRM_BOOKING',
      sourceType: state.sourceType,
      sourceLabel: state.sourceType === 'CTV' ? 'CTV' : 'Khách lẻ',
      ...(state.referralStaffCode ? { referralStaffCode: state.referralStaffCode } : {}),
      entryPoint: draft.entryPoint,
      channel,
      clientRequestId: state.requestId,
      idempotencyKey: state.idempotencyKey,
      quoteCode: draft.quoteCode,
      sourceQuoteCode: draft.sourceQuoteCode || draft.quoteCode,
      quoteVersion: Number(opts.quoteVersion || 1) || 1,
      cartLines: Array.isArray(draft.cartLines) ? draft.cartLines.map((l) => ({ ...l })) : [],
      serviceCount: draft.cartLines?.length || (draft.productTitle ? 1 : 0),
      hotelId: String(opts.hotelId || opts.hotelPublicId || opts.tourId || opts.productId || '').trim(),
      hotelPublicId: String(opts.hotelPublicId || opts.hotelId || opts.tourId || opts.productId || '').trim(),
      tourId: String(opts.tourId || opts.productId || opts.tour?.id || '').trim(),
      productId: String(opts.productId || opts.tourId || opts.tour?.id || '').trim(),
      tetSurchargeApplied: Boolean(opts.tetSurchargeApplied === true),
      tetSurchargeTotalVnd: Math.max(0, Math.round(Number(opts.tetSurchargeTotalVnd || 0) || 0)),
      tetChargeablePax: Math.max(0, Math.floor(Number(opts.tetChargeablePax || 0) || 0)),
      hotelName: draft.productTitle,
      productTitle: draft.productTitle,
      roomName: draft.roomName,
      checkIn: String(opts.checkIn || opts.fromDate || '').trim(),
      checkOut: String(opts.checkOut || opts.toDate || '').trim(),
      useDate: draft.useDate,
      stayDates: draft.stayDates,
      roomsCount: Number(opts.roomsCount || opts.rooms || 1) || 1,
      nightsCount: Number(opts.nightsCount || opts.nights || 0) || 0,
      quotedRoomNights: Number(opts.quotedRoomNights || 0) || 0,
      adults: Number(opts.adults || 2) || 2,
      children: Number(opts.children || 0) || 0,
      childAges: opts.childAges || opts.childrenAges || '',
      guestName: cleanGuest,
      salesNote: cleanNote,
      name: normalizeBookingTextNfc(opts.name || opts.ctvName || cleanGuest || '').trim(),
      ctvUid: String(opts.ctvUid || '').trim(),
      ctvCode: String(opts.ctvCode || '').trim(),
      ctvEmail: String(opts.ctvEmail || '').trim(),
      ctvName: normalizeBookingTextNfc(opts.ctvName || opts.name || '').trim(),
      phone: String(opts.phone || opts.ctvPhone || '').trim(),
      assignedSalesEmail: salesRec.email,
      assignedSalesName: salesRec.name,
      routeToAdminQueue: salesRec.isAdminQueue === true,
      totalVnd: draft.totalVnd,
      priceText: draft.priceText,
      appliedVoucherCode,
      appliedVoucherSourceType,
      appliedVoucherValueVnd,
      directRedeemPoints,
      directRedeemValueVnd,
      ctvWebVoucherSelfSelected: Boolean(appliedVoucherCode || directRedeemPoints > 0),
      offerStrippedForNonWebChannel,
      manualEditDiverged: mismatch.diverged,
      structuredSnapshot: draft.structuredSnapshot,
      summary: cleanBody,
      notes: cleanBody,
      quoteText: cleanBody,
      bodyText: cleanBody,
      standardBodyText
    };
  };

  const copyTextSafe = async (txt) => {
    const clean = stripNetPriceLinesFromBookingText(txt);
    try {
      if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch (_) {}
    return false;
  };

  const submitChannel = async (channel) => {
    if (!SHARED_BOOKING_CHANNELS.includes(channel) || state.submitting) return null;
    const ltGuard = evaluateSharedModalLandtourGuard(opts, draft, textarea.value);
    if (ltGuard.blocked) {
      showStatus(ltGuard.message, 'error');
      return { ok: false, error: ltGuard.errorCode, message: ltGuard.message };
    }
    if (isEmptyOrGreetingOnlyRequestText(textarea.value)) {
      showStatus('Vui lòng nhập nội dung yêu cầu cụ thể trước khi gửi Sales.', 'error');
      return { ok: false, error: 'EMPTY_REQUEST_BODY' };
    }
    state.submitting = true;
    setButtonsDisabled(true);
    updateMismatchUi();

    const payload = buildPayloadForChannel(channel);
    const salesRec = getSelectedSalesRecord();
    const offerStripped = payload.offerStrippedForNonWebChannel === true;
    const stripNoticeText = offerStripped
      ? (channel === 'email' ? OFFER_STRIPPED_EMAIL_NOTICE : OFFER_STRIPPED_ZALO_NOTICE)
      : '';
    showOfferStripNotice(stripNoticeText);

    let result = null;

    try {
      // [5.1] STRICT GUARD: Hold/deduct offer callback may ONLY fire on Web channel, NEVER on Email or Zalo!
      if (channel === 'web' && payload.ctvWebVoucherSelfSelected && typeof opts.onHoldOffer === 'function') {
        await opts.onHoldOffer({
          requestId: state.requestId,
          channel: 'web',
          appliedVoucherCode: payload.appliedVoucherCode,
          appliedVoucherSourceType: payload.appliedVoucherSourceType,
          appliedVoucherValueVnd: payload.appliedVoucherValueVnd,
          directRedeemPoints: payload.directRedeemPoints,
          directRedeemValueVnd: payload.directRedeemValueVnd
        });
      }

      const hasCustomTransport = typeof opts.transport === 'function';
      const hasOnSubmit = typeof opts.onSubmit === 'function';
      const winObj = doc?.defaultView || globalThis?.window || null;
      const isRealBrowserOrigin = Boolean(
        winObj
        && typeof winObj.fetch === 'function'
        && winObj.fetch === globalThis.fetch
        && /^https?:$/i.test(String(winObj.location?.protocol || ''))
      );
      const shouldPostServer = opts.skipServerSubmit !== true
        && (hasCustomTransport || Boolean(opts.endpoint) || !hasOnSubmit || isRealBrowserOrigin);

      if (shouldPostServer) {
        const transport = hasCustomTransport ? opts.transport : globalThis.fetch;
        if (typeof transport !== 'function') {
          throw new Error('Không tìm thấy kết nối mạng để gửi yêu cầu.');
        }
        const headers = { 'Content-Type': 'application/json' };
        let tok = '';
        if (typeof opts.getAuthToken === 'function') {
          tok = String(await opts.getAuthToken().catch(() => '') || '').trim();
        } else if (typeof winObj?.__ttGetFirebaseIdToken === 'function') {
          tok = String(await winObj.__ttGetFirebaseIdToken().catch(() => '') || '').trim();
        } else if (typeof winObj?.firebaseAuth?.currentUser?.getIdToken === 'function') {
          tok = String(await winObj.firebaseAuth.currentUser.getIdToken().catch(() => '') || '').trim();
        }
        if (tok) headers.Authorization = `Bearer ${tok}`;
        try {
          const persona = String((winObj?.sessionStorage || globalThis?.sessionStorage)?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase();
          if (persona) headers['X-TT-Pilot-Persona'] = persona;
        } catch (_) {}
        const res = await transport(opts.endpoint || '/api/submit-ticket', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.message || json?.error || `Lỗi gửi yêu cầu (HTTP ${res.status})`);
        }
        result = json;
        if (hasOnSubmit) {
          try {
            await opts.onSubmit(payload, result);
          } catch (_) {}
        }
      } else if (hasOnSubmit) {
        const customRes = await opts.onSubmit(payload);
        result = customRes && typeof customRes === 'object'
          ? { ok: customRes.ok !== false, requestId: customRes.requestId || state.requestId, ...customRes }
          : { ok: true, requestId: state.requestId };
        if (result.ok === false) {
          throw new Error(result.message || result.error || 'Chưa lưu được yêu cầu trên máy chủ.');
        }
      }

      if (result.requestId) {
        state.requestId = String(result.requestId);
        state.idempotencyKey = state.requestId;
        dialog.dataset.requestId = state.requestId;
        reqBadge.textContent = `Mã yêu cầu: ${result.shortCode || result.requestCode || state.requestId}`;
      }
      const returnedTrackUrl = String(result.publicTrackUrl || result.trackUrl || '').trim();
      if (returnedTrackUrl) {
        state.publicTrackUrl = returnedTrackUrl;
        const displayReqCode = String(result.shortCode || result.requestCode || state.requestId).trim();
        trackCodeEl.textContent = `Mã hồ sơ: ${displayReqCode}`;
        trackLinkEl.href = returnedTrackUrl;
        trackLinkEl.textContent = returnedTrackUrl;
        trackBox.hidden = false;
      }
      if (!state.channelsDispatched.includes(channel)) {
        state.channelsDispatched.push(channel);
      }
      result.offerStripped = offerStripped;
      result.offerStripNotice = stripNoticeText;
      state.lastResponse = result;

      if (channel === 'web') {
        showStatus(`Đã gửi yêu cầu trên Web & bật chuông Sales · Mã yêu cầu: ${state.requestId}`, 'ok');
      } else if (channel === 'email') {
        const emailSent = Boolean(result?.emailDelivery?.sent ?? result?.emailSent);
        const emailReason = String(result?.emailDelivery?.reason || result?.emailReason || '').trim();
        if (emailSent) {
          showStatus(`Đã gửi Email cho Sales & bật chuông thông báo · Mã yêu cầu: ${state.requestId}`, 'ok');
        } else {
          showStatus(
            `Đã tạo mã yêu cầu ${state.requestId} & bật chuông Sales (Email chưa gửi được${emailReason ? `: ${emailReason}` : ''}).`,
            'warn'
          );
        }
      } else if (channel === 'zalo') {
        const zaloText = buildStandardOutgoingText(payload.bodyText, salesRec, payload.guestName, {
          channel: 'zalo',
          cleanNote: payload.salesNote
        });
        const copied = await copyTextSafe(zaloText);
        const zaloUrl = buildZaloDeepLink(salesRec);
        if (typeof opts.openUrl === 'function') {
          opts.openUrl(zaloUrl);
        } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
          try { window.open(zaloUrl, '_blank', 'noopener,noreferrer'); } catch (_) {}
        }
        result.zaloUrl = zaloUrl;
        result.copiedText = copied;
        result.zaloDeliveryStatus = 'opened_client_handoff';
        showStatus(
          `${ZALO_HANDOFF_HONEST_STATUS} (Mã yêu cầu: ${state.requestId}${copied ? ', đã sao chép nội dung' : ''})`,
          'warn'
        );
      }

      if (typeof opts.onSuccess === 'function') {
        opts.onSuccess(result, payload);
      }
      return result;
    } catch (err) {
      showStatus(err?.message || 'Chưa gửi được yêu cầu. Vui lòng thử lại.', 'error');
      return { ok: false, error: err?.message || 'SUBMIT_FAILED' };
    } finally {
      state.submitting = false;
      setButtonsDisabled(false);
    }
  };

  salesSelect.addEventListener('change', () => {
    state.selectedSalesEmail = salesSelect.value;
    if (advancedSummaryEl) {
      const rec = getSelectedSalesRecord();
      advancedSummaryEl.textContent = `Sales tiếp nhận: ${rec.name} · Đổi Sales / sửa nội dung`;
    }
  });

  guestInput.addEventListener('input', () => {
    state.guestName = normalizeBookingTextNfc(guestInput.value).trim();
    if (!draft.directCornerMode) {
      const synced = syncGuestNameInBookingText(textarea.value, state.guestName);
      textarea.value = synced;
      state.bodyText = synced;
      updateMismatchUi();
    }
  });

  if (salesNoteInput) {
    salesNoteInput.addEventListener('input', () => {
      state.salesNote = normalizeBookingTextNfc(salesNoteInput.value).trim();
      const synced = syncSalesNoteInBookingText(textarea.value, state.salesNote);
      textarea.value = synced;
      state.bodyText = synced;
      updateMismatchUi();
    });
  }

  textarea.addEventListener('input', () => {
    state.bodyText = normalizeBookingTextNfc(textarea.value);
    updateMismatchUi();
  });

  btnWeb.addEventListener('click', () => { submitChannel('web'); });
  btnEmail.addEventListener('click', () => { submitChannel('email'); });
  btnZalo.addEventListener('click', () => { submitChannel('zalo'); });

  trackCopyBtn.addEventListener('click', async () => {
    if (!state.publicTrackUrl) return;
    const ok = await copyTextSafe(state.publicTrackUrl);
    trackCopyLbl.textContent = ok ? 'Đã sao chép link' : 'Chưa sao chép được';
    if (ok) {
      showStatus(`Đã sao chép đường link theo dõi hồ sơ ${state.requestId}.`, 'ok');
    }
  });

  copyBtn.addEventListener('click', async () => {
    if (isEmptyOrGreetingOnlyRequestText(textarea.value)) {
      showStatus('Vui lòng nhập nội dung yêu cầu trước khi sao chép.', 'warn');
      return;
    }
    const salesRec = getSelectedSalesRecord();
    const cleanGuest = stripNetPriceLinesFromBookingText(guestInput.value).replace(/\r?\n/g, ' ').trim();
    const cleanNote = salesNoteInput
      ? stripNetPriceLinesFromBookingText(salesNoteInput.value).replace(/\r?\n/g, ' ').trim()
      : '';
    const formatted = buildStandardOutgoingText(textarea.value, salesRec, cleanGuest, {
      channel: 'copy',
      cleanNote
    });
    const ok = await copyTextSafe(formatted);
    showStatus(
      ok
        ? 'Đã sao chép nội dung chuẩn (chưa tạo yêu cầu — bấm gửi để ghi nhận hệ thống).'
        : 'Không thể sao chép tự động — vui lòng bôi đen nội dung ở trên.',
      ok ? 'ok' : 'warn'
    );
  });

  const close = () => {
    try {
      if (typeof dialog.close === 'function') dialog.close();
    } catch (_) {}
    dialog.removeAttribute('open');
    if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
    if (typeof opts.onClose === 'function') opts.onClose({ ...state });
  };

  closeBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    close();
  });

  const initialLtGuard = evaluateSharedModalLandtourGuard(opts, draft, textarea.value);
  if (initialLtGuard.blocked) {
    showStatus(initialLtGuard.message, 'error');
    setButtonsDisabled(true);
    dialog.dataset.landtourBlocked = initialLtGuard.errorCode || '1';
  }

  const mountHost = opts.mountHost || doc.body;
  if (mountHost) mountHost.appendChild(dialog);
  try {
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  } catch (_) {
    dialog.setAttribute('open', '');
  }

  return {
    ...draft,
    dialog,
    close,
    submitChannel,
    getState: () => ({
      ...state,
      selectedSales: getSelectedSalesRecord(),
      bodyText: textarea.value
    }),
    setGuestName: (name) => {
      guestInput.value = String(name ?? '');
      guestInput.dispatchEvent(new Event('input', { bubbles: true }));
    },
    setSalesNote: (note) => {
      if (!salesNoteInput) return;
      salesNoteInput.value = String(note ?? '');
      salesNoteInput.dispatchEvent(new Event('input', { bubbles: true }));
    },
    setBodyText: (txt) => {
      textarea.value = String(txt ?? '');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    },
    selectSales: (emailOrQueue) => {
      salesSelect.value = emailOrQueue || ADMIN_QUEUE_VALUE;
      salesSelect.dispatchEvent(new Event('change', { bubbles: true }));
    },
    selectVoucher: (val) => {
      if (!voucherSelect) return;
      voucherSelect.value = String(val || '');
      voucherSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
}
