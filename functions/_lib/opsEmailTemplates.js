/**
 * Times Travel CTV v6.9 — CHOT Customer HTML Email Templates (16-CHOT & 17-CHOT)
 * Zero-dependency Edge-compatible table-based HTML email generator (Gmail / Outlook / Apple Mail safe).
 *
 * Guarantees:
 *   - max-width: 640px centered desktop card, fluid mobile wrapping
 *   - 100% inline CSS (plus progressive @media query), zero external images/CDNs, zero Unicode emoji
 *   - 16-CHOT: Xác nhận đặt phòng (with CODE)
 *   - 17-CHOT: Xác nhận đặt phòng & yêu cầu thanh toán (with exact MB Bank 9991995119999 / CTY TNHH TIMES TRAVEL VIET NAM)
 *   - Unconfirmed booking template when order/item has NO supplierCodeRef (NEVER claims "✓ Đã xác nhận")
 *   - scrubCustomerEmailForbiddenContent(): strips guest phone numbers, NET/cost/profit/commission lines,
 *     UNC/internal voucher lines, and accounting notes
 */

import { OFFICIAL_COMPANY_PAYMENT_ACCOUNT } from './qrSvgEdge.js';

const VI_WEEKDAYS = Object.freeze([
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy'
]);

const BED_TYPE_LABELS = Object.freeze({
  double: 'Giường đôi (Double)',
  dbl: 'Giường đôi (Double)',
  king: 'Giường đôi (King)',
  queen: 'Giường đôi (Queen)',
  twin: 'Giường đơn (Twin)',
  twn: 'Giường đơn (Twin)',
  triple: 'Phòng 3 giường (Triple)',
  single: 'Giường đơn (Single)',
  bunk: 'Giường tầng (Bunk)',
  run_of_house: 'Theo sắp xếp khách sạn',
  any: 'Theo sắp xếp khách sạn'
});

const FORBIDDEN_LINE_RE = new RegExp(
  [
    '^\\s*(?:[-*•]\\s*)?(?:',
    'gi[aá]\\s*(?:net|v[oố]n|g[oố]c|nh[aậ]p|ncc|cost)',
    '|ti[eề]n\\s*net',
    '|net\\s*(?:price|cost|total|rate|amount)',
    '|unitnet|totalnet',
    '|l[oợ]i\\s*nhu[aậ]n|l[aã]i\\s*(?:r[oò]ng|g[oộ]p|d[uự]\\s*ki[eế]n)?|margin',
    '|hoa\\s*h[oồ]ng|commission|chi[eế]t\\s*kh[aấ]u\\s*n[oộ]i\\s*b[oộ]',
    '|c[oô]ng\\s*n[oợ]\\s*ncc|ph[aả]i\\s*tr[aả]\\s*ncc|chi\\s*ncc',
    '|unc\\b|[uủ]y\\s*nhi[eệ]m\\s*chi',
    '|phi[eế]u\\s*(?:chi|thu)|[dđ][eề]\\s*ngh[iị]\\s*chi',
    '|[aá]p\\s*d[uụ]ng\\s*voucher\\s*s[oố]|voucher\\s*(?:ncc|n[oộ]i\\s*b[oộ])|m[aã]\\s*voucher\\s*n[oộ]i\\s*b[oộ]',
    '|ghi\\s*ch[uú]\\s*(?:cho\\s*)?k[eế]\\s*to[aá]n|accounting\\s*note|accountingnote|hasaccountingnote',
    '|(?:pt|pc|ptc|dnc)\\d{3,}\\b',
    ')'
  ].join(''),
  'iu'
);

const FORBIDDEN_INLINE_LINE_RE = /\b(?:gi[aá]\s*net|unitNet|totalNet|net\s*price|gi[aá]\s*v[oố]n|l[oợ]i\s*nhu[aậ]n|hoa\s*h[oồ]ng|commission|[uủ]y\s*nhi[eệ]m\s*chi|\bUNC\b|phi[eế]u\s*(?:chi|thu)|[dđ][eề]\s*ngh[iị]\s*chi|[aá]p\s*d[uụ]ng\s*voucher\s*s[oố]|ghi\s*ch[uú]\s*(?:cho\s*)?k[eế]\s*to[aá]n|accountingNote)\b/iu;

const PHONE_LABEL_AND_NUM_RE = /(?:[-–—|,(]\s*)?(?:s[dđ]t|s[oố]\s*[dđ]i[eệ]n\s*tho[aạ]i|[dđ]i[eệ]n\s*tho[aạ]i|phone|tel|hotline|mobile|zalo)\s*[:：\-]?\s*(?:\+?84|0)\s*[35789](?:[\s.\-]*\d){7,9}\s*\)?/giu;
const STANDALONE_VN_PHONE_RE = /(?<!\d)(?:\+?84[\s.\-]?|0)[35789](?:[\s.\-]?\d){8}(?!\d)/g;
const STANDALONE_INTL_PHONE_RE = /(?<!\d)\+\d{1,3}[\s.\-]?\d{2,4}[\s.\-]?\d{3,4}[\s.\-]?\d{3,4}(?!\d)/g;
const INTERNAL_VOUCHER_TOKEN_RE = /\b(?:UNC[\-_]?\d{2,}|DNC\d{3,}|PC\d{3,}|PT\d{3,}|PTC\d{3,}|VOUCHER[\-_][A-Z0-9\-]+)\b/gi;

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Strip guest phone numbers, NET/cost/profit/commission lines, UNC/internal voucher lines,
 * and accounting notes from any customer-facing text.
 * Preserves official company account 9991995119999, dates, and VND amounts cleanly.
 */
export function scrubCustomerEmailForbiddenContent(text, { accountingNote = '' } = {}) {
  let out = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!out.trim()) return '';

  const noteNeedle = String(accountingNote || '').trim();
  if (noteNeedle && noteNeedle.length >= 3) {
    out = out.split(noteNeedle).join('');
  }

  const keptLines = [];
  for (const rawLine of out.split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed && (FORBIDDEN_LINE_RE.test(trimmed) || FORBIDDEN_INLINE_LINE_RE.test(trimmed))) {
      continue;
    }
    let cleaned = rawLine
      .replace(PHONE_LABEL_AND_NUM_RE, '')
      .replace(STANDALONE_VN_PHONE_RE, '')
      .replace(STANDALONE_INTL_PHONE_RE, '')
      .replace(INTERNAL_VOUCHER_TOKEN_RE, '');

    // Clean leftover punctuation/separators after phone removal (e.g. "Nguyễn Văn A - " or "Nguyễn Văn A ()")
    cleaned = cleaned
      .replace(/\(\s*\)/g, '')
      .replace(/\s*[-–—|,]\s*$/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trimEnd();

    // If a line only had a phone label left over, drop it
    if (/^\s*(?:[-*•]\s*)?(?:s[dđ]t|s[oố]\s*[dđ]i[eệ]n\s*tho[aạ]i|[dđ]i[eệ]n\s*tho[aạ]i|phone|tel|zalo)\s*[:：\-]?\s*$/iu.test(cleaned)) {
      continue;
    }
    keptLines.push(cleaned);
  }

  return keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function scrubGuestNameForCustomerEmail(rawName) {
  const scrubbed = scrubCustomerEmailForbiddenContent(String(rawName || ''))
    .replace(/\s*[-–—|/]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return scrubbed;
}

export function formatVndTemplateAmount(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  const formatted = n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${formatted} đ`;
}

export function parseIsoDateInfo(isoStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoStr || '').trim());
  if (!m) {
    return { iso: '', ddmmyyyy: '', weekdayVi: '', ms: NaN };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  if (Number.isNaN(dt.getTime())) {
    return { iso: '', ddmmyyyy: '', weekdayVi: '', ms: NaN };
  }
  return {
    iso: `${m[1]}-${m[2]}-${m[3]}`,
    ddmmyyyy: `${m[3]}/${m[2]}/${m[1]}`,
    weekdayVi: VI_WEEKDAYS[dt.getUTCDay()] || '',
    ms: dt.getTime()
  };
}

function computeNightsCount(checkInInfo, checkOutInfo, item = {}) {
  const explicit = Math.floor(Number(item?.nights) || 0);
  if (explicit > 0) return explicit;
  if (Number.isFinite(checkInInfo.ms) && Number.isFinite(checkOutInfo.ms) && checkOutInfo.ms > checkInInfo.ms) {
    return Math.max(1, Math.round((checkOutInfo.ms - checkInInfo.ms) / 86400000));
  }
  return 0;
}

function formatBedTypeVi(rawBed) {
  const s = String(rawBed || '').trim();
  if (!s) return '';
  const key = s.toLowerCase().replace(/\s+/g, '_');
  if (BED_TYPE_LABELS[key]) return BED_TYPE_LABELS[key];
  if (/double/i.test(s) && !/giường/i.test(s)) return `Giường đôi (${s})`;
  if (/twin/i.test(s) && !/giường/i.test(s)) return `Giường đơn (${s})`;
  return scrubCustomerEmailForbiddenContent(s);
}

function buildRoomSummary(item = {}) {
  const lines = Array.isArray(item.roomLines) ? item.roomLines.filter((r) => r && typeof r === 'object') : [];
  if (lines.length > 0) {
    return lines
      .map((line) => {
        const qty = Math.max(1, Math.floor(Number(line.qty ?? line.rooms ?? 1) || 1));
        const name = scrubCustomerEmailForbiddenContent(line.roomName || line.label || item.roomName || 'Tiêu chuẩn');
        return `${qty} phòng ${name}`.trim();
      })
      .join(', ');
  }
  const qty = Math.max(1, Math.floor(Number(item.roomsCount || item.qty || 1) || 1));
  const name = scrubCustomerEmailForbiddenContent(item.roomName || item.roomType || '');
  if (!name) return '';
  return `${qty} phòng ${name}`.trim();
}

function buildBedSummary(item = {}) {
  const lines = Array.isArray(item.roomLines) ? item.roomLines.filter((r) => r && typeof r === 'object') : [];
  const beds = [];
  const seen = new Set();
  for (const line of lines) {
    const label = formatBedTypeVi(line.bedType || line.bedPreference || '');
    if (label && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      beds.push(label);
    }
  }
  if (beds.length > 0) return beds.join(' · ');
  return formatBedTypeVi(item.bedType || item.bedPreference || '');
}

function buildGuestCountSummary(item = {}) {
  const adults = Math.max(0, Math.floor(Number(item.adults) || 0));
  const children = Math.max(0, Math.floor(Number(item.children) || 0));
  const infants = Math.max(0, Math.floor(Number(item.infants) || 0));

  const lines = Array.isArray(item.roomLines) ? item.roomLines.filter((r) => r && typeof r === 'object') : [];
  let extraBeds = Math.max(0, Math.floor(Number(item.extraBedQty || item.extraBeds || 0) || 0));
  if (extraBeds === 0 && lines.length > 0) {
    extraBeds = lines.reduce((sum, ln) => {
      if (ln.hasExtraBed === false) return sum;
      const q = Math.max(0, Math.floor(Number(ln.extraBedQty || 0) || 0));
      return sum + (q > 0 ? q : (ln.hasExtraBed === true ? 1 : 0));
    }, 0);
  }

  const parts = [];
  if (adults > 0) parts.push(`${adults} người lớn`);
  if (children > 0) {
    const rawAges = scrubCustomerEmailForbiddenContent(
      item.childAgesText || item.childAgesRaw || item.childAges || ''
    ).replace(/^\((.*)\)$/, '$1').trim();
    if (rawAges) {
      const normalizedAgeText = /tu[oổ]i/i.test(rawAges) ? rawAges : `${rawAges} tuổi`;
      parts.push(`${children} trẻ em (${normalizedAgeText})`);
    } else {
      parts.push(`${children} trẻ em`);
    }
  }
  if (infants > 0) parts.push(`${infants} em bé`);
  if (extraBeds > 0) parts.push(`${extraBeds} giường phụ`);

  if (parts.length > 0) return parts.join(' · ');
  return scrubCustomerEmailForbiddenContent(item.paxSummary || '');
}

function buildEntitlementsSummary(item = {}) {
  const raw = item.entitlements ?? item.includedServices ?? item.inclusions ?? item.mealPlan ?? '';
  if (Array.isArray(raw)) {
    const clean = raw
      .map((x) => scrubCustomerEmailForbiddenContent(String(x || '')))
      .filter(Boolean);
    return clean.join(' · ');
  }
  return scrubCustomerEmailForbiddenContent(String(raw || ''));
}

export const DEFAULT_SPECIAL_REQUEST_DISCLAIMER = 'Các yêu cầu đặc biệt được ghi nhận và sẽ đáp ứng tuỳ tình trạng phòng.';

const INTERNAL_PHONE_LABEL_HINT_RE = /\b(?:sales|ctv|zalo|n[oộ]i\s*b[oộ]|kh[aá]ch\s*h[aà]ng|net|unc|commission|hoa\s*h[oồ]ng)\b/iu;

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

function collectPhoneDigitsFromText(raw) {
  const out = [];
  const text = String(raw || '');
  if (!text) return out;
  const matches = text.match(/(?:\+?\d[\d\s.\-()]{6,18}\d)/g) || [];
  for (const m of matches) {
    const d = normalizePhoneDigits(m);
    if (d.length >= 8 && d.length <= 15) out.push(d);
  }
  return out;
}

/**
 * v6.11.77 (M21): Sanitize customer-facing display overrides with Allowlist + Anti-Leak Blocklist.
 * Ensures verified public hotel hotlines survive phone scrubbing while Sales/guest/CTV/internal
 * phones, NET prices, UNC, and accounting notes are NEVER leaked!
 */
export function sanitizeCustomerDisplayOverrides(rawOverrides = {}, guardCtx = {}) {
  const src = rawOverrides && typeof rawOverrides === 'object' ? rawOverrides : {};
  const ctx = guardCtx && typeof guardCtx === 'object' ? guardCtx : {};
  const order = ctx.order && typeof ctx.order === 'object' ? ctx.order : {};
  const item = ctx.item && typeof ctx.item === 'object' ? ctx.item : {};
  const supplier = ctx.supplier && typeof ctx.supplier === 'object' ? ctx.supplier : {};
  const vaultHotel = ctx.vaultHotel && typeof ctx.vaultHotel === 'object' ? ctx.vaultHotel : {};
  const scrubOpts = { accountingNote: String(ctx.accountingNote || order.accountingNote || '') };

  // 1) Collect verified public hotel phone Allowlist digits
  const allowedDigits = new Set();
  const addAllowed = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const v of val) addAllowed(v);
      return;
    }
    for (const d of collectPhoneDigitsFromText(val)) allowedDigits.add(d);
  };
  addAllowed(ctx.allowedPublicPhones);
  addAllowed(vaultHotel.hotline);
  addAllowed(vaultHotel.publicHotelPhone);
  addAllowed(supplier.publicHotelPhone);
  addAllowed(supplier.hotelPublicPhone);
  addAllowed(item.hotelPublicPhone);
  addAllowed(item.publicHotelPhone);
  addAllowed(item.hotelHotline);
  addAllowed(order.hotelPublicPhone);

  // 2) Collect Anti-Leak Blocklist digits (Sales, Staff Directory, Guest, CTV, internal booking rep phone)
  const blockedDigits = new Set();
  const addBlocked = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const v of val) {
        if (v && typeof v === 'object') {
          addBlocked(v.phone);
          addBlocked(v.hotline);
          addBlocked(v.zalo);
          addBlocked(v.mobile);
          addBlocked(v.phoneNumber);
        } else {
          addBlocked(v);
        }
      }
      return;
    }
    for (const d of collectPhoneDigitsFromText(val)) {
      blockedDigits.add(d);
    }
  };
  addBlocked(ctx.blockedPhones);
  addBlocked(ctx.staffPhones);
  addBlocked(ctx.staffDirectory);
  addBlocked(order.guestPhone);
  addBlocked(order.phone);
  addBlocked(order.ctvPhone);
  addBlocked(order.salesPhone);
  addBlocked(order.operatorPhone);
  addBlocked(item.guestPhone);
  addBlocked(item.salesPhone);
  // ops_suppliers.phone / phoneRawText often holds internal booking-rep mobile:
  // block unless explicitly verified as the hotel's public hotline in allowedDigits!
  for (const supInternal of [supplier.phone, supplier.phoneRawText]) {
    for (const d of collectPhoneDigitsFromText(supInternal)) {
      if (!allowedDigits.has(d)) blockedDigits.add(d);
    }
  }

  const sanitizePublicHotelPhone = (rawPhone) => {
    const rawStr = String(rawPhone ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!rawStr) return '';
    if (FORBIDDEN_LINE_RE.test(rawStr) || FORBIDDEN_INLINE_LINE_RE.test(rawStr)) return '';
    if (INTERNAL_PHONE_LABEL_HINT_RE.test(rawStr)) return '';
    if (INTERNAL_VOUCHER_TOKEN_RE.test(rawStr)) return '';
    const cleaned = rawStr
      .replace(/[^0-9+\-.\s()]/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const digits = normalizePhoneDigits(cleaned);
    if (!digits || digits.length < 8 || digits.length > 15) return '';
    // Anti-Leak Blocklist ALWAYS wins!
    if (blockedDigits.has(digits)) return '';
    if (ctx.strictAllowlist === true && allowedDigits.size > 0 && !allowedDigits.has(digits)) {
      return '';
    }
    return cleaned;
  };

  const out = {};
  const singleLineTextKeys = [
    'guestRepName',
    'supplierName',
    'hotelAddress',
    'code',
    'stayDatesText',
    'roomInfoText',
    'guestCountText',
    'entitlementsText',
    'greeting',
    'transferContent',
    'checkInTime',
    'checkOutTime',
    'closingWish',
    'destination',
    'region'
  ];
  for (const key of singleLineTextKeys) {
    if (src[key] !== undefined && src[key] !== null) {
      const cleaned = key === 'guestRepName'
        ? scrubGuestNameForCustomerEmail(src[key])
        : scrubCustomerEmailForbiddenContent(String(src[key]), scrubOpts).replace(/[\r\n]+/g, ' ').trim();
      out[key] = cleaned;
    }
  }

  const multiLineTextKeys = ['specialRequestText', 'editableIntro', 'customIntro', 'footerNote'];
  for (const key of multiLineTextKeys) {
    if (src[key] !== undefined && src[key] !== null) {
      out[key] = scrubCustomerEmailForbiddenContent(String(src[key]), scrubOpts);
    }
  }

  if (src.hotelPublicPhone !== undefined || src.publicHotelPhone !== undefined) {
    const rawPh = src.hotelPublicPhone !== undefined ? src.hotelPublicPhone : src.publicHotelPhone;
    out.hotelPublicPhone = sanitizePublicHotelPhone(rawPh);
  }

  if (src.paymentAmountVnd !== undefined && src.paymentAmountVnd !== null && String(src.paymentAmountVnd).trim() !== '') {
    const n = Number(String(src.paymentAmountVnd).replace(/[^\d.-]/g, ''));
    if (Number.isFinite(n) && n >= 0) {
      out.paymentAmountVnd = Math.round(n);
    }
  }

  return out;
}

function formatCheckInTimeInline(rawTime) {
  const s = String(rawTime || '').replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  if (/^(?:t[ừu]|sau|nh[ậa]n)/iu.test(s)) return s;
  return `Từ ${s}`;
}

function formatCheckOutTimeInline(rawTime) {
  const s = String(rawTime || '').replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  if (/^(?:tr[ưu][ớo]c|tr[ảa])/iu.test(s)) return s;
  return `Trước ${s}`;
}

function buildDateSubline(weekdayVi, inlineTimeText) {
  const parts = [String(weekdayVi || '').trim(), String(inlineTimeText || '').trim()].filter(Boolean);
  return parts.join(' · ');
}

function buildSpecialRequestText(item = {}, order = {}) {
  const raw = item.verifiedSpecialRequest
    ?? item.specialRequest
    ?? item.specialRequests
    ?? order.verifiedSpecialRequest
    ?? order.specialRequest
    ?? '';
  const cleaned = scrubCustomerEmailForbiddenContent(String(raw || ''), { accountingNote: order?.accountingNote || '' });
  if (!cleaned) return DEFAULT_SPECIAL_REQUEST_DISCLAIMER;
  if (/t[uùỳy]\s*t[ìi]nh\s*tr[ạa]ng\s*ph[òo]ng/iu.test(cleaned)) return cleaned;
  return `${cleaned}\n${DEFAULT_SPECIAL_REQUEST_DISCLAIMER}`;
}

const PIN_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6B7280" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:5px;" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const PHONE_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6B7280" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:5px;" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';

function resolveDynamicClosingWish({
  explicitWish = '',
  explicitDestination = '',
  renderedItems = [],
  order = {},
  supplier = null,
  vaultHotel = null,
  scrubOpts = {}
} = {}) {
  const customWish = scrubCustomerEmailForbiddenContent(String(explicitWish || ''), scrubOpts).replace(/[\r\n]+/g, ' ').trim();
  if (customWish) return customWish;

  const regionMap = new Map();
  const addRegion = (raw) => {
    const clean = scrubCustomerEmailForbiddenContent(String(raw || ''), scrubOpts).replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    const normKey = clean.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!regionMap.has(normKey)) regionMap.set(normKey, clean);
  };

  if (renderedItems.length > 0) {
    for (const it of renderedItems) {
      const itRegion = it?.hotelRegion
        || it?.supplierRegion
        || it?.region
        || it?.province
        || it?.destination
        || (renderedItems.length === 1 ? (supplier?.region || supplier?.area || vaultHotel?.province) : '');
      addRegion(itRegion);
    }
  }
  if (regionMap.size === 0) {
    addRegion(explicitDestination || supplier?.region || supplier?.area || vaultHotel?.province || order?.destination || order?.region);
  }
  if (regionMap.size === 1) {
    const [onlyRegion] = Array.from(regionMap.values());
    return `Chúc anh/chị có một kỳ nghỉ trọn vẹn tại ${onlyRegion}!`;
  }
  return 'Chúc anh/chị có một kỳ nghỉ trọn vẹn!';
}

function renderDetailRowHtml(label, value, { valueColor = '#111827', valueWeight = '600', isLast = false } = {}) {
  const borderBottom = isLast ? 'none' : '1px solid #F1F5F9';
  return [
    '<tr>',
    `<td style="padding:11px 0;border-bottom:${borderBottom};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.45;color:#6B7280;vertical-align:top;width:40%;">${escapeHtml(label)}</td>`,
    `<td align="right" style="padding:11px 0 11px 12px;border-bottom:${borderBottom};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.45;color:${valueColor};font-weight:${valueWeight};text-align:right;vertical-align:top;word-break:break-word;">${escapeHtml(value)}</td>`,
    '</tr>'
  ].join('');
}

function resolveTemplateSupplierCode(item = {}, order = {}) {
  const clean = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v).trim();
    return s && s !== '—' && s !== '-' ? s : '';
  };
  const firstFromArr = (arr) => {
    if (!Array.isArray(arr)) return '';
    for (const el of arr) {
      const s = clean(el);
      if (s) return s;
    }
    return '';
  };
  return (
    clean(item?.supplierCodeRef)
    || firstFromArr(item?.supplierCodes)
    || clean(item?.bookingCode)
    || clean(item?.confirmationCode)
    || clean(item?.code)
    || clean(order?.supplierCodeRef)
    || clean(order?.primarySupplierCodeRef)
    || firstFromArr(order?.supplierCodes)
  );
}

/**
 * Build responsive, table-based Gmail/Outlook/Apple Mail safe HTML & plain-text email
 * matching 16-CHOT (Xác nhận đặt phòng) and 17-CHOT (Xác nhận đặt phòng & yêu cầu thanh toán).
 *
 * When the order/item has NO confirmed supplier CODE (`!supplierCodeRef`), renders an initial
 * unconfirmed booking email (NEVER claims "✓ Đã xác nhận").
 */
export function buildCustomerConfirmationEmail({
  order = {},
  items = [],
  targetItem = null,
  includePayment = false,
  requestedAmount = 0,
  includeQr = false,
  qrVerified = false,
  qrCid = '',
  editableIntro = '',
  customNote = '',
  destination = '',
  displayOverrides = null,
  supplier = null,
  vaultHotel = null,
  guardCtx = null,
  showAllItems = false
} = {}) {
  const activeItemsList = Array.isArray(items)
    ? items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : [];
  const activeItem = targetItem
    || activeItemsList[0]
    || (Array.isArray(items) && items[0])
    || {};
  const renderedItems = (!targetItem || showAllItems === true) && activeItemsList.length > 1
    ? activeItemsList
    : [activeItem];

  const effectiveGuardCtx = {
    ...(guardCtx && typeof guardCtx === 'object' ? guardCtx : {}),
    order,
    item: activeItem,
    items: renderedItems,
    supplier: supplier || guardCtx?.supplier || null,
    vaultHotel: vaultHotel || guardCtx?.vaultHotel || null,
    accountingNote: order?.accountingNote || ''
  };
  const ov = sanitizeCustomerDisplayOverrides(displayOverrides || {}, effectiveGuardCtx);
  const rawOv = displayOverrides && typeof displayOverrides === 'object' ? displayOverrides : {};
  const scrubOpts = { accountingNote: order?.accountingNote || '' };

  const orderCode = String(order.orderCode || activeItem.orderCode || '').trim().toUpperCase();
  const hasExplicitCodeOverride = rawOv.code !== undefined;
  const resolvedRawCode = hasExplicitCodeOverride
    ? String(ov.code || '').trim()
    : resolveTemplateSupplierCode(activeItem, order);
  const supplierCodeRef = String(resolvedRawCode || '').trim().toUpperCase();
  const hasConfirmedCode = renderedItems.length > 1
    ? renderedItems.some((it) => Boolean(resolveTemplateSupplierCode(it, order)))
    : Boolean(supplierCodeRef);

  const rawGuestSource = rawOv.guestRepName !== undefined && String(ov.guestRepName || '').trim() !== ''
    ? ov.guestRepName
    : (order.guestRepName || activeItem.guestRepName || '');
  const guestName = scrubGuestNameForCustomerEmail(rawGuestSource);

  const rawSupplierSource = rawOv.supplierName !== undefined && String(ov.supplierName || '').trim() !== ''
    ? ov.supplierName
    : (activeItem.supplierName || activeItem.title || order.primaryServiceName || 'Dịch vụ Times Travel');
  const supplierName = scrubCustomerEmailForbiddenContent(rawSupplierSource, scrubOpts) || 'Dịch vụ Times Travel';

  const checkInInfo = parseIsoDateInfo(activeItem.checkIn || order.checkIn || '');
  const checkOutInfo = parseIsoDateInfo(activeItem.checkOut || order.checkOut || '');

  const rawPaymentAmount = ov.paymentAmountVnd !== undefined
    ? Number(ov.paymentAmountVnd)
    : Number(requestedAmount);
  const paymentAmount = Math.max(0, Math.round(rawPaymentAmount || 0));
  const showPaymentBlock = Boolean(includePayment && paymentAmount > 0);
  const showInlineQr = Boolean(showPaymentBlock && includeQr === true && qrVerified === true && String(qrCid || '').trim());

  const cleanTransferContent = ov.transferContent ? String(ov.transferContent).trim() : '';
  const transferContent = cleanTransferContent || orderCode;

  const cleanIntro = scrubCustomerEmailForbiddenContent(
    ov.editableIntro ?? ov.customIntro ?? editableIntro ?? '',
    scrubOpts
  );
  const cleanCustomNote = scrubCustomerEmailForbiddenContent(
    rawOv.footerNote !== undefined ? (ov.footerNote || '') : (customNote || ''),
    scrubOpts
  );

  const defaultIntro = hasConfirmedCode
    ? 'Times Travel xin xác nhận thông tin đặt phòng của anh/chị.'
    : 'Times Travel xin gửi thông tin đặt phòng dự kiến của anh/chị. Mã xác nhận phòng sẽ được cập nhật ngay sau khi khách sạn phản hồi.';
  const introText = cleanIntro || defaultIntro;

  const headline = hasConfirmedCode
    ? 'Xác nhận đặt phòng'
    : 'Thông tin đặt phòng';

  const greetingLine = ov.greeting || (guestName
    ? `Kính gửi anh/chị ${guestName},`
    : 'Kính gửi anh/chị,');

  const closingWish = resolveDynamicClosingWish({
    explicitWish: ov.closingWish || '',
    explicitDestination: ov.destination || ov.region || destination || '',
    renderedItems,
    order,
    supplier: supplier || effectiveGuardCtx.supplier,
    vaultHotel: vaultHotel || effectiveGuardCtx.vaultHotel,
    scrubOpts
  });

  const bankDisplayName = 'MB Bank · Chi nhánh Việt Trì';
  const accountNo = OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNo || OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber || '9991995119999';
  const accountName = OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountName || 'CTY TNHH TIMES TRAVEL VIET NAM';

  const specialRequest = rawOv.specialRequestText !== undefined
    ? String(ov.specialRequestText || '')
    : buildSpecialRequestText(activeItem, order);

  const buildHotelBlock = (it, idx) => {
    const isPrimary = idx === 0;
    const itSup = isPrimary ? (supplier || effectiveGuardCtx.supplier) : (it?.supplier || null);
    const itVault = isPrimary ? (vaultHotel || effectiveGuardCtx.vaultHotel) : (it?.vaultHotel || null);

    const blockSupplierName = (isPrimary && rawOv.supplierName !== undefined && String(ov.supplierName || '').trim() !== '')
      ? ov.supplierName
      : (scrubCustomerEmailForbiddenContent(it?.supplierName || it?.title || (isPrimary ? order.primaryServiceName : '') || 'Dịch vụ Times Travel', scrubOpts) || 'Dịch vụ Times Travel');

    const rawAddr = (isPrimary && rawOv.hotelAddress !== undefined)
      ? ov.hotelAddress
      : (it?.hotelAddress || it?.supplierAddress || it?.address || itSup?.address || itVault?.address || (isPrimary ? order.hotelAddress : '') || '');
    const hotelAddress = scrubCustomerEmailForbiddenContent(String(rawAddr || ''), scrubOpts).replace(/[\r\n]+/g, ' ').trim();

    const rawPublicPhone = (isPrimary && (rawOv.hotelPublicPhone !== undefined || rawOv.publicHotelPhone !== undefined))
      ? ov.hotelPublicPhone
      : (it?.hotelPublicPhone || it?.publicHotelPhone || it?.hotelHotline || itSup?.publicHotelPhone || itSup?.hotelPublicPhone || itVault?.hotline || (isPrimary ? order.hotelPublicPhone : '') || '');
    const phoneSanitized = sanitizeCustomerDisplayOverrides(
      { hotelPublicPhone: rawPublicPhone },
      { ...effectiveGuardCtx, item: it, supplier: itSup || {}, vaultHotel: itVault || {} }
    );
    const hotelPublicPhone = phoneSanitized.hotelPublicPhone || '';

    const blockCode = (isPrimary && hasExplicitCodeOverride)
      ? String(ov.code || '').trim().toUpperCase()
      : resolveTemplateSupplierCode(it, renderedItems.length === 1 ? order : {}).toUpperCase();
    const blockHasCode = Boolean(blockCode);

    const itCiInfo = parseIsoDateInfo(it?.checkIn || (isPrimary ? order.checkIn : '') || '');
    const itCoInfo = parseIsoDateInfo(it?.checkOut || (isPrimary ? order.checkOut : '') || '');
    const itNights = computeNightsCount(itCiInfo, itCoInfo, it);

    // STRICT NO-GUESS: Only render check-in / check-out time when verified or explicitly entered by Sales!
    const verifiedCiTime = (isPrimary && rawOv.checkInTime !== undefined)
      ? String(ov.checkInTime || '').trim()
      : scrubCustomerEmailForbiddenContent(String(it?.checkInTime || itSup?.checkInTime || ''), scrubOpts).replace(/[\r\n]+/g, ' ').trim();
    const verifiedCoTime = (isPrimary && rawOv.checkOutTime !== undefined)
      ? String(ov.checkOutTime || '').trim()
      : scrubCustomerEmailForbiddenContent(String(it?.checkOutTime || itSup?.checkOutTime || ''), scrubOpts).replace(/[\r\n]+/g, ' ').trim();

    const ciSubline = buildDateSubline(itCiInfo.weekdayVi, formatCheckInTimeInline(verifiedCiTime));
    const coSubline = buildDateSubline(itCoInfo.weekdayVi, formatCheckOutTimeInline(verifiedCoTime));

    const customStayDatesText = (isPrimary && ov.stayDatesText) ? String(ov.stayDatesText).trim() : '';
    const customRoomInfoText = (isPrimary && ov.roomInfoText) ? String(ov.roomInfoText).trim() : '';
    const roomSummary = customRoomInfoText || buildRoomSummary(it);
    const bedSummary = customRoomInfoText ? '' : buildBedSummary(it);
    const guestCountSummary = (isPrimary && ov.guestCountText)
      ? String(ov.guestCountText).trim()
      : buildGuestCountSummary(it);
    const entitlementsSummary = (isPrimary && rawOv.entitlementsText !== undefined)
      ? String(ov.entitlementsText || '').trim()
      : buildEntitlementsSummary(it);

    const detailRows = [];
    if (guestName) detailRows.push({ label: 'Khách nhận phòng', value: guestName });
    if (roomSummary) detailRows.push({ label: 'Hạng phòng', value: roomSummary });
    if (bedSummary) detailRows.push({ label: 'Loại giường', value: bedSummary });
    if (guestCountSummary) detailRows.push({ label: 'Số khách', value: guestCountSummary });
    if (entitlementsSummary) detailRows.push({ label: 'Đã bao gồm', value: entitlementsSummary });

    const detailRowsHtml = detailRows.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:10px;">${detailRows
        .map((r, rIdx) => renderDetailRowHtml(r.label, r.value, { isLast: rIdx === detailRows.length - 1 }))
        .join('')}</table>`
      : '';

    const cardTopBg = blockHasCode ? '#174A3B' : '#475569';
    const cardTopLabel = blockHasCode ? 'Mã xác nhận phòng' : 'Mã đơn tham chiếu';
    const cardTopCode = blockHasCode ? blockCode : (orderCode || 'Đang chờ xác nhận');
    const cardTopBadge = blockHasCode ? '✓ Đã xác nhận' : 'Đang chờ xác nhận';
    const cardTopBadgeColor = blockHasCode ? '#D1FAE5' : '#E2E8F0';
    const cardTopSubColor = blockHasCode ? '#B7DCD0' : '#CBD5E1';

    const hasDateStrip = Boolean(customStayDatesText || itCiInfo.ddmmyyyy || itCoInfo.ddmmyyyy);
    const dateStripHtml = customStayDatesText
      ? [
        '<tr>',
        '<td style="background:#EEF6F2;padding:13px 18px;border-radius:0 0 10px 10px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
        '<div style="font-size:11px;line-height:1.4;color:#6B7280;">Nhận phòng / Trả phòng</div>',
        `<div style="font-size:14px;line-height:1.4;font-weight:700;color:#134E3A;margin-top:3px;">${escapeHtml(customStayDatesText)}</div>`,
        '</td>',
        '</tr>'
      ].join('')
      : (hasDateStrip
        ? [
          '<tr>',
          '<td style="background:#EEF6F2;padding:14px 18px;border-radius:0 0 10px 10px;">',
          '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
          '<tr>',
          '<td valign="top" style="width:38%;text-align:left;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
          '<div style="font-size:11px;line-height:1.4;color:#6B7280;">Nhận phòng</div>',
          `<div style="font-size:15px;line-height:1.35;font-weight:700;color:#134E3A;margin-top:2px;">${escapeHtml(itCiInfo.ddmmyyyy || '—')}</div>`,
          `<div style="font-size:11px;line-height:1.4;color:#6B7280;margin-top:2px;">${escapeHtml(ciSubline)}</div>`,
          '</td>',
          '<td valign="middle" align="center" style="width:24%;text-align:center;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
          `<div style="font-size:11px;line-height:1.3;color:#4B5563;">${itNights > 0 ? `${itNights} đêm` : ''}</div>`,
          '<div style="font-size:16px;line-height:1.2;color:#4B5563;margin-top:2px;">⟶</div>',
          '</td>',
          '<td valign="top" align="right" style="width:38%;text-align:right;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
          '<div style="font-size:11px;line-height:1.4;color:#6B7280;">Trả phòng</div>',
          `<div style="font-size:15px;line-height:1.35;font-weight:700;color:#134E3A;margin-top:2px;">${escapeHtml(itCoInfo.ddmmyyyy || '—')}</div>`,
          `<div style="font-size:11px;line-height:1.4;color:#6B7280;margin-top:2px;">${escapeHtml(coSubline)}</div>`,
          '</td>',
          '</tr>',
          '</table>',
          '</td>',
          '</tr>'
        ].join('')
        : '');

    const confirmationCardHtml = [
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;border-radius:10px;overflow:hidden;margin-top:10px;">',
      '<tr>',
      `<td style="background:${cardTopBg};padding:16px 18px;border-radius:${hasDateStrip ? '10px 10px 0 0' : '10px'};">`,
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
      '<tr>',
      '<td valign="middle" style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
      `<div style="font-size:11px;line-height:1.4;color:${cardTopSubColor};">${escapeHtml(cardTopLabel)}</div>`,
      `<div style="font-size:22px;line-height:1.25;font-weight:700;letter-spacing:0.6px;color:#FFFFFF;margin-top:3px;word-break:break-word;">${escapeHtml(cardTopCode)}</div>`,
      '</td>',
      `<td valign="middle" align="right" style="text-align:right;white-space:nowrap;padding-left:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;font-weight:600;color:${cardTopBadgeColor};">${escapeHtml(cardTopBadge)}</td>`,
      '</tr>',
      '</table>',
      '</td>',
      '</tr>',
      dateStripHtml,
      '</table>'
    ].join('');

    const hotelMetaLinesHtml = [
      hotelAddress
        ? `<div style="margin:3px 0 0 0;font-size:12.5px;line-height:1.45;color:#6B7280;">${PIN_ICON_SVG}<span>${escapeHtml(hotelAddress)}</span></div>`
        : '',
      hotelPublicPhone
        ? `<div style="margin:2px 0 0 0;font-size:12.5px;line-height:1.45;color:#6B7280;">${PHONE_ICON_SVG}<span>${escapeHtml(hotelPublicPhone)}</span></div>`
        : ''
    ].filter(Boolean).join('');

    const blockWrapperStyle = idx > 0 ? 'margin-top:20px;padding-top:18px;border-top:1px solid #E5E7EB;' : '';
    const blockHtml = [
      `<div style="${blockWrapperStyle}">`,
      `<div style="margin:0 0 2px 0;font-size:18px;line-height:1.35;font-weight:700;color:#134E3A;">${escapeHtml(blockSupplierName)}</div>`,
      hotelMetaLinesHtml,
      confirmationCardHtml,
      detailRowsHtml,
      '</div>'
    ].join('');

    const blockPlainLines = [blockSupplierName];
    if (hotelAddress) blockPlainLines.push(`Địa chỉ: ${hotelAddress}`);
    if (hotelPublicPhone) blockPlainLines.push(`Điện thoại khách sạn: ${hotelPublicPhone}`);
    if (blockHasCode) {
      blockPlainLines.push(`- Mã xác nhận phòng: ${blockCode} (Đã xác nhận)`);
    } else {
      blockPlainLines.push(`- Mã đơn tham chiếu: ${orderCode || 'Đang chờ xác nhận'} (Đang chờ khách sạn xác nhận mã phòng)`);
    }
    if (customStayDatesText) {
      blockPlainLines.push(`- Thời gian lưu trú: ${customStayDatesText}`);
    } else if (itCiInfo.ddmmyyyy && itCoInfo.ddmmyyyy) {
      blockPlainLines.push(`- Nhận phòng: ${itCiInfo.ddmmyyyy}${ciSubline ? ` (${ciSubline})` : ''} -> Trả phòng: ${itCoInfo.ddmmyyyy}${coSubline ? ` (${coSubline})` : ''}${itNights > 0 ? ` (${itNights} đêm)` : ''}`);
    } else if (itCiInfo.ddmmyyyy) {
      blockPlainLines.push(`- Ngày sử dụng: ${itCiInfo.ddmmyyyy}${ciSubline ? ` (${ciSubline})` : ''}`);
    }
    for (const r of detailRows) {
      blockPlainLines.push(`- ${r.label}: ${r.value}`);
    }

    return {
      blockHtml,
      blockPlainLines,
      hotelPublicPhone
    };
  };

  const renderedBlocks = renderedItems.map((it, idx) => buildHotelBlock(it, idx));
  const allHotelBlocksHtml = renderedBlocks.map((b) => b.blockHtml).join('');

  // Amber callout box for special requests disclaimer
  const specialRequestHtml = specialRequest
    ? [
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:14px;">',
      '<tr>',
      '<td style="background:#FEF9EC;border-left:3px solid #D97706;border-radius:4px;padding:11px 14px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.5;color:#92400E;">',
      escapeHtml(specialRequest).replace(/\n/g, '<br>'),
      '</td>',
      '</tr>',
      '</table>'
    ].join('')
    : '';

  // Optional editable custom note from Sales
  const customNoteHtml = cleanCustomNote
    ? `<div style="margin-top:14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.55;color:#374151;">${escapeHtml(cleanCustomNote).replace(/\n/g, '<br>')}</div>`
    : '';

  // Template 2: Payment section (17-CHOT)
  let paymentSectionHtml = '';
  if (showPaymentBlock) {
    const formattedAmt = formatVndTemplateAmount(paymentAmount);
    const paymentRowsHtml = [
      renderDetailRowHtml('Ngân hàng', bankDisplayName, { isLast: false }),
      renderDetailRowHtml('Số tài khoản', accountNo, { isLast: false }),
      renderDetailRowHtml('Chủ tài khoản', accountName, { isLast: false }),
      renderDetailRowHtml('Nội dung chuyển khoản', transferContent, { valueColor: '#9B1D3D', valueWeight: '700', isLast: true })
    ].join('');

    const qrBlockHtml = showInlineQr
      ? [
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:14px;">',
        '<tr>',
        '<td align="center" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:8px;padding:14px;">',
        `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;font-weight:700;color:#134E3A;margin-bottom:8px;">Quét mã VietQR để chuyển khoản nhanh</div>`,
        `<img src="cid:${escapeHtml(qrCid)}" alt="VietQR ${escapeHtml(transferContent)}" width="200" height="200" style="display:block;margin:0 auto;border:1px solid #E5E7EB;border-radius:6px;background:#FFFFFF;">`,
        `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#4B5563;margin-top:8px;">Số tiền: <strong style="color:#134E3A;">${escapeHtml(formattedAmt)}</strong> · Nội dung: <strong style="color:#9B1D3D;">${escapeHtml(transferContent)}</strong></div>`,
        '</td>',
        '</tr>',
        '</table>'
      ].join('')
      : '';

    paymentSectionHtml = [
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:18px;">',
      '<tr>',
      '<td style="background:#EEF6F2;border-radius:8px;padding:12px 16px;">',
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
      '<tr>',
      '<td valign="middle" style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:13px;font-weight:700;color:#134E3A;">Đề nghị thanh toán</td>',
      `<td valign="middle" align="right" style="text-align:right;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:18px;font-weight:700;color:#134E3A;white-space:nowrap;">${escapeHtml(formattedAmt)}</td>`,
      '</tr>',
      '</table>',
      '</td>',
      '</tr>',
      '</table>',
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:4px;">${paymentRowsHtml}</table>`,
      qrBlockHtml
    ].join('');
  }

  const bodyHtml = [
    '<!DOCTYPE html>',
    '<html lang="vi">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1.0">',
    `<title>${escapeHtml(headline)}</title>`,
    '<style>@media only screen and (max-width:600px){.tt-card-pad{padding:18px 16px 22px 16px !important;}.tt-outer-pad{padding:8px 6px !important;}}</style>',
    '</head>',
    '<body style="margin:0;padding:0;background:#F3F4F6;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#F3F4F6;border-collapse:collapse;">',
    '<tr>',
    '<td align="center" class="tt-outer-pad" style="padding:20px 12px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;margin:0 auto;background:#FFFFFF;border-radius:10px;overflow:hidden;border:1px solid #E5E7EB;border-collapse:separate;border-spacing:0;">',
    // 3px top burgundy bar #9B1D3D
    '<tr><td style="height:3px;line-height:3px;font-size:0;background:#9B1D3D;">&nbsp;</td></tr>',
    '<tr>',
    '<td class="tt-card-pad" style="padding:22px 28px 28px 28px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#111827;">',
    // Header
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;border-bottom:1px solid #E5E7EB;padding-bottom:14px;margin-bottom:20px;">',
    '<tr>',
    '<td valign="middle" style="padding-bottom:14px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;letter-spacing:0.6px;color:#9B1D3D;">TIMES TRAVEL</td>',
    '<td valign="middle" align="right" style="padding-bottom:14px;text-align:right;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#6B7280;">timestravel.vn</td>',
    '</tr>',
    '</table>',
    // Headline
    `<h1 style="margin:0 0 14px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:24px;line-height:1.25;font-weight:700;color:#134E3A;">${escapeHtml(headline)}</h1>`,
    // Greeting + intro
    `<p style="margin:0 0 6px 0;font-size:14px;line-height:1.55;color:#1F2937;">${escapeHtml(greetingLine)}</p>`,
    `<p style="margin:0 0 18px 0;font-size:14px;line-height:1.55;color:#1F2937;">${escapeHtml(introText).replace(/\n/g, '<br>')}</p>`,
    // Hotel block(s)
    allHotelBlocksHtml,
    // Amber special request callout
    specialRequestHtml,
    // Optional custom note
    customNoteHtml,
    // Optional payment block (17-CHOT / initial-payment)
    paymentSectionHtml,
    // Footer
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:24px;">',
    '<tr>',
    '<td style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.6;color:#374151;">',
    `<div style="margin-bottom:14px;">${escapeHtml(closingWish)}</div>`,
    '<div>Trân trọng,</div>',
    '<div style="font-weight:700;color:#134E3A;">Đội ngũ Times Travel</div>',
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '</table>',
    '</body>',
    '</html>'
  ].join('');

  // Plain-text mirror (preserves verified hotel public phone while every other field is already scrubbed!)
  const plainLines = [
    'TIMES TRAVEL · timestravel.vn',
    '',
    headline.toUpperCase(),
    greetingLine,
    introText
  ];
  for (const blk of renderedBlocks) {
    plainLines.push('', ...blk.blockPlainLines);
  }
  if (specialRequest) {
    plainLines.push('', `Lưu ý yêu cầu: ${specialRequest}`);
  }
  if (cleanCustomNote) {
    plainLines.push('', cleanCustomNote);
  }
  if (showPaymentBlock) {
    plainLines.push(
      '',
      `ĐỀ NGHỊ THANH TOÁN: ${formatVndTemplateAmount(paymentAmount)}`,
      `- Ngân hàng: ${bankDisplayName}`,
      `- Số tài khoản: ${accountNo}`,
      `- Chủ tài khoản: ${accountName}`,
      `- Nội dung chuyển khoản: ${transferContent}`
    );
  }
  plainLines.push('', closingWish, '', 'Trân trọng,', 'Đội ngũ Times Travel');

  const datePart = checkInInfo.ddmmyyyy && checkOutInfo.ddmmyyyy && checkOutInfo.ddmmyyyy !== checkInInfo.ddmmyyyy
    ? `${checkInInfo.ddmmyyyy} - ${checkOutInfo.ddmmyyyy}`
    : (checkInInfo.ddmmyyyy || '');

  const subjectPrefix = hasConfirmedCode
    ? (showPaymentBlock ? 'Xác nhận đặt phòng & yêu cầu thanh toán' : 'Xác nhận đặt phòng')
    : (showPaymentBlock ? 'Thông tin đặt phòng & yêu cầu thanh toán' : 'Thông tin đặt phòng');

  const subject = scrubCustomerEmailForbiddenContent(
    [
      'TIMES TRAVEL',
      subjectPrefix,
      supplierName,
      hasConfirmedCode ? supplierCodeRef : orderCode,
      datePart
    ].filter(Boolean).join(' | '),
    { accountingNote: order.accountingNote }
  );

  return {
    subject,
    bodyHtml,
    bodyText: plainLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    templateType: hasConfirmedCode
      ? (showPaymentBlock ? '17-CHOT' : '16-CHOT')
      : (showPaymentBlock ? 'initial-payment' : 'initial-unconfirmed'),
    hasConfirmedCode,
    supplierCodeRef,
    transferContent,
    paymentIncluded: showPaymentBlock,
    paymentAmount: showPaymentBlock ? paymentAmount : 0,
    qrIncluded: showInlineQr,
    closingWish,
    sanitizedOverrides: ov
  };
}
