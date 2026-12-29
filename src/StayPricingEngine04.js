/* TimesTravelCTV v6.11.6 (T27 Batch 2 — #1 T27-M01)
 * Single Pricing Engine — Quy chuẩn Mẫu 04 (Rulebook v2026.12.26)
 * - Pure ES Module, CTV-safe: ZERO DOM, ZERO Unicode Emoji, ZERO external CDN, ZERO Ops/VisualEditor imports.
 * - Deterministic night-by-night pricing engine shared across Tra kỳ nghỉ, Combo, PDF, Cart & Adapter seam.
 * - Fail-Closed on unstructured note rules, missing/ambiguous charge units, missing percent base,
 *   unverified merged scopes, conflicting rules, blackout/stop-sale, min-nights, missing child ages,
 *   exceeded per-room free child limits, unapproved NET-only prices, and exhausted Commit/Voucher allotment.
 */

export const MODEL04_SCHEMA_VERSION = '04';
export const MODEL04_RULEBOOK_VERSION = 'v2026.12.26';

export const MODEL04_BLOCK_TYPES = Object.freeze({
  ROOM_PRICE: 'ROOM_PRICE',
  ADDON: 'ADDON',
  RESTRICTION: 'RESTRICTION',
  BENEFIT: 'BENEFIT',
  NOTE: 'NOTE'
});

export const MODEL04_CHARGE_MODES = Object.freeze({
  BASE: 'BASE',
  AUTO_ADD: 'AUTO_ADD',
  OPTIONAL: 'OPTIONAL',
  INCLUDED: 'INCLUDED',
  ALREADY_INCLUDED: 'ALREADY_INCLUDED',
  FREE: 'FREE',
  NOTE_ONLY: 'NOTE_ONLY',
  ON_REQUEST: 'ON_REQUEST',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
  BLOCK: 'BLOCK'
});

export const MODEL04_CHARGE_UNITS = Object.freeze({
  ROOM_NIGHT: 'ROOM_NIGHT',
  VILLA_NIGHT: 'VILLA_NIGHT',
  PERSON_NIGHT: 'PERSON_NIGHT',
  CHILD_NIGHT: 'CHILD_NIGHT',
  BED_NIGHT: 'BED_NIGHT',
  ROOM_EVENT: 'ROOM_EVENT',
  PERSON_EVENT: 'PERSON_EVENT',
  VEHICLE_TRIP: 'VEHICLE_TRIP',
  TICKET_USE: 'TICKET_USE',
  TOUR_GROUP: 'TOUR_GROUP',
  PERSON_TOUR: 'PERSON_TOUR',
  PACKAGE_STAY: 'PACKAGE_STAY',
  PERCENT_OF_BASE: 'PERCENT_OF_BASE'
});

export const MODEL04_QUOTE_STATUS = Object.freeze({
  PRICED: 'PRICED',
  CONTACT_SALES: 'CONTACT_SALES',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
  PENDING_AVAILABILITY: 'PENDING_AVAILABILITY'
});

export const MODEL04_QUOTE_STATUS_LABELS = Object.freeze({
  PRICED: 'Có giá',
  CONTACT_SALES: 'Liên hệ Sales',
  NOT_APPLICABLE: 'Không áp dụng',
  PENDING_AVAILABILITY: 'Chờ kiểm tra phòng'
});

export const MODEL04_PRICE_STATUS = Object.freeze({
  EXACT: 'EXACT',
  FROM_TEXT: 'FROM_TEXT',
  ON_REQUEST: 'ON_REQUEST',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
  UNKNOWN: 'UNKNOWN'
});

export const MODEL04_PERCENT_BASES = Object.freeze({
  FIRST_NIGHT: 'FIRST_NIGHT',
  LAST_NIGHT: 'LAST_NIGHT',
  ELIGIBLE_TOTAL: 'ELIGIBLE_TOTAL',
  NIGHT_RATE: 'NIGHT_RATE'
});

export const MODEL04_BLOCK_CODES = Object.freeze({
  BLOCK_UNSTRUCTURED_RULE: 'BLOCK_UNSTRUCTURED_RULE',
  CONFLICTING_RULES: 'CONFLICTING_RULES',
  MISSING_CHARGE_UNIT: 'MISSING_CHARGE_UNIT',
  MISSING_PERCENT_BASE: 'MISSING_PERCENT_BASE',
  MISSING_REQUIRED_KEYS: 'MISSING_REQUIRED_KEYS',
  INVALID_BLOCK_TYPE: 'INVALID_BLOCK_TYPE',
  RESTRICTION_HAS_AMOUNT: 'RESTRICTION_HAS_AMOUNT',
  INVALID_DATE_RANGE: 'INVALID_DATE_RANGE',
  INVALID_AGE_RANGE: 'INVALID_AGE_RANGE',
  PROGRAM_EXPIRED_BOOKING: 'PROGRAM_EXPIRED_BOOKING',
  MARKET_MISMATCH: 'MARKET_MISMATCH',
  SEGMENT_MISMATCH: 'SEGMENT_MISMATCH',
  STOP_SALE: 'STOP_SALE',
  BLACKOUT: 'BLACKOUT',
  BLACKOUT_SURCHARGE_CONFLICT: 'BLACKOUT_SURCHARGE_CONFLICT',
  DIFF_DATES_TBA: 'DIFF_DATES_TBA',
  ALLOTMENT_EXHAUSTED: 'ALLOTMENT_EXHAUSTED',
  PENDING_AVAILABILITY: 'PENDING_AVAILABILITY',
  MIN_NIGHTS_NOT_MET: 'MIN_NIGHTS_NOT_MET',
  MAX_NIGHTS_EXCEEDED: 'MAX_NIGHTS_EXCEEDED',
  MISSING_RATE_FOR_DATE: 'MISSING_RATE_FOR_DATE',
  ON_REQUEST_PRICE: 'ON_REQUEST_PRICE',
  MISSING_CHILD_AGE: 'MISSING_CHILD_AGE',
  EXCEEDS_FREE_CHILD_LIMIT: 'EXCEEDS_FREE_CHILD_LIMIT',
  MISSING_CHILD_POLICY: 'MISSING_CHILD_POLICY',
  EXTRA_BED_NOT_ALLOWED: 'EXTRA_BED_NOT_ALLOWED',
  OCCUPANCY_UNVERIFIED: 'OCCUPANCY_UNVERIFIED',
  UNVERIFIED_MERGED_SCOPE: 'UNVERIFIED_MERGED_SCOPE',
  UNAPPROVED_NET_ONLY: 'UNAPPROVED_NET_ONLY',
  GALA_ON_REQUEST: 'GALA_ON_REQUEST',
  STALE_REVISION: 'STALE_REVISION'
});

const DAY_MS = 86400000;
const DEFAULT_ADULT_AGE_THRESHOLD = 12;
const WEEKDAY_CODES = Object.freeze(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']);
const VALID_BLOCK_TYPE_SET = new Set(Object.values(MODEL04_BLOCK_TYPES));
const VALID_CHARGE_MODE_SET = new Set(Object.values(MODEL04_CHARGE_MODES));
const VALID_CHARGE_UNIT_SET = new Set(Object.values(MODEL04_CHARGE_UNITS));
const VALID_PERCENT_BASE_SET = new Set(Object.values(MODEL04_PERCENT_BASES));

const NATURAL_UNIT_TO_ENUM = Object.freeze({
  'ROOM_NIGHT': MODEL04_CHARGE_UNITS.ROOM_NIGHT,
  'PHONG/DEM': MODEL04_CHARGE_UNITS.ROOM_NIGHT,
  'PHONG / DEM': MODEL04_CHARGE_UNITS.ROOM_NIGHT,
  'VND/PHONG/DEM': MODEL04_CHARGE_UNITS.ROOM_NIGHT,
  'VND/ROOM/NIGHT': MODEL04_CHARGE_UNITS.ROOM_NIGHT,
  'ROOM/NIGHT': MODEL04_CHARGE_UNITS.ROOM_NIGHT,
  'VILLA_NIGHT': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'VILLA/DEM': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'VILLA / DEM': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'VND/VILLA/DEM': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'VND/VILLA/NIGHT': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'VILLA/NIGHT': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'CAN/DEM': MODEL04_CHARGE_UNITS.VILLA_NIGHT,
  'PERSON_NIGHT': MODEL04_CHARGE_UNITS.PERSON_NIGHT,
  'NGUOI/DEM': MODEL04_CHARGE_UNITS.PERSON_NIGHT,
  'KHACH/DEM': MODEL04_CHARGE_UNITS.PERSON_NIGHT,
  'PAX/NIGHT': MODEL04_CHARGE_UNITS.PERSON_NIGHT,
  'PERSON/NIGHT': MODEL04_CHARGE_UNITS.PERSON_NIGHT,
  'CHILD_NIGHT': MODEL04_CHARGE_UNITS.CHILD_NIGHT,
  'TRE/DEM': MODEL04_CHARGE_UNITS.CHILD_NIGHT,
  'TRE EM/DEM': MODEL04_CHARGE_UNITS.CHILD_NIGHT,
  'BE/DEM': MODEL04_CHARGE_UNITS.CHILD_NIGHT,
  'CHILD/NIGHT': MODEL04_CHARGE_UNITS.CHILD_NIGHT,
  'BED_NIGHT': MODEL04_CHARGE_UNITS.BED_NIGHT,
  'GIUONG/DEM': MODEL04_CHARGE_UNITS.BED_NIGHT,
  'GIUONG PHU/DEM': MODEL04_CHARGE_UNITS.BED_NIGHT,
  'BED/NIGHT': MODEL04_CHARGE_UNITS.BED_NIGHT,
  'ROOM_EVENT': MODEL04_CHARGE_UNITS.ROOM_EVENT,
  'PHONG/LAN': MODEL04_CHARGE_UNITS.ROOM_EVENT,
  'ROOM/EVENT': MODEL04_CHARGE_UNITS.ROOM_EVENT,
  'PERSON_EVENT': MODEL04_CHARGE_UNITS.PERSON_EVENT,
  'NGUOI/LAN': MODEL04_CHARGE_UNITS.PERSON_EVENT,
  'KHACH/LAN': MODEL04_CHARGE_UNITS.PERSON_EVENT,
  'PERSON/EVENT': MODEL04_CHARGE_UNITS.PERSON_EVENT,
  'VEHICLE_TRIP': MODEL04_CHARGE_UNITS.VEHICLE_TRIP,
  'XE/CHUYEN': MODEL04_CHARGE_UNITS.VEHICLE_TRIP,
  'VEHICLE/TRIP': MODEL04_CHARGE_UNITS.VEHICLE_TRIP,
  'TICKET_USE': MODEL04_CHARGE_UNITS.TICKET_USE,
  'VE/LUOT': MODEL04_CHARGE_UNITS.TICKET_USE,
  'TICKET/USE': MODEL04_CHARGE_UNITS.TICKET_USE,
  'TOUR_GROUP': MODEL04_CHARGE_UNITS.TOUR_GROUP,
  'TOUR/TRON DOAN': MODEL04_CHARGE_UNITS.TOUR_GROUP,
  'TOUR/DOAN': MODEL04_CHARGE_UNITS.TOUR_GROUP,
  'DOAN/TOUR': MODEL04_CHARGE_UNITS.TOUR_GROUP,
  'PERSON_TOUR': MODEL04_CHARGE_UNITS.PERSON_TOUR,
  'NGUOI/TOUR': MODEL04_CHARGE_UNITS.PERSON_TOUR,
  'KHACH/TOUR': MODEL04_CHARGE_UNITS.PERSON_TOUR,
  'PAX/TOUR': MODEL04_CHARGE_UNITS.PERSON_TOUR,
  'PACKAGE_STAY': MODEL04_CHARGE_UNITS.PACKAGE_STAY,
  'GOI/KY NGHI': MODEL04_CHARGE_UNITS.PACKAGE_STAY,
  'GOI/KY': MODEL04_CHARGE_UNITS.PACKAGE_STAY,
  'PACKAGE/STAY': MODEL04_CHARGE_UNITS.PACKAGE_STAY,
  'PERCENT_OF_BASE': MODEL04_CHARGE_UNITS.PERCENT_OF_BASE,
  '% GIA CO SO': MODEL04_CHARGE_UNITS.PERCENT_OF_BASE,
  '% GIA PHONG': MODEL04_CHARGE_UNITS.PERCENT_OF_BASE,
  '% GIA DEM CUOI': MODEL04_CHARGE_UNITS.PERCENT_OF_BASE,
  '% GIA DEM DAU': MODEL04_CHARGE_UNITS.PERCENT_OF_BASE
});

const AMBIGUOUS_UNITS_SET = new Set([
  '',
  'DEM',
  'NIGHT',
  'NIGHTS',
  'LAN',
  'EVENT',
  'TIME',
  'TOUR',
  'NGAY',
  'DAY',
  'CHUYEN',
  'TRIP',
  'LUOT',
  'USE',
  'NGUOI',
  'KHACH',
  'PHONG',
  'VILLA',
  'GIUONG',
  'TRE',
  'GOI',
  'UNKNOWN',
  'N/A',
  'NA',
  '%'
]);

const ON_REQUEST_TEXT_RE = /^(?:xxx|từ\s*\d*x+|tu\s*\d*x+|from\s*\d*x+|on\s*request|liên\s*hệ\s*sales?|lien\s*he\s*sales?|liên\s*hệ|lien\s*he|kxd|tba|chưa\s*có\s*giá|chua\s*co\s*gia|thông\s*báo\s*sau|thong\s*bao\s*sau|\?+|-+)$/iu;
const FROM_TEXT_RE = /^(?:từ|tu|from)\s*(?:\d+[.,\d]*\s*x+|\d*x+)/iu;
const NET_LEAK_TEXT_RE = /(?<![\p{L}\p{N}_])(?:nett?|giá\s*vốn|giá\s*nhập|nội\s*bộ|bản\s*duyệt|ai\s*xác\s*minh\s*nguồn|source_ref|evidence_cell)(?![\p{L}\p{N}_])/iu;

const STRIPPED_KEYS_CTV = new Set([
  'netPrice',
  'netAmount',
  'net_price',
  'net_amount',
  'netTotalVnd',
  'net_total_vnd',
  'costPrice',
  'costAmount',
  'cost_price',
  'cost_amount',
  'internalNotes',
  'internal_notes',
  'sourceRef',
  'source_ref',
  'evidence',
  'evidenceCell',
  'evidence_cell',
  'sheetGid',
  'sheet_gid',
  'approvedBy',
  'approved_by',
  'staffNotes',
  'staff_notes',
  'supplierContract',
  'supplier_contract',
  'markupInternal',
  'markup_internal'
]);

const STRIPPED_KEYS_SALES = new Set([
  'netPrice',
  'netAmount',
  'net_price',
  'net_amount',
  'netTotalVnd',
  'net_total_vnd',
  'costPrice',
  'costAmount',
  'cost_price',
  'cost_amount',
  'supplierContract',
  'supplier_contract'
]);

function foldUpper(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function canonicalKey(v) {
  return foldUpper(v).replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function canonicalChargeFamily(v) {
  const k = canonicalKey(v);
  if (!k) return '';
  if (k === 'WEEKEND' || k === 'WEEKEND_SURCHARGE' || k === 'PHU_THU_CUOI_TUAN' || k === 'CUOI_TUAN') return 'WEEKEND';
  if (k === 'HOLIDAY' || k === 'HOLIDAY_SURCHARGE' || k === 'PHU_THU_LE' || k === 'PHU_THU_LE_TET' || k === 'LE_TET') return 'HOLIDAY';
  if (k === 'INBOUND' || k === 'INBOUND_SURCHARGE' || k === 'FOREIGN_SURCHARGE' || k === 'PHU_THU_INBOUND' || k === 'PHU_THU_QUOC_TE') return 'INBOUND';
  if (k === 'BREAKFAST' || k === 'AN_SANG' || k === 'AS' || k === 'BUFFET_SANG') return 'BREAKFAST';
  if (k === 'EXTRA_BED' || k === 'GIUONG_PHU') return 'EXTRA_BED';
  if (k === 'EXTRA_PERSON' || k === 'EXTRA_ADULT' || k === 'NGUOI_THEM' || k === 'PHU_THU_NGUOI_THEM') return 'EXTRA_PERSON';
  return k;
}

export function formatVnd(amount) {
  if (!Number.isFinite(amount)) return '';
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  const absStr = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${absStr}đ`;
}

export function normalizeMarket(marketRaw, fallback = 'DOM') {
  const f = foldUpper(marketRaw);
  if (!f) return fallback;
  if (f === 'ALL' || f === 'TAT CA' || f === 'BOTH') return 'ALL';
  if (f === 'DOM' || f === 'DOMESTIC' || f === 'NOI DIA' || f === 'VN' || f === 'VIETNAM') return 'DOM';
  if (f === 'INBOUND' || f === 'QUOC TE' || f === 'FOREIGN' || f === 'INTERNATIONAL' || f === 'INTL') return 'INBOUND';
  return f;
}

export function normalizeSegment(segmentRaw, fallback = 'FIT') {
  const f = foldUpper(segmentRaw);
  if (!f) return fallback;
  if (f === 'ALL' || f === 'TAT CA' || f === 'BOTH') return 'ALL';
  if (f === 'FIT' || f === 'LE' || f === 'KHACH LE') return 'FIT';
  if (f === 'GIT' || f === 'DOAN' || f === 'GROUP' || f === 'MICE') return 'GIT';
  return f;
}

const PER_BEDROOM_UNIT_SET = new Set([
  'BEDROOM_NIGHT',
  'PHONG NGU/DEM',
  'PN/DEM',
  'VND/PHONG NGU/DEM',
  'VND/PN/DEM',
  'VND/BEDROOM/NIGHT',
  'BEDROOM/NIGHT',
  'BR/NIGHT'
]);

function extractBedroomCountFromName(roomName) {
  const s = foldUpper(roomName);
  if (!s) return null;
  const mNum = s.match(/\b([1-9])\s*(?:PN|BR|BEDROOM|BEDROOMS|PHONG\s*NGU)\b/);
  if (mNum) return Number(mNum[1]);
  const words = [['ONE', 1], ['TWO', 2], ['THREE', 3], ['FOUR', 4], ['FIVE', 5], ['SIX', 6], ['MOT', 1], ['HAI', 2], ['BA', 3], ['BON', 4], ['NAM', 5]];
  for (const [w, n] of words) {
    if (new RegExp(`\\b${w}[ -]*(?:BEDROOM|BEDROOMS|PN|BR|PHONG\\s*NGU)\\b`).test(s)) return n;
  }
  return null;
}

/**
 * Normalizes a charge unit to MODEL04_CHARGE_UNITS.
 * Strictly rejects ambiguous units such as standalone "đêm", "lần", "tour", "ngày", "UNKNOWN", or empty.
 */
export function normalizeChargeUnit(unitRaw) {
  if (unitRaw === null || unitRaw === undefined) {
    return { ok: false, unit: null, ambiguous: true, perBedroom: false, reason: 'Thiếu đơn vị tính (charge_unit)' };
  }
  const raw = String(unitRaw).trim();
  const folded = foldUpper(raw).replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ');
  if (!folded || AMBIGUOUS_UNITS_SET.has(folded)) {
    return {
      ok: false,
      unit: null,
      ambiguous: true,
      perBedroom: false,
      reason: raw
        ? `Đơn vị mơ hồ "${raw}" không rõ đối tượng tính (cấm dùng đơn vị đơn độc kiểu đêm/lần/tour)`
        : 'Thiếu đơn vị tính (charge_unit)'
    };
  }
  if (PER_BEDROOM_UNIT_SET.has(folded)) {
    return { ok: true, unit: MODEL04_CHARGE_UNITS.ROOM_NIGHT, ambiguous: false, perBedroom: true, reason: '' };
  }
  if (VALID_CHARGE_UNIT_SET.has(folded)) {
    return { ok: true, unit: folded, ambiguous: false, perBedroom: false, reason: '' };
  }
  const mapped = NATURAL_UNIT_TO_ENUM[folded] || NATURAL_UNIT_TO_ENUM[folded.replace(/\s+/g, ' ')];
  if (mapped) {
    return { ok: true, unit: mapped, ambiguous: false, perBedroom: false, reason: '' };
  }
  return {
    ok: false,
    unit: null,
    ambiguous: true,
    perBedroom: false,
    reason: `Đơn vị "${raw}" không thuộc danh mục chuẩn Mẫu 04`
  };
}

/**
 * Parses a calendar date into strict YYYY-MM-DD (UTC midnight ms validation).
 * Accepts YYYY-MM-DD, YYYY-MM-DDTHH:mm:ss, and DD/MM/YYYY.
 */
export function parseIsoDate(input) {
  if (input instanceof Date && Number.isFinite(input.getTime())) {
    return input.toISOString().slice(0, 10);
  }
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (!s) return null;

  let yyyy;
  let mm;
  let dd;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    yyyy = Number(isoMatch[1]);
    mm = Number(isoMatch[2]);
    dd = Number(isoMatch[3]);
  } else {
    const vnMatch = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(s);
    if (!vnMatch) return null;
    dd = Number(vnMatch[1]);
    mm = Number(vnMatch[2]);
    yyyy = Number(vnMatch[3]);
  }

  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 1970 || yyyy > 2100) return null;
  const iso = `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  const ts = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ts) || new Date(ts).toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function isoToMs(iso) {
  return Date.parse(`${iso}T00:00:00Z`);
}

function msToIso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function getVietnamTodayIso(nowInput = null) {
  if (typeof nowInput === 'string') {
    const parsed = parseIsoDate(nowInput);
    if (parsed) return parsed;
  }
  const ms = nowInput instanceof Date
    ? nowInput.getTime()
    : (typeof nowInput === 'number' && Number.isFinite(nowInput) ? nowInput : Date.now());
  return new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
}

/**
 * Enumerates stay nights over the half-open interval [checkIn, checkOut).
 * Check-in is inclusive; check-out is exclusive.
 */
export function enumerateStayNights(checkInRaw, checkOutRaw) {
  const checkIn = parseIsoDate(checkInRaw);
  const checkOut = parseIsoDate(checkOutRaw);
  if (!checkIn || !checkOut) {
    return {
      ok: false,
      code: MODEL04_BLOCK_CODES.INVALID_DATE_RANGE,
      reason: 'Ngày nhận phòng hoặc ngày trả phòng không hợp lệ',
      nights: []
    };
  }
  const startMs = isoToMs(checkIn);
  const endMs = isoToMs(checkOut);
  if (endMs <= startMs) {
    return {
      ok: false,
      code: MODEL04_BLOCK_CODES.INVALID_DATE_RANGE,
      reason: 'Ngày trả phòng phải lớn hơn ngày nhận phòng (checkOut > checkIn)',
      nights: []
    };
  }
  const totalNights = Math.round((endMs - startMs) / DAY_MS);
  if (totalNights > 366) {
    return {
      ok: false,
      code: MODEL04_BLOCK_CODES.INVALID_DATE_RANGE,
      reason: 'Số đêm lưu trú vượt giới hạn 366 đêm',
      nights: []
    };
  }
  const nights = [];
  for (let i = 0; i < totalNights; i += 1) {
    const ms = startMs + i * DAY_MS;
    const utcDay = new Date(ms).getUTCDay(); // 0=SUN .. 6=SAT
    const isoDow = utcDay === 0 ? 7 : utcDay; // T2=1 .. CN=7
    nights.push({
      index: i,
      date: msToIso(ms),
      ms,
      weekdayCode: WEEKDAY_CODES[utcDay],
      isoDow
    });
  }
  return { ok: true, checkIn, checkOut, totalNights, nights };
}

/**
 * Parses weekdays filter ('ALL', 'FRI,SAT', 'CN–T5', 'T6–T7', ['FRI','SAT'], etc.)
 * into a Set of canonical weekday codes (SUN..SAT) or null when ALL days apply.
 */
export function parseWeekdaysFilter(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (Array.isArray(raw)) {
    if (!raw.length) return null;
    const out = new Set();
    for (const item of raw) {
      const f = foldUpper(item);
      if (f === 'ALL' || f === 'TAT CA') return null;
      if (WEEKDAY_CODES.includes(f)) out.add(f);
      else if (typeof item === 'number' && item >= 0 && item <= 6) out.add(WEEKDAY_CODES[item]);
    }
    return out.size === 7 || out.size === 0 ? null : out;
  }
  const f = foldUpper(raw).replace(/[\u2010-\u2015\u2212]/g, '-');
  if (!f || f === 'ALL' || f === 'TAT CA' || f === 'EVERYDAY') return null;
  if (f === 'CN-T5' || f === 'CN - T5' || f === 'SUN-THU') {
    return new Set(['SUN', 'MON', 'TUE', 'WED', 'THU']);
  }
  if (f === 'T6-T7' || f === 'T6 - T7' || f === 'T6,T7' || f === 'FRI-SAT' || f === 'WEEKEND') {
    return new Set(['FRI', 'SAT']);
  }
  if (f === 'T2-T6' || f === 'MON-FRI') {
    return new Set(['MON', 'TUE', 'WED', 'THU', 'FRI']);
  }
  const vnMap = {
    'CN': 'SUN', 'CHU NHAT': 'SUN', 'SUN': 'SUN', 'SUNDAY': 'SUN',
    'T2': 'MON', 'THU 2': 'MON', 'MON': 'MON', 'MONDAY': 'MON',
    'T3': 'TUE', 'THU 3': 'TUE', 'TUE': 'TUE', 'TUESDAY': 'TUE',
    'T4': 'WED', 'THU 4': 'WED', 'WED': 'WED', 'WEDNESDAY': 'WED',
    'T5': 'THU', 'THU 5': 'THU', 'THU': 'THU', 'THURSDAY': 'THU',
    'T6': 'FRI', 'THU 6': 'FRI', 'FRI': 'FRI', 'FRIDAY': 'FRI',
    'T7': 'SAT', 'THU 7': 'SAT', 'SAT': 'SAT', 'SATURDAY': 'SAT'
  };
  const out = new Set();
  for (const part of f.split(/[,;/|]+/)) {
    const token = part.trim();
    if (!token) continue;
    if (token === 'ALL' || token === 'TAT CA') return null;
    if (vnMap[token]) out.add(vnMap[token]);
  }
  return out.size === 7 || out.size === 0 ? null : out;
}

function getRecordDateRanges(rec) {
  const ranges = [];
  const rawList = rec?.date_ranges ?? rec?.dateRanges;
  if (Array.isArray(rawList) && rawList.length) {
    for (const r of rawList) {
      const from = parseIsoDate(r?.from ?? r?.stay_from ?? r?.stayFrom ?? r?.start);
      const to = parseIsoDate(r?.to ?? r?.stay_to ?? r?.stayTo ?? r?.end ?? from);
      if (from && to) ranges.push({ from, to, fromMs: isoToMs(from), toMs: isoToMs(to) });
      else ranges.push({ invalid: true, raw: r });
    }
    return ranges;
  }
  const singleDate = rec?.date ?? rec?.apply_date ?? rec?.applyDate;
  const fromRaw = rec?.stay_from ?? rec?.stayFrom ?? singleDate;
  const toRaw = rec?.stay_to ?? rec?.stayTo ?? singleDate ?? fromRaw;
  if (fromRaw || toRaw) {
    const from = parseIsoDate(fromRaw);
    const to = parseIsoDate(toRaw);
    if (from && to) ranges.push({ from, to, fromMs: isoToMs(from), toMs: isoToMs(to) });
    else ranges.push({ invalid: true, raw: { fromRaw, toRaw } });
  }
  return ranges;
}

function rangesOverlap(rangesA, rangesB) {
  if (!rangesA.length || !rangesB.length) return true;
  for (const a of rangesA) {
    if (a.invalid) continue;
    for (const b of rangesB) {
      if (b.invalid) continue;
      if (Math.max(a.fromMs, b.fromMs) <= Math.min(a.toMs, b.toMs)) return true;
    }
  }
  return false;
}

function weekdaysOverlap(setA, setB) {
  if (!setA || !setB) return true;
  for (const d of setA) {
    if (setB.has(d)) return true;
  }
  return false;
}

function nightMatchesRecord(night, rec) {
  const ranges = getRecordDateRanges(rec);
  if (ranges.length) {
    const inRange = ranges.some((r) => !r.invalid && night.ms >= r.fromMs && night.ms <= r.toMs);
    if (!inRange) return false;
  }
  const wdSet = parseWeekdaysFilter(rec?.weekdays);
  if (wdSet && !wdSet.has(night.weekdayCode)) return false;
  return true;
}

function getRoomScopeList(rec) {
  const scopeRaw = rec?.room_ids ?? rec?.roomIds ?? rec?.room_scope ?? rec?.roomScope ?? rec?.room_id ?? rec?.roomId;
  if (scopeRaw === null || scopeRaw === undefined || scopeRaw === '') return ['ALL'];
  if (Array.isArray(scopeRaw)) {
    const list = scopeRaw.map((x) => String(x || '').trim()).filter(Boolean);
    return list.length ? list : ['ALL'];
  }
  const s = String(scopeRaw).trim();
  const f = foldUpper(s);
  if (!s || f === 'ALL' || f === 'TAT CA' || f === 'TAT CA HANG DU DIEU KIEN' || f === 'HANG CHO PHEP KE') {
    return ['ALL'];
  }
  if (s.includes(',') || s.includes(';')) {
    const parts = s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
    if (parts.length > 1) return parts;
  }
  return [s];
}

function roomMatchesScope(rec, roomId, roomName) {
  const scopes = getRoomScopeList(rec);
  const targets = [roomId, roomName].filter(Boolean).map(canonicalKey);
  if (!targets.length) return scopes.includes('ALL');
  for (const sc of scopes) {
    const scKey = canonicalKey(sc);
    if (scKey === 'ALL') return true;
    if (targets.includes(scKey)) return true;
  }
  return false;
}

function scopesOverlap(recA, recB) {
  const a = getRoomScopeList(recA).map(canonicalKey);
  const b = getRoomScopeList(recB).map(canonicalKey);
  if (a.includes('ALL') || b.includes('ALL')) return true;
  const setA = new Set(a);
  return b.some((x) => setA.has(x));
}

function marketMatches(ruleMarketRaw, reqMarket) {
  const rm = normalizeMarket(ruleMarketRaw, 'ALL');
  if (rm === 'ALL') return true;
  return rm === normalizeMarket(reqMarket, 'DOM');
}

function segmentMatches(ruleSegRaw, reqSeg) {
  const rs = normalizeSegment(ruleSegRaw, 'ALL');
  if (rs === 'ALL') return true;
  return rs === normalizeSegment(reqSeg, 'FIT');
}

function ageMatchesRule(age, rec) {
  const minRaw = rec?.age_min ?? rec?.ageMin;
  const maxRaw = rec?.age_max ?? rec?.ageMax;
  const minIncl = rec?.age_min_inclusive !== false;
  const maxIncl = rec?.age_max_inclusive === true;

  if (minRaw !== null && minRaw !== undefined && minRaw !== '') {
    const minVal = Number(minRaw);
    if (minIncl ? age < minVal : age <= minVal) return false;
  }
  if (maxRaw !== null && maxRaw !== undefined && maxRaw !== '') {
    const maxVal = Number(maxRaw);
    if (maxIncl ? age > maxVal : age >= maxVal) return false;
  }
  return true;
}

function ageRangesOverlap(recA, recB) {
  const hasAgeA = (recA?.age_min ?? recA?.ageMin) != null || (recA?.age_max ?? recA?.ageMax) != null;
  const hasAgeB = (recB?.age_min ?? recB?.ageMin) != null || (recB?.age_max ?? recB?.ageMax) != null;
  if (!hasAgeA && !hasAgeB) return true;
  if (!hasAgeA || !hasAgeB) return false;

  const minA = (recA?.age_min ?? recA?.ageMin) != null ? Number(recA.age_min ?? recA.ageMin) : 0;
  const maxA = (recA?.age_max ?? recA?.ageMax) != null ? Number(recA.age_max ?? recA.ageMax) : 999;
  const minB = (recB?.age_min ?? recB?.ageMin) != null ? Number(recB.age_min ?? recB.ageMin) : 0;
  const maxB = (recB?.age_max ?? recB?.ageMax) != null ? Number(recB.age_max ?? recB.ageMax) : 999;
  const maxInclA = recA?.age_max_inclusive === true;
  const maxInclB = recB?.age_max_inclusive === true;

  const lo = Math.max(minA, minB);
  const hi = Math.min(maxA, maxB);
  if (lo < hi) return true;
  if (lo === hi) {
    // Overlap at boundary only if upper bound is inclusive on whichever interval ends at lo
    if (maxA === lo && !maxInclA) return false;
    if (maxB === lo && !maxInclB) return false;
    return true;
  }
  return false;
}

/**
 * Strips calendar dates, clock times, URLs, and phone numbers so that date strings
 * such as "31/12" or "31/12/2027" are NEVER misread as money amounts.
 */
function stripSafeNonPricingTokens(rawText) {
  const text = String(rawText || '');
  const extractedDatesIgnored = [];
  let cleaned = text.replace(/[\u2010-\u2015\u2212]/g, '-');

  // Strip URLs
  cleaned = cleaned.replace(/https?:\/\/\S+/gi, ' ');
  // Strip phone/hotline patterns e.g. (+84 236) 3556 999
  cleaned = cleaned.replace(/\(\+?\d[\d\s-]{2,}\)\s*[\d\s-]{5,}/g, ' ');
  // Strip clock times e.g. 12:00, 15:00, 18:00
  cleaned = cleaned.replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g, ' ');

  const collectAndStrip = (rx) => {
    cleaned = cleaned.replace(rx, (m) => {
      extractedDatesIgnored.push(m.trim());
      return ' ';
    });
  };

  // Date ranges like 01/06-31/12/2027 or 05-08/02/2027 or 05-08/02
  collectAndStrip(/\b(?:0?[1-9]|[12]\d|3[01])\s*-\s*(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])(?:[/.](?:20\d{2}|\d{2}))?\b/g);
  collectAndStrip(/\b(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])(?:[/.](?:20\d{2}|\d{2}))?\s*-\s*(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])(?:[/.](?:20\d{2}|\d{2}))?\b/g);
  // ISO dates YYYY-MM-DD
  collectAndStrip(/\b20\d{2}[/.-](?:0?[1-9]|1[0-2])[/.-](?:0?[1-9]|[12]\d|3[01])\b/g);
  // DD/MM/YYYY or DD.MM.YYYY
  collectAndStrip(/\b(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])[/.](?:20\d{2}|\d{2})\b/g);
  // Short DD/MM (e.g. 31/12, 24/12, 01/01, 02/09)
  collectAndStrip(/\b(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])\b/g);

  return { cleaned: cleaned.replace(/\s+/g, ' ').trim(), extractedDatesIgnored };
}

/**
 * Detects money amounts, percentage rules, min-night restrictions, or surcharge rules
 * embedded inside free-text NOTE / "Lưu ý" content.
 * Per Rule 13.27 & T22: NEVER parses money out of text to add to totals; returns BLOCK_UNSTRUCTURED_RULE.
 */
export function detectUnstructuredRuleText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) {
    return {
      hasUnstructuredRule: false,
      blockCode: null,
      signals: [],
      extractedDatesIgnored: [],
      reason: ''
    };
  }

  const { cleaned, extractedDatesIgnored } = stripSafeNonPricingTokens(raw);
  const signals = [];

  // 1. Money amounts with thousand separators (e.g. 400.000, 1,500,000)
  const moneySepMatches = cleaned.match(/\b\d{1,3}(?:[.,]\d{3})+\b/g);
  if (moneySepMatches) {
    signals.push({ type: 'MONEY_AMOUNT', matches: moneySepMatches });
  }

  // 2. Shorthand money (400k, 500k, 1.5tr, 2 triệu, 300000đ, 500000 VND)
  const moneyShortMatches = cleaned.match(/(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)?\s*(?:k|nghìn|nghin|ngàn|ngan|triệu|trieu|tr|vnđ|vnd|đồng|dong|đ)(?=$|[^\p{L}\p{N}_])/giu);
  if (moneyShortMatches) {
    signals.push({ type: 'MONEY_SHORTHAND', matches: moneyShortMatches });
  }

  // 3. Percentages affecting pricing (50%, 100%, 10%)
  const pctMatches = cleaned.match(/\b\d+(?:[.,]\d+)?\s*%/g);
  if (pctMatches) {
    signals.push({ type: 'PERCENT_RULE', matches: pctMatches });
  }

  // 4. Min/Max nights embedded in free text ("tối thiểu 2 đêm", "min 2 nights")
  const minNightMatches = cleaned.match(/(?:tối\s*thiểu|toi\s*thieu|ít\s*nhất|it\s*nhat|min(?:imum)?|tối\s*đa|toi\s*da|max(?:imum)?)\s*\d+\s*(?:đêm|dem|nights?)/giu);
  if (minNightMatches) {
    signals.push({ type: 'NIGHT_RESTRICTION', matches: minNightMatches });
  }

  // 5. Surcharge / mandatory gala / DIFF TBA rule phrases inside NOTE text
  const surchargePhraseMatches = cleaned.match(/(?:phụ\s*thu|phu\s*thu|surcharge|gala\s*bắt\s*buộc|gala\s*bat\s*buoc|tiệc\s*tối\s*bắt\s*buộc|tiec\s*toi\s*bat\s*buoc|diff\s*thông\s*báo\s*sau|diff\s*thong\s*bao\s*sau)/giu);
  if (surchargePhraseMatches) {
    const hasPricingContext = signals.length > 0
      || extractedDatesIgnored.length > 0
      || /(?:cuối\s*tuần|cuoi\s*tuan|thứ\s*[2-7]|thu\s*[2-7]|lễ|tết|le|tet|trẻ|tre|giường|giuong|người|nguoi|trả\s*phòng|tra\s*phong|liên\s*hệ|lien\s*he|on\s*request|xxx|thông\s*báo\s*sau|thong\s*bao\s*sau)/iu.test(cleaned);
    if (hasPricingContext) {
      signals.push({ type: 'SURCHARGE_PHRASE', matches: surchargePhraseMatches });
    }
  }

  if (signals.length > 0) {
    return {
      hasUnstructuredRule: true,
      blockCode: MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE,
      signals,
      extractedDatesIgnored,
      reason: 'Phát hiện quy tắc tiền/tỷ lệ/số đêm/phụ thu nằm trong ghi chú tự do (NOTE) — chặn tự báo giá theo Quy chuẩn Mẫu 04 (BLOCK_UNSTRUCTURED_RULE)'
    };
  }

  return {
    hasUnstructuredRule: false,
    blockCode: null,
    signals: [],
    extractedDatesIgnored,
    reason: ''
  };
}

function classifyRecordPrice(rec) {
  const rawText = rec?.raw_price_text ?? rec?.rawPriceText ?? (typeof rec?.amount === 'string' ? rec.amount : '');
  const rawTrim = String(rawText ?? '').trim();
  const explicitStatus = foldUpper(rec?.price_status ?? rec?.priceStatus);
  const mode = foldUpper(rec?.charge_mode ?? rec?.chargeMode);

  if (mode === MODEL04_CHARGE_MODES.NOT_APPLICABLE || explicitStatus === MODEL04_PRICE_STATUS.NOT_APPLICABLE) {
    return { priceStatus: MODEL04_PRICE_STATUS.NOT_APPLICABLE, amount: null, isFreeVerified: false, isFromText: false };
  }

  if (rawTrim && ON_REQUEST_TEXT_RE.test(rawTrim)) {
    const isFrom = FROM_TEXT_RE.test(rawTrim);
    return {
      priceStatus: isFrom ? MODEL04_PRICE_STATUS.FROM_TEXT : MODEL04_PRICE_STATUS.ON_REQUEST,
      amount: null,
      isFreeVerified: false,
      isFromText: isFrom,
      rawText: rawTrim
    };
  }

  if (explicitStatus === MODEL04_PRICE_STATUS.ON_REQUEST || explicitStatus === MODEL04_PRICE_STATUS.FROM_TEXT || explicitStatus === MODEL04_PRICE_STATUS.UNKNOWN) {
    return {
      priceStatus: explicitStatus,
      amount: null,
      isFreeVerified: false,
      isFromText: explicitStatus === MODEL04_PRICE_STATUS.FROM_TEXT,
      rawText: rawTrim
    };
  }

  const rawAmount = rec?.amount;
  if (rawAmount === null || rawAmount === undefined || rawAmount === '') {
    if (mode === MODEL04_CHARGE_MODES.INCLUDED || mode === MODEL04_CHARGE_MODES.ALREADY_INCLUDED) {
      return { priceStatus: MODEL04_PRICE_STATUS.EXACT, amount: 0, isFreeVerified: true, isFromText: false };
    }
    return { priceStatus: MODEL04_PRICE_STATUS.ON_REQUEST, amount: null, isFreeVerified: false, isFromText: false };
  }

  if (typeof rawAmount === 'string') {
    const cleanedNum = rawAmount.trim();
    if (!/^\d+$/.test(cleanedNum)) {
      return {
        priceStatus: FROM_TEXT_RE.test(cleanedNum) ? MODEL04_PRICE_STATUS.FROM_TEXT : MODEL04_PRICE_STATUS.ON_REQUEST,
        amount: null,
        isFreeVerified: false,
        isFromText: FROM_TEXT_RE.test(cleanedNum),
        rawText: cleanedNum,
        invalidAmountString: true
      };
    }
  }

  const num = Number(rawAmount);
  if (!Number.isSafeInteger(num) || num < 0) {
    return { priceStatus: MODEL04_PRICE_STATUS.UNKNOWN, amount: null, isFreeVerified: false, isFromText: false, invalidNumber: true };
  }

  if (num === 0) {
    const hasFreeEvidence = (mode === MODEL04_CHARGE_MODES.FREE || mode === MODEL04_CHARGE_MODES.INCLUDED || mode === MODEL04_CHARGE_MODES.ALREADY_INCLUDED)
      && rec?.verified_free !== false;
    return {
      priceStatus: hasFreeEvidence ? MODEL04_PRICE_STATUS.EXACT : MODEL04_PRICE_STATUS.ON_REQUEST,
      amount: hasFreeEvidence ? 0 : null,
      isFreeVerified: hasFreeEvidence,
      isFromText: false,
      unverifiedZero: !hasFreeEvidence
    };
  }

  return { priceStatus: MODEL04_PRICE_STATUS.EXACT, amount: num, isFreeVerified: false, isFromText: false };
}

function isUnapprovedNetRecord(rec) {
  const basis = foldUpper(rec?.price_basis ?? rec?.priceBasis);
  if (basis !== 'NET') return false;
  // Exception per Founder 25/12 (Rule 13.26): verified child surcharge uses source NET directly as CTV price without markup
  if (rec?.ctv_same_as_net_child_policy === true || rec?.approved_ctv_from_net === true) return false;
  return true;
}

/**
 * Validates an array of Model 04 structured records (or catalog object).
 * Catches:
 * - Missing contract keys (hotel_id, program_id, room_id/rule_id, revision_id)
 * - Unstructured pricing/restriction text inside NOTE blocks (BLOCK_UNSTRUCTURED_RULE)
 * - Blank / XXX / On request / "từ 9xxx" misclassified as 0đ
 * - Missing or ambiguous charge_unit (e.g. standalone "đêm", "lần", "tour")
 * - Missing percent_base for PERCENT_OF_BASE rules
 * - Restriction carrying a monetary amount (e.g. min_nights=2 misread as price)
 * - Unapproved NET-only rates
 * - Conflicting rules overlapping same program/room/date/weekday/key/age (CONFLICTING_RULES)
 */
export function validateModel04Records(input, opts = {}) {
  const container = Array.isArray(input) ? { records: input } : (input || {});
  const records = Array.isArray(container.records)
    ? container.records
    : (Array.isArray(container.rules) ? container.rules : []);

  const defaultHotelId = opts.hotel_id ?? opts.hotelId ?? container.hotel_id ?? container.hotelId ?? null;
  const defaultRevisionId = opts.revision_id ?? opts.revisionId ?? container.revision_id ?? container.revisionId ?? null;
  const strictContractKeys = opts.strictContractKeys !== false;

  const errors = [];
  const warnings = [];
  const stats = {
    totalRecords: records.length,
    roomPriceCount: 0,
    addonCount: 0,
    restrictionCount: 0,
    benefitCount: 0,
    noteCount: 0,
    byProgram: {}
  };

  const pushError = (code, message, rec = null, extra = {}) => {
    errors.push({
      code,
      blocking: extra.blocking !== false,
      program_id: rec?.program_id ?? rec?.programId ?? extra.program_id ?? null,
      rule_id: rec?.rule_id ?? rec?.ruleId ?? null,
      room_id: rec?.room_id ?? rec?.roomId ?? null,
      field: extra.field ?? null,
      message,
      details: extra.details ?? null
    });
  };

  const pushWarning = (code, message, rec = null, extra = {}) => {
    warnings.push({
      code,
      program_id: rec?.program_id ?? rec?.programId ?? extra.program_id ?? null,
      rule_id: rec?.rule_id ?? rec?.ruleId ?? null,
      room_id: rec?.room_id ?? rec?.roomId ?? null,
      message,
      details: extra.details ?? null
    });
  };

  // Validate top-level free-text notes if attached to container/opts
  const freeNotes = [
    ...(Array.isArray(container.notes) ? container.notes : []),
    ...(Array.isArray(opts.unstructuredNotes) ? opts.unstructuredNotes : [])
  ];
  for (const n of freeNotes) {
    const noteText = typeof n === 'string' ? n : (n?.text ?? n?.note ?? n?.content ?? '');
    const noteProgram = typeof n === 'object' && n ? (n.program_id ?? n.programId ?? null) : null;
    const scan = detectUnstructuredRuleText(noteText);
    if (scan.hasUnstructuredRule) {
      pushError(MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE, scan.reason, null, {
        program_id: noteProgram,
        field: 'notes',
        details: scan
      });
    }
  }

  const activeRoomPrices = [];
  const activeAutoAddons = [];

  for (let idx = 0; idx < records.length; idx += 1) {
    const rec = records[idx];
    if (!rec || typeof rec !== 'object') {
      pushError(MODEL04_BLOCK_CODES.MISSING_REQUIRED_KEYS, `Bản ghi tại vị trí ${idx} rỗng hoặc không phải object`);
      continue;
    }

    const blockType = foldUpper(rec.block_type ?? rec.blockType);
    const hotelId = rec.hotel_id ?? rec.hotelId ?? defaultHotelId;
    const programId = rec.program_id ?? rec.programId;
    const roomId = rec.room_id ?? rec.roomId;
    const ruleId = rec.rule_id ?? rec.ruleId;
    const revisionId = rec.revision_id ?? rec.revisionId ?? defaultRevisionId;

    if (programId) {
      if (!stats.byProgram[programId]) {
        stats.byProgram[programId] = { ROOM_PRICE: 0, ADDON: 0, RESTRICTION: 0, BENEFIT: 0, NOTE: 0 };
      }
      if (VALID_BLOCK_TYPE_SET.has(blockType)) {
        stats.byProgram[programId][blockType] += 1;
      }
    }

    if (!VALID_BLOCK_TYPE_SET.has(blockType)) {
      pushError(MODEL04_BLOCK_CODES.INVALID_BLOCK_TYPE, `block_type không hợp lệ: "${rec.block_type ?? rec.blockType}"`, rec, { field: 'block_type' });
      continue;
    }

    if (blockType === MODEL04_BLOCK_TYPES.ROOM_PRICE) stats.roomPriceCount += 1;
    else if (blockType === MODEL04_BLOCK_TYPES.ADDON) stats.addonCount += 1;
    else if (blockType === MODEL04_BLOCK_TYPES.RESTRICTION) stats.restrictionCount += 1;
    else if (blockType === MODEL04_BLOCK_TYPES.BENEFIT) stats.benefitCount += 1;
    else if (blockType === MODEL04_BLOCK_TYPES.NOTE) stats.noteCount += 1;

    // 1. Contract keys check
    if (strictContractKeys) {
      const missingKeys = [];
      if (!hotelId) missingKeys.push('hotel_id');
      if (!programId) missingKeys.push('program_id');
      if (!revisionId) missingKeys.push('revision_id');
      if (blockType === MODEL04_BLOCK_TYPES.ROOM_PRICE && !roomId && !rec.room_name && !rec.roomName) {
        missingKeys.push('room_id');
      }
      if (blockType !== MODEL04_BLOCK_TYPES.ROOM_PRICE && !ruleId) {
        missingKeys.push('rule_id');
      }
      if (missingKeys.length > 0) {
        pushError(
          MODEL04_BLOCK_CODES.MISSING_REQUIRED_KEYS,
          `Thiếu khóa hợp đồng Mẫu 04: ${missingKeys.join(', ')}`,
          rec,
          { field: missingKeys[0], details: { missingKeys } }
        );
      }
    }

    // 2. Date ranges sanity
    const ranges = getRecordDateRanges(rec);
    for (const rg of ranges) {
      if (rg.invalid || rg.toMs < rg.fromMs) {
        pushError(MODEL04_BLOCK_CODES.INVALID_DATE_RANGE, 'Khoảng ngày stay_from..stay_to không hợp lệ', rec, { field: 'stay_from' });
      }
    }
    const bookStart = rec.book_start ?? rec.bookStart;
    const bookEnd = rec.book_end ?? rec.bookEnd;
    if (bookStart && bookEnd) {
      const bs = parseIsoDate(bookStart);
      const be = parseIsoDate(bookEnd);
      if (!bs || !be || isoToMs(be) < isoToMs(bs)) {
        pushError(MODEL04_BLOCK_CODES.INVALID_DATE_RANGE, 'Khoảng ngày đặt book_start..book_end không hợp lệ', rec, { field: 'book_start' });
      }
    }

    // 3. Age range sanity
    const ageMin = rec.age_min ?? rec.ageMin;
    const ageMax = rec.age_max ?? rec.ageMax;
    if (ageMin !== null && ageMin !== undefined && ageMin !== '') {
      const minN = Number(ageMin);
      if (!Number.isFinite(minN) || minN < 0) {
        pushError(MODEL04_BLOCK_CODES.INVALID_AGE_RANGE, `age_min không hợp lệ: ${ageMin}`, rec, { field: 'age_min' });
      }
    }
    if (ageMin != null && ageMin !== '' && ageMax != null && ageMax !== '') {
      const minN = Number(ageMin);
      const maxN = Number(ageMax);
      const maxIncl = rec.age_max_inclusive === true;
      if (!Number.isFinite(maxN) || (maxIncl ? minN > maxN : minN >= maxN)) {
        pushError(MODEL04_BLOCK_CODES.INVALID_AGE_RANGE, `Khoảng tuổi [${minN}, ${maxN}${maxIncl ? ']' : ')'} không hợp lệ`, rec, { field: 'age_max' });
      }
    }

    // 4. NOTE block unstructured pricing detection
    if (blockType === MODEL04_BLOCK_TYPES.NOTE) {
      const noteText = rec.text ?? rec.note ?? rec.content ?? rec.description ?? '';
      const scan = detectUnstructuredRuleText(noteText);
      if (scan.hasUnstructuredRule) {
        pushError(MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE, scan.reason, rec, {
          field: 'text',
          details: scan
        });
      }
      continue;
    }

    // 5. RESTRICTION block check: must NEVER have monetary amount
    if (blockType === MODEL04_BLOCK_TYPES.RESTRICTION) {
      if (rec.amount !== null && rec.amount !== undefined && rec.amount !== '') {
        pushError(
          MODEL04_BLOCK_CODES.RESTRICTION_HAS_AMOUNT,
          'Khối RESTRICTION không được chứa số tiền amount (tránh đọc min_nights thành giá tiền)',
          rec,
          { field: 'amount' }
        );
      }
      continue;
    }

    // 6. BENEFIT block: no pricing validation needed unless wrongly given charge_mode AUTO_ADD
    if (blockType === MODEL04_BLOCK_TYPES.BENEFIT) {
      continue;
    }

    // 7. ROOM_PRICE & ADDON pricing validation
    const chargeMode = foldUpper(rec.charge_mode ?? rec.chargeMode) || (blockType === MODEL04_BLOCK_TYPES.ROOM_PRICE ? MODEL04_CHARGE_MODES.BASE : MODEL04_CHARGE_MODES.AUTO_ADD);
    if (!VALID_CHARGE_MODE_SET.has(chargeMode)) {
      pushError(MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE, `charge_mode không hợp lệ: "${rec.charge_mode ?? rec.chargeMode}"`, rec, { field: 'charge_mode' });
    }

    const isPercent = rec.percent !== null && rec.percent !== undefined && rec.percent !== '';
    const unitCheck = normalizeChargeUnit(rec.charge_unit ?? rec.chargeUnit);

    if (chargeMode !== MODEL04_CHARGE_MODES.NOT_APPLICABLE && chargeMode !== MODEL04_CHARGE_MODES.INCLUDED && chargeMode !== MODEL04_CHARGE_MODES.ALREADY_INCLUDED) {
      if (!unitCheck.ok) {
        pushError(MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT, unitCheck.reason, rec, {
          field: 'charge_unit',
          details: { rawUnit: rec.charge_unit ?? rec.chargeUnit }
        });
      }
    }

    if (isPercent || unitCheck.unit === MODEL04_CHARGE_UNITS.PERCENT_OF_BASE) {
      const pct = Number(rec.percent);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 5) {
        pushError(
          MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE,
          `Tỷ lệ phần trăm không hợp lệ (${rec.percent}); phải lưu dạng thập phân như 0.5 cho 50%, không đọc thành VND`,
          rec,
          { field: 'percent' }
        );
      }
      const pBase = foldUpper(rec.percent_base ?? rec.percentBase);
      if (!pBase || !VALID_PERCENT_BASE_SET.has(pBase)) {
        pushError(
          MODEL04_BLOCK_CODES.MISSING_PERCENT_BASE,
          'Khoản phụ thu theo % thiếu cơ sở tính (percent_base: FIRST_NIGHT / LAST_NIGHT / ELIGIBLE_TOTAL / NIGHT_RATE)',
          rec,
          { field: 'percent_base', details: { chargeMode } }
        );
      }
    } else {
      const priceInfo = classifyRecordPrice(rec);
      if (priceInfo.invalidAmountString || priceInfo.invalidNumber) {
        pushError(
          MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          `Giá trị amount không hợp lệ ("${rec.amount}") — không tự biến thành 0đ`,
          rec,
          { field: 'amount', blocking: chargeMode === MODEL04_CHARGE_MODES.BASE || chargeMode === MODEL04_CHARGE_MODES.AUTO_ADD }
        );
      } else if (priceInfo.unverifiedZero) {
        pushError(
          MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          'Giá bằng 0 nhưng không có chứng cứ FREE/INCLUDED — cấm tự coi miễn phí',
          rec,
          { field: 'amount' }
        );
      } else if (priceInfo.priceStatus === MODEL04_PRICE_STATUS.ON_REQUEST || priceInfo.priceStatus === MODEL04_PRICE_STATUS.FROM_TEXT) {
        pushWarning(
          MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          'Khoản giá ở trạng thái ON_REQUEST/FROM_TEXT — chặn tổng chính xác khi áp dụng',
          rec
        );
      }

      // Guard against typo anomaly when source_verified_amount is provided (e.g. 10.000.000 vs 1.000.000 KOI extra bed)
      if (rec.source_verified_amount != null && priceInfo.amount != null && Number(rec.source_verified_amount) !== priceInfo.amount) {
        pushError(
          MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE,
          `Lệch số tiền so với nguồn xác minh (${priceInfo.amount} vs ${rec.source_verified_amount})`,
          rec,
          { field: 'amount', details: { amount: priceInfo.amount, source_verified_amount: Number(rec.source_verified_amount) } }
        );
      }
    }

    // 8. Unapproved NET-only rate warning (engine blocks when selected)
    if (isUnapprovedNetRecord(rec)) {
      pushWarning(
        MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
        'Bản ghi chỉ có giá NET nội bộ chưa được duyệt giá bán CTV — chặn tự bán và không lộ NET',
        rec
      );
    }

    // 9. Collect for conflict detection
    if (blockType === MODEL04_BLOCK_TYPES.ROOM_PRICE && chargeMode === MODEL04_CHARGE_MODES.BASE) {
      activeRoomPrices.push({ rec, ranges, weekdays: parseWeekdaysFilter(rec.weekdays), priceInfo: classifyRecordPrice(rec) });
    } else if (blockType === MODEL04_BLOCK_TYPES.ADDON && chargeMode === MODEL04_CHARGE_MODES.AUTO_ADD) {
      activeAutoAddons.push({ rec, ranges, weekdays: parseWeekdaysFilter(rec.weekdays), priceInfo: classifyRecordPrice(rec) });
    }
  }

  // Conflict detection: ROOM_PRICE
  for (let i = 0; i < activeRoomPrices.length; i += 1) {
    for (let j = i + 1; j < activeRoomPrices.length; j += 1) {
      const a = activeRoomPrices[i];
      const b = activeRoomPrices[j];
      if ((a.rec.program_id ?? a.rec.programId) !== (b.rec.program_id ?? b.rec.programId)) continue;
      if (normalizeMarket(a.rec.market, 'DOM') !== normalizeMarket(b.rec.market, 'DOM')) continue;
      if (normalizeSegment(a.rec.segment, 'FIT') !== normalizeSegment(b.rec.segment, 'FIT')) continue;
      if (!scopesOverlap(a.rec, b.rec)) continue;
      if (!rangesOverlap(a.ranges, b.ranges)) continue;
      if (!weekdaysOverlap(a.weekdays, b.weekdays)) continue;
      const precA = Number(a.rec.precedence ?? a.rec.priority ?? 0);
      const precB = Number(b.rec.precedence ?? b.rec.priority ?? 0);
      if (precA !== precB) continue;
      if (a.priceInfo.amount !== b.priceInfo.amount) {
        pushError(
          MODEL04_BLOCK_CODES.CONFLICTING_RULES,
          `Xung đột 2 mức giá ROOM_PRICE cùng hạng/kỳ/thứ (${a.rec.rule_id ?? a.rec.room_id}: ${a.priceInfo.amount} vs ${b.rec.rule_id ?? b.rec.room_id}: ${b.priceInfo.amount})`,
          a.rec,
          { details: { ruleA: a.rec.rule_id ?? a.rec.room_id, ruleB: b.rec.rule_id ?? b.rec.room_id } }
        );
      }
    }
  }

  // Conflict detection: AUTO_ADD ADDON
  for (let i = 0; i < activeAutoAddons.length; i += 1) {
    for (let j = i + 1; j < activeAutoAddons.length; j += 1) {
      const a = activeAutoAddons[i];
      const b = activeAutoAddons[j];
      if ((a.rec.program_id ?? a.rec.programId) !== (b.rec.program_id ?? b.rec.programId)) continue;
      if (normalizeMarket(a.rec.market, 'DOM') !== normalizeMarket(b.rec.market, 'DOM')) continue;
      if (normalizeSegment(a.rec.segment, 'FIT') !== normalizeSegment(b.rec.segment, 'FIT')) continue;
      const keyA = canonicalChargeFamily(a.rec.charge_key ?? a.rec.chargeKey ?? a.rec.type ?? a.rec.display_name ?? '');
      const keyB = canonicalChargeFamily(b.rec.charge_key ?? b.rec.chargeKey ?? b.rec.type ?? b.rec.display_name ?? '');
      if (!keyA || keyA !== keyB) continue;
      if (!scopesOverlap(a.rec, b.rec)) continue;
      if (!rangesOverlap(a.ranges, b.ranges)) continue;
      if (!weekdaysOverlap(a.weekdays, b.weekdays)) continue;
      if (!ageRangesOverlap(a.rec, b.rec)) continue;
      const tierA = canonicalKey(a.rec.tier ?? a.rec.tier_key ?? '');
      const tierB = canonicalKey(b.rec.tier ?? b.rec.tier_key ?? '');
      if (tierA && tierB && tierA !== tierB) continue;
      const precA = Number(a.rec.precedence ?? a.rec.priority ?? 0);
      const precB = Number(b.rec.precedence ?? b.rec.priority ?? 0);
      if (precA !== precB) continue;
      const valA = a.rec.percent != null ? `pct:${a.rec.percent}` : `amt:${a.priceInfo.amount}`;
      const valB = b.rec.percent != null ? `pct:${b.rec.percent}` : `amt:${b.priceInfo.amount}`;
      if (valA !== valB) {
        pushError(
          MODEL04_BLOCK_CODES.CONFLICTING_RULES,
          `Xung đột 2 luật ADDON cùng charge_key "${keyA}" (${a.rec.rule_id}: ${valA} vs ${b.rec.rule_id}: ${valB})`,
          a.rec,
          { details: { ruleA: a.rec.rule_id, ruleB: b.rec.rule_id, chargeKey: keyA } }
        );
      }
    }
  }

  const blockingErrors = errors.filter((e) => e.blocking !== false);
  return {
    valid: errors.length === 0,
    blocked: blockingErrors.length > 0,
    blockCode: blockingErrors[0]?.code ?? null,
    blockReason: blockingErrors[0]?.message ?? '',
    errors,
    warnings,
    stats
  };
}

/**
 * Extracts distinct room catalog entries STRICTLY from ROOM_PRICE blocks.
 * Guarantees 0 room categories are ever generated from ADDON / RESTRICTION / BENEFIT / NOTE rows.
 */
export function extractModel04Rooms(input) {
  const container = Array.isArray(input) ? { records: input } : (input || {});
  const records = Array.isArray(container.records) ? container.records : (Array.isArray(container.rules) ? container.rules : []);
  const seen = new Map();

  for (const rec of records) {
    if (!rec || foldUpper(rec.block_type ?? rec.blockType) !== MODEL04_BLOCK_TYPES.ROOM_PRICE) continue;
    const programId = rec.program_id ?? rec.programId ?? '';
    const roomId = rec.room_id ?? rec.roomId ?? rec.room_scope ?? rec.roomScope ?? rec.room_name ?? rec.roomName ?? '';
    if (!roomId) continue;
    const key = `${canonicalKey(programId)}::${canonicalKey(roomId)}`;
    if (!seen.has(key)) {
      seen.set(key, {
        programId,
        roomId: String(roomId),
        roomName: String(rec.room_name ?? rec.roomName ?? roomId),
        market: normalizeMarket(rec.market, 'DOM'),
        segment: normalizeSegment(rec.segment, 'FIT'),
        sourceOccupancyText: rec.source_occupancy_text ?? rec.sourceOccupancyText ?? null,
        includedAdults: rec.included_adults ?? rec.includedAdults ?? null,
        rateCount: 0
      });
    }
    seen.get(key).rateCount += 1;
  }
  return Array.from(seen.values());
}

function extractRecordLeadDays(rec, prog = null) {
  const rawLead = rec?.min_lead_days ?? rec?.minLeadDays ?? prog?.min_lead_days ?? prog?.minLeadDays ?? null;
  if (rawLead !== null && rawLead !== undefined && Number.isFinite(Number(rawLead)) && Number(rawLead) > 0) {
    return Math.round(Number(rawLead));
  }
  const text = foldUpper([rec?.display_name, rec?.displayName, rec?.rate_label, rec?.colLabel, prog?.title, prog?.label].filter(Boolean).join(' ')).replace(/≥/g, '>=');
  const m1 = /(?:DAT\s*(?:SOM\s*)?TRUOC|DAT\s*SOM|EARLY\s*BIRD(?:\s*TRUOC)?|TRUOC)(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?\s*(\d{1,3})\s*(?:[-–—]\s*\d{1,3}\s*)?(?:NGAY|DAYS?)\b/.exec(text);
  if (m1) return Number(m1[1]);
  const mEb = /\bEB\s*[-–—]?\s*(\d{1,3})(?:\s*(?:NGAY|DAYS?|N|D))?\b/.exec(text);
  if (mEb) return Number(mEb[1]);
  if (rec?.early_bird === true || rec?.earlyBird === true || /\b(?:EARLY\s*BIRD|DAT\s*SOM)\b/.test(text)) return 1;
  return 0;
}

function extractRecordMinRooms(rec, prog = null) {
  const direct = Number(rec?.min_rooms ?? rec?.minRooms ?? prog?.min_rooms ?? prog?.minRooms ?? 0);
  if (Number.isFinite(direct) && direct >= 2) return Math.round(direct);
  const text = foldUpper([rec?.display_name, rec?.displayName, rec?.rate_label, rec?.colLabel, prog?.title, prog?.label].filter(Boolean).join(' ')).replace(/≥/g, '>=');
  const mRange = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TO)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b/.exec(text);
  if (mRange && Number(mRange[1]) >= 2) return Number(mRange[1]);
  const mMin = /(?:TU|IT\s*NHAT|TOI\s*THIEU|AT\s*LEAST|>=)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)(?!\s*TRO\s*XUONG)\b|\b(\d{1,2})\s*(?:PHONG|ROOMS?)\s*TRO\s*LEN\b/.exec(text);
  if (mMin) {
    const n = Number(mMin[1] || mMin[2]);
    if (Number.isFinite(n) && n >= 2) return n;
  }
  return 0;
}

function isRecordGitRate(rec, prog = null) {
  const seg = normalizeSegment(rec?.segment ?? prog?.segment, 'FIT');
  if (seg === 'GIT') return true;
  const minRooms = extractRecordMinRooms(rec, prog);
  if (minRooms >= 5) return true;
  const text = foldUpper([rec?.display_name, rec?.displayName, rec?.rate_label, rec?.colLabel, prog?.title, prog?.label].filter(Boolean).join(' '));
  return /\b(?:GIT|KHACH\s*DOAN|DOAN\s*KHACH|GROUP\s*RATE)\b/.test(text);
}

function extractRecordOwnMinNights(rec, prog = null) {
  let mn = 0;
  for (const raw of [rec?.min_nights, rec?.minNights, prog?.min_nights, prog?.minNights]) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 2) mn = Math.max(mn, Math.round(n));
  }
  const text = foldUpper([rec?.display_name, rec?.displayName, rec?.rate_label, rec?.colLabel].filter(Boolean).join(' ')).replace(/≥/g, '>=');
  if (text) {
    const mMin = /(?:TOI\s*THIEU|IT\s*NHAT|MIN(?:IMUM)?(?:\s*STAY)?|TU|>=)\s*0?(\d{1,2})\s*\+?\s*(?:DEM|NIGHTS?)\b/.exec(text);
    if (mMin && Number(mMin[1]) >= 2) mn = Math.max(mn, Number(mMin[1]));
    const mPkg = /\b\d{1,2}\s*N\s*(\d{1,2})\s*D\b|(?:PHONG|VILLA|GOI)\s*\/\s*(\d{1,2})\s*(?:DEM|NIGHTS?)\b/.exec(text);
    if (mPkg) {
      const pn = Number(mPkg[1] || mPkg[2]);
      if (pn >= 2) mn = Math.max(mn, pn);
    }
  }
  return mn >= 2 ? mn : 0;
}

function normalizeMsDayIntervals(ranges = [], minFromMs = null) {
  const DAY_MS = 86400000;
  const raw = [];
  for (const rg of ranges) {
    if (!rg || rg.invalid) continue;
    const f = Math.floor(rg.fromMs / DAY_MS);
    const t = Math.floor(rg.toMs / DAY_MS);
    if (!Number.isFinite(f) || !Number.isFinite(t) || t < f) continue;
    const ef = minFromMs !== null ? Math.max(f, Math.floor(minFromMs / DAY_MS)) : f;
    if (ef <= t) raw.push([ef, t]);
  }
  if (!raw.length) return [];
  raw.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    if (raw[i][0] <= prev[1] + 1) {
      if (raw[i][1] > prev[1]) prev[1] = raw[i][1];
    } else {
      merged.push(raw[i]);
    }
  }
  return merged;
}

function subtractMsDayIntervals(baseIntervals, subIntervals) {
  if (!baseIntervals.length || !subIntervals.length) return baseIntervals;
  let cur = baseIntervals.map(([a, b]) => [a, b]);
  for (const [sa, sb] of subIntervals) {
    const next = [];
    for (const [a, b] of cur) {
      if (sb < a || sa > b) {
        next.push([a, b]);
      } else {
        if (sa > a) next.push([a, sa - 1]);
        if (sb < b) next.push([sb + 1, b]);
      }
    }
    cur = next;
    if (!cur.length) break;
  }
  return cur;
}

function buildConditionalLabel({ leadDays = 0, isGit = false, minRooms = 0, isInboundOnly = false, bookingReason = '', minNightsLabel = '', rec = null }) {
  const parts = [];
  if (bookingReason) parts.push(bookingReason);
  if (leadDays > 0) {
    const rawText = String(rec?.display_name ?? rec?.displayName ?? rec?.colLabel ?? '').trim();
    const mRange = /trước\s*(\d{1,3}\s*[-–—]\s*\d{1,3}\s*ngày)/iu.exec(rawText);
    if (mRange) parts.push(`Đặt trước ${mRange[1]}`);
    else parts.push(`Đặt trước ≥${leadDays} ngày`);
  }
  if (isGit) {
    parts.push(minRooms >= 5 ? `Khách đoàn từ ${minRooms} phòng` : 'Khách đoàn GIT');
  } else if (minRooms >= 2) {
    parts.push(`Từ ${minRooms} phòng`);
  }
  if (isInboundOnly) {
    parts.push('Thị trường Inbound');
  }
  if (minNightsLabel) {
    parts.push(minNightsLabel);
  }
  return parts.join(' · ') || 'Áp dụng có điều kiện';
}

function pickBestM04PoolWithMinNightsRuleA(pool) {
  if (!Array.isArray(pool) || !pool.length) return null;
  const noMin = pool.filter((c) => !(Number(c.minNights || 0) >= 2));
  const target = noMin.length ? noMin : pool;
  const best = target.reduce((a, b) => {
    if (b.amountVnd !== a.amountVnd) return b.amountVnd < a.amountVnd ? b : a;
    return (Number(b.minNights || 0) < Number(a.minNights || 0)) ? b : a;
  });
  const effMinNights = noMin.length ? null : (Number(best.minNights || 0) >= 2 ? Math.round(Number(best.minNights)) : null);
  const minNightsLabel = effMinNights ? `Tối thiểu ${effMinNights} đêm` : '';
  return { best, fromPriceMinNights: effMinNights, minNightsLabel };
}

/**
 * Picks the representative "From" price for hotel catalog cards.
 * STRICTLY reads ONLY active, eligible, exact ROOM_PRICE records (never child/holiday surcharges!).
 * Quy chuẩn 4 (28/12/2026) + Thẻ 32 #12 M12:
 * - Default card price = lowest price across ALL valid open-for-booking stay periods (including future 2027),
 *   FIT domestic (or ALL markets including domestic), NOT GIT, NOT minRooms >= 2, NOT Early Bird (min_lead_days > 0),
 *   NOT expired (stay/book), NOT not-yet-open / unverified booking period, NOT stopped/blacked out.
 * - Min-Nights Rule A: Prefer minNights <= 1. ONLY when 100% of valid open rates require minNights >= 2,
 *   return the lowest with explicit `fromPriceMinNights` & `minNightsLabel` ("Tối thiểu X đêm").
 * - If a hotel ONLY has conditional / unverified-booking rates, returns status 'CONDITIONAL'
 *   with explicit conditionLabel instead of showing it as a standard unconditional rate.
 */
export function pickModel04CardFromPrice(input, opts = {}) {
  const container = Array.isArray(input) ? { records: input } : (input || {});
  const records = Array.isArray(container.records) ? container.records : (Array.isArray(container.rules) ? container.rules : []);
  const programs = Array.isArray(container.programs) ? container.programs : [];
  const programMap = new Map(programs.map((p) => [p.program_id ?? p.programId ?? p.id, p]));

  const asOfDate = parseIsoDate(opts.asOfDate ?? opts.bookingDate ?? opts.today) || getVietnamTodayIso();
  const asOfMs = isoToMs(asOfDate);
  const explicitMarket = opts.market ? normalizeMarket(opts.market) : null;
  const explicitSegment = opts.segment ? normalizeSegment(opts.segment) : null;
  const wantProgramId = opts.programId ?? opts.program_id ?? null;
  const wantRoomId = opts.roomId ?? opts.room_id ?? null;
  const includeExpired = opts.includeExpired === true;

  const UNCLEAR_BOOK_RE = /\b(?:TUY\s*CHUONG\s*TRINH|THEO\s*(?:TUNG\s*)?CHUONG\s*TRINH|DANG\s*CAP\s*NHAT|CHO\s*XAC\s*NHAN|KIEM\s*TRA\s*HIEU\s*LUC|TBA)\b/;

  // Collect STOP_SALE / BLACKOUT / MIN_STAY / MIN_NIGHTS restrictions per program
  const restrictions = records.filter((r) => foldUpper(r?.block_type ?? r?.blockType) === MODEL04_BLOCK_TYPES.RESTRICTION);

  const standardPool = [];
  const unverifiedBookingPool = [];
  const conditionalPool = [];

  for (const rec of records) {
    if (!rec || foldUpper(rec.block_type ?? rec.blockType) !== MODEL04_BLOCK_TYPES.ROOM_PRICE) continue;
    const mode = foldUpper(rec.charge_mode ?? rec.chargeMode) || MODEL04_CHARGE_MODES.BASE;
    if (mode !== MODEL04_CHARGE_MODES.BASE) continue;

    const programId = rec.program_id ?? rec.programId ?? '';
    if (wantProgramId && programId !== wantProgramId) continue;

    const prog = programMap.get(programId) || null;
    if (prog && (prog.stop_sale === true || prog.stopSale === true || prog.expired === true || foldUpper(prog.status) === 'STOP_SALE' || foldUpper(prog.status) === 'PAUSED_ERROR')) {
      continue;
    }
    if (rec.stop_sale === true || rec.stopSale === true || foldUpper(rec.status) === 'STOP_SALE') continue;

    if (explicitMarket && !marketMatches(rec.market ?? prog?.market, explicitMarket)) continue;
    if (explicitSegment && !segmentMatches(rec.segment ?? prog?.segment, explicitSegment)) continue;

    const roomId = rec.room_id ?? rec.roomId ?? rec.room_scope ?? rec.roomScope ?? '';
    const roomName = rec.room_name ?? rec.roomName ?? roomId;
    if (wantRoomId && canonicalKey(roomId) !== canonicalKey(wantRoomId) && canonicalKey(roomName) !== canonicalKey(wantRoomId)) continue;

    const ranges = getRecordDateRanges(rec);
    const validRanges = ranges.filter((r) => !r.invalid);

    // Booking / stay expiry & opening check
    let bookingUnverified = false;
    let bookingReason = '';
    if (!includeExpired) {
      const bookEnd = parseIsoDate(rec.book_end ?? rec.bookEnd ?? prog?.book_end ?? prog?.bookEnd);
      if (bookEnd && asOfMs > isoToMs(bookEnd)) continue;

      if (validRanges.length) {
        const latestStayMs = Math.max(...validRanges.map((r) => r.toMs));
        if (Number.isFinite(latestStayMs) && asOfMs > latestStayMs) continue;
      }

      const bookStart = parseIsoDate(rec.book_start ?? rec.bookStart ?? prog?.book_start ?? prog?.bookStart);
      const hasExplicitBookDates = Boolean(bookStart || bookEnd);
      if (bookStart && asOfMs < isoToMs(bookStart)) {
        bookingUnverified = true;
        bookingReason = `Mở đặt từ ${bookStart.slice(8, 10)}/${bookStart.slice(5, 7)}/${bookStart.slice(0, 4)}`;
      } else {
        const ownBookPeriod = String(rec.booking_period ?? rec.bookingPeriod ?? prog?.booking_period ?? prog?.bookingPeriod ?? '').trim();
        const rawBookPeriod = ownBookPeriod || (hasExplicitBookDates ? '' : String(container.booking_period ?? container.bookingPeriod ?? '').trim());
        const explicitUnv = rec.booking_window_unverified === true || rec.bookingWindowUnverified === true || prog?.booking_window_unverified === true || prog?.bookingWindowUnverified === true;
        const earliestStayMs = validRanges.length ? Math.min(...validRanges.map((r) => r.fromMs)) : null;
        const allFutureStay = earliestStayMs !== null && earliestStayMs > asOfMs;
        if (explicitUnv || (rawBookPeriod && UNCLEAR_BOOK_RE.test(foldUpper(rawBookPeriod)) && allFutureStay)) {
          bookingUnverified = true;
          bookingReason = 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales';
        }
      }
    }

    // Must have valid unit and verified EXACT non-NET-only amount > 0
    const unitCheck = normalizeChargeUnit(rec.charge_unit ?? rec.chargeUnit);
    if (!unitCheck.ok) continue;
    if (isUnapprovedNetRecord(rec)) continue;

    const priceInfo = classifyRecordPrice(rec);
    if (priceInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || priceInfo.amount === null || priceInfo.amount <= 0) continue;

    // Subtract STOP_SALE / BLACKOUT from remaining active stay days (>= asOfMs)
    const activeDayIntervals = validRanges.length
      ? normalizeMsDayIntervals(validRanges, includeExpired ? null : asOfMs)
      : [];
    const blockIntervals = [];
    const minStayRstRules = [];
    for (const rst of restrictions) {
      if ((rst.program_id ?? rst.programId) !== programId) continue;
      if (!roomMatchesScope(rst, roomId, roomName)) continue;
      const rstType = foldUpper(rst.restriction_type ?? rst.restrictionType ?? rst.type);
      const rstRanges = getRecordDateRanges(rst).filter((rr) => !rr.invalid);
      if (!rstRanges.length) continue;
      if (rstType === 'STOP_SALE' || rstType === 'BLACKOUT') {
        blockIntervals.push(...rstRanges);
      } else if (rstType === 'MIN_STAY' || rstType === 'MIN_NIGHTS') {
        const mnVal = Number(rst.min_nights ?? rst.minNights ?? 0);
        if (Number.isFinite(mnVal) && mnVal >= 2) {
          minStayRstRules.push({ minNights: Math.round(mnVal), intervals: normalizeMsDayIntervals(rstRanges) });
        }
      }
    }
    let remainingActiveIntervals = activeDayIntervals;
    if (activeDayIntervals.length && blockIntervals.length) {
      remainingActiveIntervals = subtractMsDayIntervals(activeDayIntervals, normalizeMsDayIntervals(blockIntervals));
      if (!remainingActiveIntervals.length) continue;
    }

    // Effective minNights: own record/program min_nights + date-scoped MIN_STAY restriction only if 100% of remaining active days are covered
    const ownMinNights = extractRecordOwnMinNights(rec, prog);
    let dateScopedMinNights = 0;
    if (remainingActiveIntervals.length && minStayRstRules.length) {
      const allMinStayIntervals = minStayRstRules.flatMap((r) => r.intervals);
      const uncovered = subtractMsDayIntervals(remainingActiveIntervals, allMinStayIntervals);
      if (uncovered.length === 0) {
        let minCov = Infinity;
        for (const r of minStayRstRules) {
          const overlaps = remainingActiveIntervals.some(([a, b]) => r.intervals.some(([ra, rb]) => ra <= b && rb >= a));
          if (overlaps && r.minNights < minCov) minCov = r.minNights;
        }
        if (Number.isFinite(minCov)) dateScopedMinNights = minCov;
      }
    }
    const effMinNights = Math.max(ownMinNights, dateScopedMinNights);

    const recMarket = normalizeMarket(rec.market ?? prog?.market, 'DOM');
    const recSegment = normalizeSegment(rec.segment ?? prog?.segment, 'FIT');
    const leadDays = extractRecordLeadDays(rec, prog);
    const minRooms = extractRecordMinRooms(rec, prog);
    const isGit = isRecordGitRate(rec, prog);
    const hasMinRooms = minRooms >= 2;
    const isInboundOnly = !explicitMarket && !marketMatches(recMarket, 'DOM');
    const isConditional = (!explicitSegment && (isGit || hasMinRooms)) || leadDays > 0 || isInboundOnly;

    const candidate = {
      found: true,
      amountVnd: priceInfo.amount,
      roomId: String(roomId),
      roomName: String(roomName),
      programId,
      market: recMarket,
      segment: recSegment,
      minLeadDays: leadDays,
      minRooms: minRooms >= 2 ? minRooms : null,
      minNights: effMinNights >= 2 ? effMinNights : 0,
      isGit,
      isInboundOnly,
      bookingUnverified,
      bookingReason,
      rec,
      chargeUnit: unitCheck.unit,
      revisionId: rec.revision_id ?? rec.revisionId ?? container.revision_id ?? container.revisionId ?? null
    };

    if (isConditional) {
      conditionalPool.push(candidate);
    } else if (bookingUnverified) {
      unverifiedBookingPool.push(candidate);
    } else {
      standardPool.push(candidate);
    }
  }

  const unvPick = pickBestM04PoolWithMinNightsRuleA(unverifiedBookingPool);

  if (standardPool.length) {
    const picked = pickBestM04PoolWithMinNightsRuleA(standardPool);
    const { best, fromPriceMinNights, minNightsLabel } = picked;
    const hasUnv = Boolean(unvPick);
    return {
      found: true,
      status: MODEL04_QUOTE_STATUS.PRICED,
      isConditional: false,
      conditionLabel: '',
      amountVnd: best.amountVnd,
      displayPrice: minNightsLabel ? `${formatVnd(best.amountVnd)} (${minNightsLabel})` : formatVnd(best.amountVnd),
      fromPriceMinNights,
      minNights: fromPriceMinNights,
      minNightsLabel,
      roomId: best.roomId,
      roomName: best.roomName,
      programId: best.programId,
      market: best.market,
      segment: best.segment,
      minLeadDays: best.minLeadDays,
      chargeUnit: best.chargeUnit,
      revisionId: best.revisionId,
      needsBookingWindowVerification: hasUnv,
      bookingWindowUnverified: false,
      bookingVerificationWarning: hasUnv ? `${formatVnd(unvPick.best.amountVnd)} (${unvPick.best.bookingReason})` : ''
    };
  }

  if (unverifiedBookingPool.length) {
    const { best, fromPriceMinNights, minNightsLabel } = unvPick;
    const condLabel = buildConditionalLabel({ bookingReason: best.bookingReason, minNightsLabel, rec: best.rec });
    return {
      found: true,
      status: 'CONDITIONAL',
      isConditional: true,
      conditionLabel: condLabel,
      amountVnd: best.amountVnd,
      displayPrice: `Từ ${formatVnd(best.amountVnd)} (${condLabel})`,
      fromPriceMinNights,
      minNights: fromPriceMinNights,
      minNightsLabel,
      roomId: best.roomId,
      roomName: best.roomName,
      programId: best.programId,
      market: best.market,
      segment: best.segment,
      minLeadDays: best.minLeadDays,
      chargeUnit: best.chargeUnit,
      revisionId: best.revisionId,
      needsBookingWindowVerification: true,
      bookingWindowUnverified: true,
      bookingVerificationWarning: condLabel
    };
  }

  if (conditionalPool.length) {
    const picked = pickBestM04PoolWithMinNightsRuleA(conditionalPool);
    const { best, fromPriceMinNights, minNightsLabel } = picked;
    const condLabel = buildConditionalLabel({
      leadDays: best.minLeadDays,
      isGit: best.isGit,
      minRooms: best.minRooms || 0,
      isInboundOnly: best.isInboundOnly,
      minNightsLabel,
      rec: best.rec
    });
    return {
      found: true,
      status: 'CONDITIONAL',
      isConditional: true,
      conditionLabel: condLabel,
      amountVnd: best.amountVnd,
      displayPrice: `Từ ${formatVnd(best.amountVnd)} (${condLabel})`,
      fromPriceMinNights,
      minNights: fromPriceMinNights,
      minNightsLabel,
      roomId: best.roomId,
      roomName: best.roomName,
      programId: best.programId,
      market: best.market,
      segment: best.segment,
      minLeadDays: best.minLeadDays,
      chargeUnit: best.chargeUnit,
      revisionId: best.revisionId,
      needsBookingWindowVerification: false,
      bookingWindowUnverified: false,
      bookingVerificationWarning: ''
    };
  }

  return {
    found: false,
    status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
    isConditional: false,
    conditionLabel: '',
    amountVnd: null,
    displayPrice: 'Liên hệ Sales',
    fromPriceMinNights: null,
    minNights: null,
    minNightsLabel: '',
    roomId: null,
    roomName: null,
    programId: wantProgramId,
    chargeUnit: null,
    revisionId: container.revision_id ?? container.revisionId ?? null,
    needsBookingWindowVerification: false,
    bookingWindowUnverified: false,
    bookingVerificationWarning: ''
  };
}

function scrubTextForRole(str, isRestrictedRole) {
  if (!isRestrictedRole || typeof str !== 'string') return str;
  if (!NET_LEAK_TEXT_RE.test(str)) return str;
  return str
    .replace(/(?<![\p{L}\p{N}_])giá\s*nett?(?![\p{L}\p{N}_])/giu, 'giá tham khảo')
    .replace(/(?<![\p{L}\p{N}_])nett?(?![\p{L}\p{N}_])/giu, '')
    .replace(/(?<![\p{L}\p{N}_])(?:giá\s*vốn|giá\s*nhập|nội\s*bộ|bản\s*duyệt|ai\s*xác\s*minh\s*nguồn|source_ref|evidence_cell)(?![\p{L}\p{N}_])/giu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Strips NET prices, internal contract fields, and technical audit pointers for CTV/Client roles.
 * Guarantees 0 NET leakage in JSON/API/PDF/export outputs (Rule 4.2, 8.3, 13.22, T25).
 */
export function sanitizeModel04QuoteForRole(quote, role = 'ctv') {
  const normRole = foldUpper(role || 'ctv');
  const isCtvOrClient = normRole === 'CTV' || normRole === 'CLIENT' || normRole === 'GUEST' || normRole === 'PUBLIC';
  const isSales = normRole === 'SALES';
  const isPrivileged = normRole === 'FOUNDER' || normRole === 'PRODUCT' || normRole === 'OPS_ADMIN' || normRole === 'ADMIN';

  const strippedKeys = isCtvOrClient ? STRIPPED_KEYS_CTV : (isSales ? STRIPPED_KEYS_SALES : new Set());

  const visit = (val) => {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') return scrubTextForRole(val, isCtvOrClient);
    if (typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(visit);

    const out = {};
    const basisVal = foldUpper(val.priceBasis ?? val.price_basis);
    const redactNetNode = !isPrivileged && basisVal === 'NET' && val.ctvDisplayApproved !== true;

    for (const [k, v] of Object.entries(val)) {
      if (strippedKeys.has(k)) continue;
      if (isCtvOrClient && /^(?:net|cost|internal)/i.test(k)) continue;

      if (k === 'priceBasis' || k === 'price_basis') {
        if (isCtvOrClient) {
          if (basisVal === 'NET' && val.ctvDisplayApproved === true) {
            out[k] = 'CTV';
          } else if (basisVal !== 'NET') {
            out[k] = v;
          }
          continue;
        }
        if (isSales && basisVal === 'NET') continue;
      }

      if (redactNetNode && (k === 'amount' || k === 'amountVnd' || k === 'unitPriceVnd' || k === 'totalVnd')) {
        out[k] = null;
        continue;
      }
      if (redactNetNode && k === 'displayPrice') {
        out[k] = 'Liên hệ Sales';
        continue;
      }

      out[k] = visit(v);
    }
    return out;
  };

  const sanitized = visit(quote);
  if (sanitized && typeof sanitized === 'object') {
    sanitized.role = normRole.toLowerCase();
  }
  return sanitized;
}

function buildBlockedResponse(base, {
  status = MODEL04_QUOTE_STATUS.CONTACT_SALES,
  blockCode,
  blockReason,
  role = 'ctv',
  extra = {}
}) {
  const res = {
    schemaVersion: MODEL04_SCHEMA_VERSION,
    rulebookVersion: MODEL04_RULEBOOK_VERSION,
    revisionId: base.revisionId ?? null,
    hotelId: base.hotelId ?? null,
    programId: base.programId ?? null,
    status,
    statusLabel: MODEL04_QUOTE_STATUS_LABELS[status] || status,
    blocked: true,
    blockQuoteActions: true,
    canAutoConfirmBooking: false,
    blockCode,
    blockReason,
    checkIn: base.checkIn ?? null,
    checkOut: base.checkOut ?? null,
    totalNights: base.totalNights ?? 0,
    bookingDate: base.bookingDate ?? null,
    market: base.market ?? 'DOM',
    segment: base.segment ?? 'FIT',
    roomTotalVnd: base.roomTotalVnd ?? 0,
    childSurchargeTotalVnd: base.childSurchargeTotalVnd ?? 0,
    otherSurchargeTotalVnd: base.otherSurchargeTotalVnd ?? 0,
    surchargeTotalVnd: base.surchargeTotalVnd ?? 0,
    roomAndSurchargeTotalVnd: base.roomAndSurchargeTotalVnd ?? 0,
    partialTotalVnd: base.partialTotalVnd ?? (base.roomAndSurchargeTotalVnd ?? null),
    markupTotalVnd: 0,
    ctvGrandTotalVnd: null,
    clientGrandTotalVnd: null,
    grandTotalVnd: null,
    galaNotes: base.galaNotes ?? [],
    requiresGalaConfirmation: Boolean((base.galaNotes ?? []).length > 0),
    benefits: base.benefits ?? [],
    nightsBreakdown: base.nightsBreakdown ?? [],
    roomsBreakdown: base.roomsBreakdown ?? [],
    lineItems: base.lineItems ?? [],
    skippedDuplicateCharges: base.skippedDuplicateCharges ?? [],
    warnings: base.warnings ?? [],
    ...extra
  };
  return sanitizeModel04QuoteForRole(res, role);
}

function normalizeRoomRequests(request, fallbackRoomId = null, fallbackRoomName = null) {
  if (Array.isArray(request.rooms) && request.rooms.length > 0) {
    return request.rooms.map((rm, idx) => ({
      roomIndex: idx,
      roomId: rm.roomId ?? rm.room_id ?? rm.roomName ?? fallbackRoomId ?? '',
      roomName: rm.roomName ?? rm.room_name ?? rm.roomId ?? rm.room_id ?? fallbackRoomName ?? '',
      bedType: foldUpper(rm.bedType ?? rm.bed_type ?? '') || null,
      adults: Number.isFinite(Number(rm.adults)) ? Number(rm.adults) : 2,
      children: rm.children != null ? Number(rm.children) : (Array.isArray(rm.childrenAges) ? rm.childrenAges.length : 0),
      childrenAges: Array.isArray(rm.childrenAges) ? rm.childrenAges : (Array.isArray(rm.childAges) ? rm.childAges : null),
      extraBedRequested: typeof rm.extraBedRequested === 'number'
        ? rm.extraBedRequested
        : (rm.extraBedRequested === true || rm.extraBeds > 0 ? Number(rm.extraBeds || 1) : 0),
      extraBedAllowed: rm.extraBedAllowed !== undefined ? rm.extraBedAllowed : (rm.extra_bed_allowed !== undefined ? rm.extra_bed_allowed : undefined),
      maxExtraBeds: rm.maxExtraBeds ?? rm.max_extra_beds ?? undefined,
      includedAdults: rm.includedAdults ?? rm.included_adults ?? undefined,
      maxFreeChildrenPerRoom: rm.maxFreeChildrenPerRoom ?? rm.max_free_children_per_room ?? undefined,
      maxSharingChildrenPerRoom: rm.maxSharingChildrenPerRoom ?? rm.max_sharing_children_per_room ?? undefined,
      occupancyVerified: rm.occupancyVerified ?? rm.occupancy_verified ?? undefined,
      autoExtraBedForExtraAdult: rm.autoExtraBedForExtraAdult !== false,
      packages: Number(rm.packages || 1)
    }));
  }

  const count = Number.isInteger(request.rooms) && request.rooms > 0
    ? request.rooms
    : (Number.isInteger(request.roomCount) && request.roomCount > 0 ? request.roomCount : 1);

  const singleRoomId = request.roomId ?? request.room_id ?? request.roomName ?? fallbackRoomId ?? '';
  const singleRoomName = request.roomName ?? request.room_name ?? singleRoomId ?? fallbackRoomName ?? '';
  const list = [];
  for (let i = 0; i < count; i += 1) {
    list.push({
      roomIndex: i,
      roomId: singleRoomId,
      roomName: singleRoomName,
      bedType: foldUpper(request.bedType ?? request.bed_type ?? '') || null,
      adults: Number.isFinite(Number(request.adults)) ? Number(request.adults) : 2,
      children: request.children != null ? Number(request.children) : (Array.isArray(request.childrenAges) ? request.childrenAges.length : 0),
      childrenAges: Array.isArray(request.childrenAges) ? request.childrenAges : (Array.isArray(request.childAges) ? request.childAges : null),
      extraBedRequested: typeof request.extraBedRequested === 'number'
        ? request.extraBedRequested
        : (request.extraBedRequested === true ? 1 : 0),
      extraBedAllowed: request.extraBedAllowed !== undefined ? request.extraBedAllowed : undefined,
      maxExtraBeds: request.maxExtraBeds ?? undefined,
      includedAdults: request.includedAdults ?? undefined,
      maxFreeChildrenPerRoom: request.maxFreeChildrenPerRoom ?? undefined,
      maxSharingChildrenPerRoom: request.maxSharingChildrenPerRoom ?? undefined,
      occupancyVerified: request.occupancyVerified ?? undefined,
      autoExtraBedForExtraAdult: request.autoExtraBedForExtraAdult !== false,
      packages: Number(request.packages || 1)
    });
  }
  return list;
}

function getIncludedItemsSet(rec) {
  const raw = rec?.included_items ?? rec?.includedItems ?? [];
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[,;]+/);
  return new Set(list.map(canonicalChargeFamily).filter(Boolean));
}

function getIncludedChargeKeysSet(rec) {
  const raw = rec?.included_charge_keys ?? rec?.includedChargeKeys ?? [];
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[,;]+/);
  const set = new Set(list.map(canonicalChargeFamily).filter(Boolean));

  // Auto-detect implicit inclusions from rate structure (T03, T09, T19):
  // 1. Dedicated weekend rate column (weekdays = FRI,SAT only) already includes weekend pricing
  const wdSet = parseWeekdaysFilter(rec?.weekdays);
  if (wdSet && wdSet.size <= 2 && (wdSet.has('FRI') || wdSet.has('SAT'))) {
    set.add('WEEKEND');
  }
  if (rec?.includes_weekend === true || rec?.includesWeekend === true || foldUpper(rec?.rate_tier ?? rec?.rateTier) === 'WEEKEND') {
    set.add('WEEKEND');
  }
  // 2. Dedicated holiday all-in rate column already includes holiday surcharge
  if (rec?.includes_holiday === true || rec?.includesHoliday === true || foldUpper(rec?.rate_tier ?? rec?.rateTier) === 'HOLIDAY') {
    set.add('HOLIDAY');
  }
  // 3. Dedicated INBOUND base rate already includes inbound market differential unless explicitly marked false
  if (normalizeMarket(rec?.market, 'DOM') === 'INBOUND' && rec?.includes_inbound !== false) {
    set.add('INBOUND');
  }
  return set;
}

function computeMarkupTotal(markupInput, { roomsCount, totalNights, totalGuests, roomTotalVnd, otherSurchargeTotalVnd }) {
  if (!markupInput) return 0;
  if (typeof markupInput === 'number') {
    return Number.isFinite(markupInput) && markupInput > 0 ? Math.round(markupInput) : 0;
  }
  if (typeof markupInput !== 'object') return 0;
  const amt = Number(markupInput.amount ?? markupInput.value ?? 0);
  if (!Number.isFinite(amt) || amt <= 0) return 0;
  const unit = foldUpper(markupInput.unit ?? 'TOTAL');
  // Per Founder 25/12 (Rule 13.26): markup NEVER applies onto childSurchargeTotalVnd!
  if (unit === 'ROOM_NIGHT') return Math.round(amt * roomsCount * Math.max(1, totalNights));
  if (unit === 'ROOM') return Math.round(amt * roomsCount);
  if (unit === 'PAX' || unit === 'PERSON') return Math.round(amt * Math.max(1, totalGuests));
  if (unit === 'PERCENT_ROOM') return Math.round((roomTotalVnd + otherSurchargeTotalVnd) * amt);
  return Math.round(amt);
}

/**
 * Evaluates standalone non-stay services (Landtour multi-guest groups, Airport Car, Tickets, Tours)
 * using the exact same Model 04 schema, units, and Fail-Closed validation rules.
 */
export function evaluateServiceOrTourModel04(request = {}, catalogOrRules = {}) {
  const container = Array.isArray(catalogOrRules) ? { records: catalogOrRules } : (catalogOrRules || {});
  const records = Array.isArray(container.records) ? container.records : (Array.isArray(container.rules) ? container.rules : []);
  const role = request.role || 'ctv';
  const programId = request.programId ?? request.program_id ?? records[0]?.program_id ?? records[0]?.programId ?? null;
  const hotelId = request.hotelId ?? request.hotel_id ?? container.hotel_id ?? container.hotelId ?? records[0]?.hotel_id ?? null;
  const revisionId = container.revision_id ?? container.revisionId ?? records[0]?.revision_id ?? null;
  const market = normalizeMarket(request.market, 'DOM');
  const segment = normalizeSegment(request.segment, 'FIT');
  const serviceDate = parseIsoDate(request.serviceDate ?? request.useDate ?? request.date) || null;

  const baseCtx = { revisionId, hotelId, programId, market, segment, checkIn: serviceDate, checkOut: null, totalNights: 0 };

  const validation = validateModel04Records(
    { ...container, records: records.filter((r) => !programId || (r.program_id ?? r.programId) === programId) },
    { hotel_id: hotelId, revision_id: revisionId, strictContractKeys: request.strictContractKeys !== false }
  );
  if (validation.blocked) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
      blockCode: validation.blockCode,
      blockReason: validation.blockReason,
      role,
      extra: { validationErrors: validation.errors }
    });
  }

  const lineItems = [];
  let totalVnd = 0;

  // Mode 1: Multi-participant Landtour / Ticket (e.g. T15 Bà Nà 2 NL VN + 1 TE VN + 1 em bé <1m)
  if (Array.isArray(request.participants) && request.participants.length > 0) {
    if (request.requireServiceDate && !serviceDate) {
      return buildBlockedResponse(baseCtx, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.INVALID_DATE_RANGE,
        blockReason: 'Bắt buộc chọn ngày sử dụng vé/tour trước khi tính giá',
        role
      });
    }

    const addons = records.filter((r) => foldUpper(r.block_type ?? r.blockType) === MODEL04_BLOCK_TYPES.ADDON && (!programId || (r.program_id ?? r.programId) === programId));
    let totalInboundGuests = 0;

    for (const part of request.participants) {
      const count = Number(part.count || 0);
      if (count <= 0) continue;
      const pMarket = normalizeMarket(part.market ?? market, 'DOM');
      if (pMarket === 'INBOUND') totalInboundGuests += count;

      const groupKey = canonicalKey(part.groupKey ?? part.group ?? part.guestGroup ?? '');
      const matched = addons.find((r) => {
        const mode = foldUpper(r.charge_mode ?? r.chargeMode);
        if (mode === MODEL04_CHARGE_MODES.OPTIONAL || mode === MODEL04_CHARGE_MODES.NOTE_ONLY) return false;
        const rk = canonicalKey(r.guest_group ?? r.guestGroup ?? r.group_key ?? r.groupKey ?? '');
        if (!rk || rk !== groupKey) return false;
        if (!marketMatches(r.market, pMarket)) return false;
        return true;
      });

      if (!matched) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE,
          blockReason: `Thiếu bảng giá cho nhóm khách "${part.groupKey ?? part.group}" (${pMarket})`,
          role
        });
      }

      const unitCheck = normalizeChargeUnit(matched.charge_unit ?? matched.chargeUnit);
      if (!unitCheck.ok) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT,
          blockReason: unitCheck.reason,
          role
        });
      }

      if (isUnapprovedNetRecord(matched)) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
          blockReason: 'Giá dịch vụ chỉ có NET nội bộ chưa duyệt giá CTV',
          role
        });
      }

      const pInfo = classifyRecordPrice(matched);
      if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          blockReason: `Nhóm khách "${part.groupKey ?? part.group}" chưa có giá xác định (Liên hệ Sales)`,
          role
        });
      }

      const lineTotal = unitCheck.unit === MODEL04_CHARGE_UNITS.TOUR_GROUP
        ? pInfo.amount * Number(part.tours || 1)
        : pInfo.amount * count * Number(part.uses || part.tours || 1);

      totalVnd += lineTotal;
      lineItems.push({
        ruleId: matched.rule_id ?? matched.ruleId,
        label: matched.display_name ?? matched.displayName ?? part.groupKey ?? part.group,
        guestGroup: part.groupKey ?? part.group,
        market: pMarket,
        chargeUnit: unitCheck.unit,
        chargeMode: foldUpper(matched.charge_mode ?? matched.chargeMode),
        quantity: count,
        unitPriceVnd: pInfo.amount,
        totalVnd: lineTotal,
        priceBasis: matched.price_basis ?? matched.priceBasis ?? 'CTV'
      });
    }

    // Foreign guest surcharge applies ONLY to actual INBOUND participants, NEVER to VN guests!
    if (totalInboundGuests > 0) {
      const inboundSurcharges = addons.filter((r) => {
        const mode = foldUpper(r.charge_mode ?? r.chargeMode);
        const key = canonicalKey(r.charge_key ?? r.chargeKey ?? '');
        return mode === MODEL04_CHARGE_MODES.AUTO_ADD && (key === 'INBOUND' || key === 'FOREIGN_SURCHARGE') && normalizeMarket(r.market, 'ALL') === 'INBOUND';
      });
      const appliedKeys = new Set();
      for (const sc of inboundSurcharges) {
        const key = canonicalKey(sc.charge_key ?? sc.chargeKey ?? sc.rule_id);
        if (appliedKeys.has(key)) continue;
        appliedKeys.add(key);
        const pInfo = classifyRecordPrice(sc);
        if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
          return buildBlockedResponse(baseCtx, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
            blockReason: 'Phụ thu khách quốc tế chưa xác định giá',
            role
          });
        }
        const lineTotal = pInfo.amount * totalInboundGuests;
        totalVnd += lineTotal;
        lineItems.push({
          ruleId: sc.rule_id ?? sc.ruleId,
          chargeKey: key,
          label: sc.display_name ?? sc.displayName ?? 'Phụ thu khách quốc tế',
          market: 'INBOUND',
          chargeUnit: normalizeChargeUnit(sc.charge_unit ?? sc.chargeUnit).unit,
          chargeMode: MODEL04_CHARGE_MODES.AUTO_ADD,
          quantity: totalInboundGuests,
          unitPriceVnd: pInfo.amount,
          totalVnd: lineTotal,
          priceBasis: sc.price_basis ?? sc.priceBasis ?? 'CTV'
        });
      }
    }
  }

  // Mode 2: Explicit selectedAddons (VEHICLE_TRIP, TOUR_GROUP, PERSON_TOUR, TICKET_USE, etc.)
  if (Array.isArray(request.selectedAddons) && request.selectedAddons.length > 0) {
    for (const sel of request.selectedAddons) {
      const matched = records.find((r) => {
        if (foldUpper(r.block_type ?? r.blockType) !== MODEL04_BLOCK_TYPES.ADDON) return false;
        if (sel.ruleId && (r.rule_id ?? r.ruleId) === sel.ruleId) return true;
        if (sel.chargeKey && canonicalKey(r.charge_key ?? r.chargeKey) === canonicalKey(sel.chargeKey)) return true;
        return false;
      });
      if (!matched) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE,
          blockReason: `Không tìm thấy dịch vụ "${sel.ruleId ?? sel.chargeKey}"`,
          role
        });
      }
      const unitCheck = normalizeChargeUnit(matched.charge_unit ?? matched.chargeUnit);
      if (!unitCheck.ok) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT,
          blockReason: unitCheck.reason,
          role
        });
      }
      const pInfo = classifyRecordPrice(matched);
      if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          blockReason: `Dịch vụ "${matched.display_name ?? matched.rule_id}" chưa có giá xác định`,
          role
        });
      }
      let mult = 1;
      if (unitCheck.unit === MODEL04_CHARGE_UNITS.VEHICLE_TRIP) {
        mult = Number(sel.vehicles ?? sel.quantity ?? 1) * Number(sel.trips ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.TOUR_GROUP) {
        mult = Number(sel.tours ?? sel.quantity ?? 1); // Fixed per tour/group, NOT multiplied by guests!
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PERSON_TOUR) {
        mult = Number(sel.guests ?? sel.persons ?? sel.quantity ?? 1) * Number(sel.tours ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.TICKET_USE) {
        mult = Number(sel.tickets ?? sel.quantity ?? 1) * Number(sel.uses ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PERSON_EVENT) {
        mult = Number(sel.persons ?? sel.guests ?? sel.quantity ?? 1) * Number(sel.events ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.ROOM_EVENT) {
        mult = Number(sel.rooms ?? sel.quantity ?? 1) * Number(sel.events ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PACKAGE_STAY) {
        mult = Number(sel.packages ?? sel.quantity ?? 1);
      } else {
        mult = Number(sel.quantity ?? 1);
      }

      const lineTotal = pInfo.amount * mult;
      totalVnd += lineTotal;
      lineItems.push({
        ruleId: matched.rule_id ?? matched.ruleId,
        chargeKey: matched.charge_key ?? matched.chargeKey ?? null,
        label: matched.display_name ?? matched.displayName ?? matched.rule_id,
        chargeUnit: unitCheck.unit,
        chargeMode: foldUpper(matched.charge_mode ?? matched.chargeMode),
        quantity: mult,
        unitPriceVnd: pInfo.amount,
        totalVnd: lineTotal,
        priceBasis: matched.price_basis ?? matched.priceBasis ?? 'CTV'
      });
    }
  }

  const markupTotalVnd = computeMarkupTotal(request.markup ?? request.markupVnd, {
    roomsCount: 1,
    totalNights: 1,
    totalGuests: (request.participants || []).reduce((s, p) => s + Number(p.count || 0), 0) || 1,
    roomTotalVnd: totalVnd,
    otherSurchargeTotalVnd: 0
  });

  const out = {
    schemaVersion: MODEL04_SCHEMA_VERSION,
    rulebookVersion: MODEL04_RULEBOOK_VERSION,
    revisionId,
    hotelId,
    programId,
    status: MODEL04_QUOTE_STATUS.PRICED,
    statusLabel: MODEL04_QUOTE_STATUS_LABELS.PRICED,
    blocked: false,
    blockQuoteActions: false,
    canAutoConfirmBooking: true,
    blockCode: null,
    blockReason: '',
    serviceDate,
    market,
    segment,
    roomTotalVnd: 0,
    childSurchargeTotalVnd: 0,
    otherSurchargeTotalVnd: totalVnd,
    surchargeTotalVnd: totalVnd,
    roomAndSurchargeTotalVnd: totalVnd,
    markupTotalVnd,
    ctvGrandTotalVnd: totalVnd,
    clientGrandTotalVnd: totalVnd + markupTotalVnd,
    grandTotalVnd: totalVnd,
    galaNotes: [],
    requiresGalaConfirmation: false,
    benefits: [],
    nightsBreakdown: [],
    roomsBreakdown: [],
    lineItems,
    skippedDuplicateCharges: [],
    warnings: []
  };
  return sanitizeModel04QuoteForRole(out, role);
}

function classifySurchargeLimitTargetM04(rawTarget) {
  const f = foldUpper(rawTarget || '').replace(/\s+/g, ' ');
  if (!f) return 'other';
  if (/\b(?:GIUONG\s*PHU|EXTRA\s*BED|SOFA\s*BED|KE\s*GIUONG)\b/.test(f)) return 'extra_bed';
  if (/\b(?:TONG\s*(?:SO\s*)?(?:KHACH|NGUOI)(?!\s*LON)|SUC\s*CHUA\s*TOI\s*DA)\b/.test(f)) return 'total_guests';
  if (/\b(?:TONG\s*(?:SO\s*)?(?:NL|NGUOI\s*LON|ADULTS?))\b/.test(f)) return 'total_adults';
  if (/\b(?:TONG\s*(?:SO\s*)?(?:TE|TRE\s*EM|TRE|BE|CHILDREN))\b/.test(f)) return 'total_children';
  if (/\b(?:NL\s*THEM|NGUOI\s*LON\s*THEM|NGUOI\s*THU\s*3|EXTRA\s*ADULTS?|THEM\s*(?:NL|NGUOI\s*LON))\b/.test(f)) return 'extra_adults';
  if (/\b(?:TE\s*THEM|TRE(?:\s*EM)?\s*(?:THEM|NGU\s*CHUNG|PHU\s*THU)|EXTRA\s*CHILD(?:REN)?|THEM\s*(?:TE|TRE))\b/.test(f)) return 'extra_children';
  if (/\b(?:KHACH\s*THEM|NGUOI\s*THEM|SO\s*NGUOI\s*THEM|KHACH\s*PHU\s*THU|EXTRA\s*(?:GUESTS?|PAX|PERSONS?)|THEM\s*(?:KHACH|NGUOI))\b/.test(f)) return 'extra_guests';
  if (/\b(?:TRE\s*EM|TE\b|TRE\b|CHILD(?:REN)?)\b/.test(f)) return 'extra_children';
  if (/\b(?:NGUOI\s*LON|NL\b|ADULT)\b/.test(f)) return 'total_adults';
  return 'other';
}

function parseExclusivePlanFromConditionM04(conditionText) {
  const f = foldUpper(conditionText || '').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/\s+/g, ' ');
  if (!f) return null;
  const mPlan = /\b(PA\s*\d+|PHUONG\s*AN\s*\d+|OPTION\s*\d+|OPT\s*\d+|TH\s*\d+|TRUONG\s*HOP\s*\d+)\b/.exec(f);
  const planCode = mPlan ? mPlan[1].replace(/\s+/g, '') : null;
  const readCap = (rx) => {
    const m = rx.exec(f);
    return m ? Number(m[1]) : null;
  };
  const maxTotalAdults = readCap(/\bTONG\s*(?:NL|NGUOI\s*LON|ADULTS?)\s*[:=<=]?\s*(\d{1,2})\b/);
  const maxTotalChildren = readCap(/\bTONG\s*(?:TE|TRE(?:\s*EM)?|CHILDREN)\s*[:=<=]?\s*(\d{1,2})\b/);
  const maxTotalGuests = readCap(/\bTONG\s*(?:KHACH|NGUOI|PAX)(?!\s*LON)\s*[:=<=]?\s*(\d{1,2})\b/);
  const maxExtraAdults = readCap(/\b(?:NL\s*THEM|NGUOI\s*LON\s*THEM|THEM\s*NL)\s*[:=<=]?\s*(\d{1,2})\b/);
  const maxExtraChildren = readCap(/\b(?:TE\s*THEM|TRE(?:\s*EM)?\s*THEM|THEM\s*TE)\s*[:=<=]?\s*(\d{1,2})\b/);
  const maxExtraGuests = readCap(/\b(?:KHACH\s*THEM|NGUOI\s*THEM)\s*[:=<=]?\s*(\d{1,2})\b/);
  const maxExtraBeds = readCap(/\b(?:GIUONG\s*PHU|EXTRA\s*BED)\s*[:=<=]?\s*(\d{1,2})\b/);
  const hasCaps = [maxTotalAdults, maxTotalChildren, maxTotalGuests, maxExtraAdults, maxExtraChildren, maxExtraGuests, maxExtraBeds].some((v) => v !== null);
  if (!planCode && !hasCaps) return null;
  return { planCode, maxTotalAdults, maxTotalChildren, maxTotalGuests, maxExtraAdults, maxExtraChildren, maxExtraGuests, maxExtraBeds };
}

function surchargeLimitScopeMatches(lim, roomId, roomName, programId = '', market = 'DOM') {
  if (!lim || typeof lim !== 'object') return false;
  const limProg = lim.program_id ?? lim.programId ?? '';
  if (limProg && programId && canonicalKey(limProg) !== canonicalKey(programId)) return false;
  if (lim.market && !marketMatches(lim.market, market)) return false;
  const scopeRaw = String(lim.scope ?? lim.room_scope ?? lim.roomScope ?? '').trim();
  if (lim.isAllRooms === true || !scopeRaw) return true;
  const scopeFold = foldUpper(scopeRaw);
  if (/^(?:TAT\s*CA(?:\s*CAC)?\s*HANG(?:\s*PHONG)?|ALL(?:\s*ROOMS?)?|TOAN\s*BO(?:\s*HANG)?)$/.test(scopeFold)) return true;
  const rIdKey = canonicalKey(roomId);
  const rNameKey = canonicalKey(roomName);
  const sKey = canonicalKey(scopeRaw);
  if (rIdKey && (sKey === rIdKey || sKey.includes(rIdKey) || rIdKey.includes(sKey))) return true;
  if (rNameKey && (sKey === rNameKey || sKey.includes(rNameKey) || rNameKey.includes(sKey))) return true;
  return false;
}

/**
 * Evaluates 5-column Model 04 Surcharge Limits (Phạm vi | Đối tượng/loại | Số lượng tối đa | Đơn vị | Điều kiện).
 * - Empty maxQty (null/undefined/'') NEVER defaults to 1, 0, or Infinity -> Fail-Closed CONTACT_SALES / OCCUPANCY_UNVERIFIED when guest exceeds included.
 * - Exclusive plan rows sharing PA1, PA2... are evaluated independently (OR across plans, AND within each plan; NEVER summed across plans).
 * - Clearly distinguishes total guests vs extra guests, and extra bed limits vs extra person limits.
 */
export function evaluateSurchargeLimitsModel04({
  limits = [],
  roomId = '',
  roomName = '',
  programId = '',
  market = 'DOM',
  includedAdults = 2,
  includedChildren = 0,
  totalAdults = 2,
  totalChildren = 0,
  extraAdults = 0,
  extraChildren = 0,
  extraBedsRequested = 0,
  requireVerifiedWhenExceeding = false
} = {}) {
  const list = Array.isArray(limits) ? limits.filter((l) => surchargeLimitScopeMatches(l, roomId, roomName, programId, market)) : [];
  const totalGuests = totalAdults + totalChildren;
  const extraGuests = Math.max(0, extraAdults) + Math.max(0, extraChildren);
  const exceedsIncluded = extraAdults > 0 || extraChildren > 0 || extraBedsRequested > 0;

  if (!list.length) {
    if (exceedsIncluded && requireVerifiedWhenExceeding) {
      return {
        ok: false,
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
        blockReason: `Hạng "${roomName || roomId}" chưa có giới hạn phụ thu nguồn cho khách phát sinh — Liên hệ Sales xác nhận`
      };
    }
    return { ok: true, matchedPlan: null };
  }

  const normalized = list.map((lim) => {
    const rawMax = lim.maxQty ?? lim.max_qty ?? lim.max_count ?? lim.maxCount;
    let maxQty = null;
    if (rawMax !== null && rawMax !== undefined && String(rawMax).trim() !== '') {
      const n = Number(rawMax);
      if (Number.isInteger(n) && n >= 0) maxQty = n;
    }
    const targetKind = lim.targetKind || lim.target_kind || classifySurchargeLimitTargetM04(lim.target ?? lim.object ?? lim.type ?? '');
    const condText = String(lim.condition ?? lim.dieu_kien ?? lim.notes ?? '').trim();
    const parsedPlan = lim.planCaps || parseExclusivePlanFromConditionM04(condText);
    const planCode = lim.planCode ?? lim.plan_code ?? parsedPlan?.planCode ?? null;
    return { ...lim, maxQty, targetKind, condText, planCode, parsedPlan };
  });

  const planRows = normalized.filter((r) => r.planCode);
  const standaloneRows = normalized.filter((r) => !r.planCode);

  // 1. Evaluate exclusive plans (OR across PA1, PA2, ...; AND within each PA)
  if (planRows.length) {
    const byPlan = new Map();
    for (const r of planRows) {
      const key = String(r.planCode).toUpperCase();
      if (!byPlan.has(key)) byPlan.set(key, []);
      byPlan.get(key).push(r);
    }

    let matchedPlanCode = null;
    let hasUnverifiedPlan = false;

    for (const [pCode, rows] of byPlan.entries()) {
      const caps = {
        total_adults: null,
        total_children: null,
        total_guests: null,
        extra_adults: null,
        extra_children: null,
        extra_guests: null,
        extra_bed: null
      };
      let planMissingQty = false;

      for (const r of rows) {
        if (r.parsedPlan) {
          if (r.parsedPlan.maxTotalAdults !== null) caps.total_adults = caps.total_adults === null ? r.parsedPlan.maxTotalAdults : Math.min(caps.total_adults, r.parsedPlan.maxTotalAdults);
          if (r.parsedPlan.maxTotalChildren !== null) caps.total_children = caps.total_children === null ? r.parsedPlan.maxTotalChildren : Math.min(caps.total_children, r.parsedPlan.maxTotalChildren);
          if (r.parsedPlan.maxTotalGuests !== null) caps.total_guests = caps.total_guests === null ? r.parsedPlan.maxTotalGuests : Math.min(caps.total_guests, r.parsedPlan.maxTotalGuests);
          if (r.parsedPlan.maxExtraAdults !== null) caps.extra_adults = caps.extra_adults === null ? r.parsedPlan.maxExtraAdults : Math.min(caps.extra_adults, r.parsedPlan.maxExtraAdults);
          if (r.parsedPlan.maxExtraChildren !== null) caps.extra_children = caps.extra_children === null ? r.parsedPlan.maxExtraChildren : Math.min(caps.extra_children, r.parsedPlan.maxExtraChildren);
          if (r.parsedPlan.maxExtraGuests !== null) caps.extra_guests = caps.extra_guests === null ? r.parsedPlan.maxExtraGuests : Math.min(caps.extra_guests, r.parsedPlan.maxExtraGuests);
          if (r.parsedPlan.maxExtraBeds !== null) caps.extra_bed = caps.extra_bed === null ? r.parsedPlan.maxExtraBeds : Math.min(caps.extra_bed, r.parsedPlan.maxExtraBeds);
        }
        if (r.targetKind in caps) {
          if (r.maxQty === null) {
            if (caps[r.targetKind] === null) planMissingQty = true;
          } else {
            caps[r.targetKind] = caps[r.targetKind] === null ? r.maxQty : Math.min(caps[r.targetKind], r.maxQty);
          }
        }
      }

      const failsHardCap = (
        (caps.total_adults !== null && totalAdults > caps.total_adults)
        || (caps.total_children !== null && totalChildren > caps.total_children)
        || (caps.total_guests !== null && totalGuests > caps.total_guests)
        || (caps.extra_adults !== null && extraAdults > caps.extra_adults)
        || (caps.extra_children !== null && extraChildren > caps.extra_children)
        || (caps.extra_guests !== null && extraGuests > caps.extra_guests)
        || (caps.extra_bed !== null && extraBedsRequested > caps.extra_bed)
      );
      if (failsHardCap) continue;
      if (planMissingQty && exceedsIncluded) {
        hasUnverifiedPlan = true;
        continue;
      }
      matchedPlanCode = pCode;
      break;
    }

    if (!matchedPlanCode) {
      if (hasUnverifiedPlan) {
        return {
          ok: false,
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
          blockReason: `Giới hạn phương án sức chứa cho hạng "${roomName || roomId}" còn ô trống chưa rõ nguồn — Liên hệ Sales xác nhận`
        };
      }
      return {
        ok: false,
        status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
        blockCode: extraBedsRequested > 0 ? MODEL04_BLOCK_CODES.EXTRA_BED_NOT_ALLOWED : MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
        blockReason: `Cơ cấu khách (${totalAdults} NL + ${totalChildren} TE${extraBedsRequested > 0 ? `, ${extraBedsRequested} giường phụ` : ''}) không khớp bất kỳ phương án giới hạn nào (${Array.from(byPlan.keys()).join(' / ')}) của hạng "${roomName || roomId}"`
      };
    }
  }

  // 2. Evaluate standalone (non-plan) limit rows
  const actualByKind = {
    total_guests: totalGuests,
    total_adults: totalAdults,
    total_children: totalChildren,
    extra_guests: extraGuests,
    extra_adults: extraAdults,
    extra_children: extraChildren,
    extra_bed: extraBedsRequested
  };
  const neededCheckByKind = {
    total_guests: exceedsIncluded,
    total_adults: extraAdults > 0,
    total_children: extraChildren > 0 || totalChildren > includedChildren,
    extra_guests: extraGuests > 0,
    extra_adults: extraAdults > 0,
    extra_children: extraChildren > 0,
    extra_bed: extraBedsRequested > 0
  };

  for (const r of standaloneRows) {
    if (!(r.targetKind in actualByKind)) continue;
    const actual = actualByKind[r.targetKind];
    if (r.maxQty === null) {
      if (neededCheckByKind[r.targetKind]) {
        return {
          ok: false,
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
          blockReason: `Giới hạn "${r.target || r.targetKind}" của hạng "${roomName || roomId}" đang để trống (chưa có nguồn) — Liên hệ Sales xác nhận`
        };
      }
      continue;
    }
    if (actual > r.maxQty) {
      if (r.targetKind === 'extra_bed') {
        return {
          ok: false,
          status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
          blockCode: MODEL04_BLOCK_CODES.EXTRA_BED_NOT_ALLOWED,
          blockReason: `Hạng "${roomName || roomId}" giới hạn tối đa ${r.maxQty} giường phụ (yêu cầu ${actual})`
        };
      }
      return {
        ok: false,
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: r.targetKind.includes('children') ? MODEL04_BLOCK_CODES.EXCEEDS_FREE_CHILD_LIMIT : MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
        blockReason: `Vượt giới hạn "${r.target || r.targetKind}" tối đa ${r.maxQty}${r.unit ? ' ' + r.unit : ''} của hạng "${roomName || roomId}" (hiện có ${actual})`
      };
    }
  }

  return { ok: true, matchedPlan: planRows.length ? true : null };
}

/**
 * Core deterministic night-by-night Model 04 stay pricing engine.
 * Evaluates [checkIn, checkOut) per room independently with strict Fail-Closed gates.
 */
export function evaluateStayModel04(request = {}, catalogOrRules = {}) {
  if (request.mode === 'SERVICE_ONLY' || request.mode === 'TOUR' || (Array.isArray(request.participants) && !request.checkIn && !request.fromDate)) {
    return evaluateServiceOrTourModel04(request, catalogOrRules);
  }

  const container = Array.isArray(catalogOrRules) ? { records: catalogOrRules } : (catalogOrRules || {});
  const allRecords = Array.isArray(container.records)
    ? container.records
    : (Array.isArray(container.rules) ? container.rules : []);
  const programs = Array.isArray(container.programs) ? container.programs : [];
  const roomDefs = Array.isArray(container.rooms) ? container.rooms : [];

  const role = request.role || 'ctv';
  const market = normalizeMarket(request.market, 'DOM');
  const segment = normalizeSegment(request.segment, 'FIT');
  const bookingDate = parseIsoDate(request.bookingDate ?? request.bookingDateIso) || getVietnamTodayIso();
  const bookingMs = isoToMs(bookingDate);
  const hotelId = request.hotelId ?? request.hotel_id ?? container.hotel_id ?? container.hotelId ?? allRecords[0]?.hotel_id ?? null;
  const revisionId = container.revision_id ?? container.revisionId ?? allRecords[0]?.revision_id ?? null;
  const expectedRevisionId = request.expectedRevisionId ?? request.expected_revision_id ?? null;

  // 1. Validate stay dates [checkIn, checkOut)
  const stayCheck = enumerateStayNights(request.checkIn ?? request.fromDate, request.checkOut ?? request.toDate);
  if (!stayCheck.ok) {
    return buildBlockedResponse({ revisionId, hotelId, market, segment, bookingDate }, {
      status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
      blockCode: stayCheck.code,
      blockReason: stayCheck.reason,
      role
    });
  }
  const { checkIn, checkOut, totalNights, nights } = stayCheck;

  // 2. Resolve target program
  let programId = request.programId ?? request.program_id ?? null;
  if (!programId) {
    // Auto-select first matching program by market/segment with ROOM_PRICE records
    const candidateProgIds = new Set(
      allRecords
        .filter((r) => foldUpper(r?.block_type ?? r?.blockType) === MODEL04_BLOCK_TYPES.ROOM_PRICE)
        .filter((r) => marketMatches(r.market, market) && segmentMatches(r.segment, segment))
        .map((r) => r.program_id ?? r.programId)
        .filter(Boolean)
    );
    if (candidateProgIds.size > 0) {
      programId = Array.from(candidateProgIds)[0];
    } else {
      const anyProg = allRecords.find((r) => r?.program_id || r?.programId);
      programId = anyProg ? (anyProg.program_id ?? anyProg.programId) : null;
    }
  }

  const progMeta = programs.find((p) => (p.program_id ?? p.programId ?? p.id) === programId) || null;
  const progRecords = programId
    ? allRecords.filter((r) => {
      const rp = r?.program_id ?? r?.programId;
      return !rp || rp === programId;
    })
    : allRecords;

  const baseCtx = {
    revisionId,
    hotelId,
    programId,
    checkIn,
    checkOut,
    totalNights,
    bookingDate,
    market,
    segment,
    warnings: []
  };

  // Revision drift check (T24)
  let revisionChanged = false;
  if (expectedRevisionId && revisionId && expectedRevisionId !== revisionId) {
    revisionChanged = true;
    baseCtx.warnings.push({
      code: MODEL04_BLOCK_CODES.STALE_REVISION,
      message: `Phiên bản bảng giá đã thay đổi (${expectedRevisionId} -> ${revisionId}); cần xác nhận lại giá mới trước khi chốt.`
    });
    if (request.blockOnStaleRevision === true) {
      return buildBlockedResponse(baseCtx, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.STALE_REVISION,
        blockReason: `Phiên bản bảng giá đã thay đổi từ ${expectedRevisionId} sang ${revisionId} — cần xác nhận lại`,
        role,
        extra: { revisionChanged: true, previousRevisionId: expectedRevisionId }
      });
    }
  }

  // 3. Validate target program records (scope-isolated so another program's error does not break this program)
  const progNotes = (Array.isArray(container.notes) ? container.notes : []).filter((n) => {
    if (typeof n === 'string') return true;
    const np = n?.program_id ?? n?.programId;
    return !np || !programId || np === programId;
  });
  const selectedIdsSet = new Set(
    (Array.isArray(request.selectedAddons) ? request.selectedAddons : [])
      .map((s) => s?.ruleId ?? s?.rule_id)
      .filter(Boolean)
  );
  const validation = validateModel04Records(
    { hotel_id: hotelId, revision_id: revisionId, records: progRecords, notes: progNotes },
    { hotel_id: hotelId, revision_id: revisionId, strictContractKeys: request.strictContractKeys !== false }
  );
  // Errors on unselected OPTIONAL addons only warn unless that optional addon is actually selected
  const activeBlockingErrors = validation.errors.filter((err) => {
    if (err.blocking === false) return false;
    if (err.details?.chargeMode === MODEL04_CHARGE_MODES.OPTIONAL && err.rule_id && !selectedIdsSet.has(err.rule_id)) {
      return false;
    }
    return true;
  });
  if (activeBlockingErrors.length > 0) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
      blockCode: activeBlockingErrors[0].code,
      blockReason: activeBlockingErrors[0].message,
      role,
      extra: { validationErrors: activeBlockingErrors, revisionChanged }
    });
  }

  // 4. Booking period check (Rule 4.3 / T05)
  const progBookStart = parseIsoDate(progMeta?.book_start ?? progMeta?.bookStart ?? progRecords.find((r) => r.book_start || r.bookStart)?.book_start ?? progRecords.find((r) => r.bookStart)?.bookStart);
  const progBookEnd = parseIsoDate(progMeta?.book_end ?? progMeta?.bookEnd ?? progRecords.find((r) => r.book_end || r.bookEnd)?.book_end ?? progRecords.find((r) => r.bookEnd)?.bookEnd);
  if ((progBookStart && bookingMs < isoToMs(progBookStart)) || (progBookEnd && bookingMs > isoToMs(progBookEnd))) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
      blockCode: MODEL04_BLOCK_CODES.PROGRAM_EXPIRED_BOOKING,
      blockReason: `Ngày đặt (${bookingDate}) nằm ngoài thời gian đặt hiệu lực của chương trình (${progBookStart || '...'} - ${progBookEnd || '...'})`,
      role,
      extra: { revisionChanged }
    });
  }

  // 5. Market & Segment check (Rule 2.2 / T19)
  const progMarketRaw = progMeta?.market ?? progMeta?.markets;
  if (progMarketRaw && !marketMatches(progMarketRaw, market)) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
      blockCode: MODEL04_BLOCK_CODES.MARKET_MISMATCH,
      blockReason: `Chương trình ${programId} không áp dụng cho thị trường ${market}`,
      role,
      extra: { revisionChanged }
    });
  }
  const progSegRaw = progMeta?.segment ?? progMeta?.segments;
  if (progSegRaw && !segmentMatches(progSegRaw, segment)) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
      blockCode: MODEL04_BLOCK_CODES.SEGMENT_MISMATCH,
      blockReason: `Chương trình ${programId} không áp dụng cho phân khúc ${segment}`,
      role,
      extra: { revisionChanged }
    });
  }

  // Normalize rooms list
  const firstRoomPrice = progRecords.find((r) => foldUpper(r.block_type ?? r.blockType) === MODEL04_BLOCK_TYPES.ROOM_PRICE);
  const roomRequests = normalizeRoomRequests(
    request,
    firstRoomPrice?.room_id ?? firstRoomPrice?.roomId ?? firstRoomPrice?.room_scope ?? null,
    firstRoomPrice?.room_name ?? firstRoomPrice?.roomName ?? null
  );

  // Partition records by block_type
  const roomPriceRecords = progRecords.filter((r) => foldUpper(r.block_type ?? r.blockType) === MODEL04_BLOCK_TYPES.ROOM_PRICE);
  const addonRecords = progRecords.filter((r) => foldUpper(r.block_type ?? r.blockType) === MODEL04_BLOCK_TYPES.ADDON);
  const restrictionRecords = progRecords.filter((r) => foldUpper(r.block_type ?? r.blockType) === MODEL04_BLOCK_TYPES.RESTRICTION);
  const benefitRecords = progRecords.filter((r) => foldUpper(r.block_type ?? r.blockType) === MODEL04_BLOCK_TYPES.BENEFIT);

  // Verify at least one ROOM_PRICE matches market & segment
  const marketMatchedRoomPrices = roomPriceRecords.filter((r) => marketMatches(r.market, market));
  if (roomPriceRecords.length > 0 && marketMatchedRoomPrices.length === 0) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
      blockCode: MODEL04_BLOCK_CODES.MARKET_MISMATCH,
      blockReason: `Không có bảng giá cho thị trường ${market} trong chương trình ${programId}`,
      role,
      extra: { revisionChanged }
    });
  }
  const segMatchedRoomPrices = marketMatchedRoomPrices.filter((r) => segmentMatches(r.segment, segment));
  if (marketMatchedRoomPrices.length > 0 && segMatchedRoomPrices.length === 0) {
    return buildBlockedResponse(baseCtx, {
      status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
      blockCode: MODEL04_BLOCK_CODES.SEGMENT_MISMATCH,
      blockReason: `Không có bảng giá cho phân khúc ${segment} trong chương trình ${programId}`,
      role,
      extra: { revisionChanged }
    });
  }

  // 6. Priority 1 Gate: STOP_SALE, BLACKOUT, DIFF_TBA, ALLOTMENT (Rule 4.4 / T23 / K11 / K16)
  const blackoutNights = [];
  for (const rm of roomRequests) {
    for (const rst of restrictionRecords) {
      if (!marketMatches(rst.market, market) || !segmentMatches(rst.segment, segment)) continue;
      if (!roomMatchesScope(rst, rm.roomId, rm.roomName)) continue;

      const rstType = foldUpper(rst.restriction_type ?? rst.restrictionType ?? rst.type);
      if (rstType === 'STOP_SALE' || rstType === 'BLACKOUT') {
        const hitNights = nights.filter((n) => nightMatchesRecord(n, rst));
        if (hitNights.length > 0) {
          for (const hn of hitNights) {
            if (!blackoutNights.includes(hn.date)) blackoutNights.push(hn.date);
          }
          // Check if blackout overlaps an AUTO_ADD holiday/peak surcharge (VOCO #19)
          const overlapsSurcharge = rstType === 'BLACKOUT' && addonRecords.some((ad) => (
            foldUpper(ad.charge_mode ?? ad.chargeMode) === MODEL04_CHARGE_MODES.AUTO_ADD
            && roomMatchesScope(ad, rm.roomId, rm.roomName)
            && hitNights.some((hn) => nightMatchesRecord(hn, ad))
          ));

          return buildBlockedResponse(baseCtx, {
            status: overlapsSurcharge ? MODEL04_QUOTE_STATUS.CONTACT_SALES : MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
            blockCode: rstType === 'STOP_SALE'
              ? MODEL04_BLOCK_CODES.STOP_SALE
              : (overlapsSurcharge ? MODEL04_BLOCK_CODES.BLACKOUT_SURCHARGE_CONFLICT : MODEL04_BLOCK_CODES.BLACKOUT),
            blockReason: rstType === 'STOP_SALE'
              ? `Hạng phòng ${rm.roomName || rm.roomId} đang STOP SALE các đêm: ${blackoutNights.join(', ')}`
              : (overlapsSurcharge
                ? `Ngày blackout (${blackoutNights.join(', ')}) trùng phụ thu lễ — cấm cộng tạo giá giả, cần phòng Sản phẩm xác nhận`
                : `Chương trình không áp dụng (BLACKOUT) các đêm: ${blackoutNights.join(', ')}`),
            role,
            extra: { blackoutNights, revisionChanged }
          });
        }
      }

      if (rstType === 'DIFF_TBA' && (request.isDiffEvent === true || nights.some((n) => nightMatchesRecord(n, rst)))) {
        const hasRanges = getRecordDateRanges(rst).length > 0;
        if (request.isDiffEvent === true || hasRanges) {
          return buildBlockedResponse(baseCtx, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.DIFF_DATES_TBA,
            blockReason: 'Lịch pháo hoa DIFF chưa có xác nhận ngày/mức phụ thu từ khách sạn — Liên hệ Sales',
            role,
            extra: { revisionChanged }
          });
        }
      }
    }
  }

  // Allotment / Commit-Voucher quota check (Rule 5.4 / T23 / K16)
  const allotment = request.allotment ?? container.allotment ?? progMeta?.allotment ?? null;
  if (allotment) {
    const quota = allotment.availableRooms ?? allotment.quotaRemaining ?? allotment.remaining;
    if (allotment.exhausted === true || (quota !== null && quota !== undefined && Number(quota) < roomRequests.length)) {
      return buildBlockedResponse(baseCtx, {
        status: MODEL04_QUOTE_STATUS.PENDING_AVAILABILITY,
        blockCode: MODEL04_BLOCK_CODES.ALLOTMENT_EXHAUSTED,
        blockReason: 'Hết quỹ phòng Commit/Voucher hoặc không đủ số phòng theo yêu cầu — Chờ kiểm tra phòng',
        role,
        extra: { needsSalesAllotmentCheck: true, revisionChanged }
      });
    }
    if (allotment.verified === false && request.requireVerifiedAvailability === true) {
      return buildBlockedResponse(baseCtx, {
        status: MODEL04_QUOTE_STATUS.PENDING_AVAILABILITY,
        blockCode: MODEL04_BLOCK_CODES.PENDING_AVAILABILITY,
        blockReason: 'Chưa xác minh tồn quỹ phòng thực tế — Chờ kiểm tra phòng',
        role,
        extra: { needsSalesAllotmentCheck: true, revisionChanged }
      });
    }
  }

  // 7. Priority 2 Gate: MIN_NIGHTS / MAX_NIGHTS restrictions (T04 / T28 / K08 / K16)
  for (const rm of roomRequests) {
    for (const rst of restrictionRecords) {
      if (!marketMatches(rst.market, market) || !segmentMatches(rst.segment, segment)) continue;
      if (!roomMatchesScope(rst, rm.roomId, rm.roomName)) continue;

      const minNights = Number(rst.min_nights ?? rst.minNights ?? 0);
      const maxNights = Number(rst.max_nights ?? rst.maxNights ?? 0);
      if (minNights <= 0 && maxNights <= 0) continue;

      const hit = nights.some((n) => nightMatchesRecord(n, rst));
      if (!hit) continue;

      if (minNights > 0 && totalNights < minNights) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
          blockCode: MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET,
          blockReason: `Kỳ lưu trú chạm ngày ràng buộc tối thiểu ${minNights} đêm (đang chọn ${totalNights} đêm) — không áp dụng`,
          role,
          extra: { minNightsRequired: minNights, actualNights: totalNights, revisionChanged }
        });
      }
      if (maxNights > 0 && totalNights > maxNights) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
          blockCode: MODEL04_BLOCK_CODES.MAX_NIGHTS_EXCEEDED,
          blockReason: `Kỳ lưu trú vượt quá tối đa ${maxNights} đêm (đang chọn ${totalNights} đêm) — không áp dụng`,
          role,
          extra: { maxNightsAllowed: maxNights, actualNights: totalNights, revisionChanged }
        });
      }
    }
  }

  // 8. Priority 3 & 4: Evaluate each room independently
  let roomTotalVnd = 0;
  let childSurchargeTotalVnd = 0;
  let otherSurchargeTotalVnd = 0;
  const roomsBreakdown = [];
  const nightsBreakdownMap = new Map(nights.map((n) => [n.date, {
    date: n.date,
    weekdayCode: n.weekdayCode,
    isoDow: n.isoDow,
    roomBaseVnd: 0,
    surchargeVnd: 0,
    childSurchargeVnd: 0,
    totalVnd: 0,
    items: []
  }]));
  const lineItems = [];
  const skippedDuplicateCharges = [];

  const findRoomDef = (rm) => roomDefs.find((d) => {
    const dk = canonicalKey(d.room_id ?? d.roomId ?? d.id ?? d.room_name ?? d.roomName);
    return dk && (dk === canonicalKey(rm.roomId) || dk === canonicalKey(rm.roomName));
  }) || null;

  for (const rm of roomRequests) {
    const roomDef = findRoomDef(rm);
    const matchingRoomPrices = segMatchedRoomPrices.filter((r) => roomMatchesScope(r, rm.roomId, rm.roomName));

    if (!matchingRoomPrices.length) {
      return buildBlockedResponse(baseCtx, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE,
        blockReason: `Không tìm thấy bảng giá phòng cho hạng "${rm.roomName || rm.roomId}"`,
        role,
        extra: { missingDates: nights.map((n) => n.date), revisionChanged }
      });
    }

    // Check if this room uses PACKAGE_STAY pricing (e.g. VOCO Hello VOCO 4.690.000)
    const packageRates = matchingRoomPrices.filter((r) => normalizeChargeUnit(r.charge_unit ?? r.chargeUnit).unit === MODEL04_CHARGE_UNITS.PACKAGE_STAY);
    let roomBaseTotalVnd = 0;
    const roomNightsDetail = [];
    const roomLineItems = [];
    const roomSkipped = [];

    if (packageRates.length > 0 && packageRates.length === matchingRoomPrices.length) {
      // Evaluate as PACKAGE_STAY
      const eligiblePackages = packageRates.filter((r) => {
        const ranges = getRecordDateRanges(r);
        if (!ranges.length) return true;
        // All nights of stay must fall within valid period
        return nights.every((n) => nightMatchesRecord(n, r));
      });
      if (!eligiblePackages.length) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE,
          blockReason: `Giá gói "${rm.roomName || rm.roomId}" không hiệu lực cho kỳ ${checkIn} đến ${checkOut}`,
          role,
          extra: { missingDates: nights.map((n) => n.date), revisionChanged }
        });
      }
      const pkg = eligiblePackages[0];
      if (isUnapprovedNetRecord(pkg)) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
          blockReason: 'Giá gói chỉ có NET nội bộ chưa duyệt giá CTV',
          role,
          extra: { revisionChanged }
        });
      }
      const pInfo = classifyRecordPrice(pkg);
      if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          blockReason: `Giá gói "${rm.roomName || rm.roomId}" đang ở trạng thái Liên hệ Sales`,
          role,
          extra: { revisionChanged }
        });
      }
      const pkgMinNights = Number(pkg.min_nights ?? pkg.minNights ?? 0);
      if (pkgMinNights > 0 && totalNights < pkgMinNights) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
          blockCode: MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET,
          blockReason: `Giá gói yêu cầu tối thiểu ${pkgMinNights} đêm`,
          role,
          extra: { minNightsRequired: pkgMinNights, actualNights: totalNights, revisionChanged }
        });
      }
      const pkgTotal = pInfo.amount * Number(rm.packages || 1);
      roomBaseTotalVnd = pkgTotal;
      const inclKeys = getIncludedChargeKeysSet(pkg);
      const inclItems = getIncludedItemsSet(pkg);
      for (let ni = 0; ni < nights.length; ni += 1) {
        const n = nights[ni];
        const perNightDisplay = ni === 0 ? pkgTotal : 0;
        roomNightsDetail.push({
          date: n.date,
          weekdayCode: n.weekdayCode,
          baseRateVnd: perNightDisplay,
          chargeUnit: MODEL04_CHARGE_UNITS.PACKAGE_STAY,
          ruleId: pkg.rule_id ?? pkg.ruleId ?? pkg.room_id,
          includedChargeKeys: inclKeys,
          includedItems: inclItems
        });
        const agg = nightsBreakdownMap.get(n.date);
        agg.roomBaseVnd += perNightDisplay;
        agg.totalVnd += perNightDisplay;
      }
      roomLineItems.push({
        type: 'ROOM_PACKAGE',
        roomIndex: rm.roomIndex,
        roomId: rm.roomId,
        roomName: rm.roomName,
        ruleId: pkg.rule_id ?? pkg.ruleId ?? pkg.room_id,
        label: `${rm.roomName || rm.roomId} (Gói kỳ nghỉ)`,
        chargeUnit: MODEL04_CHARGE_UNITS.PACKAGE_STAY,
        chargeMode: MODEL04_CHARGE_MODES.BASE,
        quantity: Number(rm.packages || 1),
        unitPriceVnd: pInfo.amount,
        totalVnd: pkgTotal,
        priceBasis: pkg.price_basis ?? pkg.priceBasis ?? 'CTV'
      });
    } else {
      // Evaluate night-by-night ROOM_NIGHT / VILLA_NIGHT
      const missingDates = [];
      for (const n of nights) {
        const candidates = matchingRoomPrices.filter((r) => nightMatchesRecord(n, r));
        if (!candidates.length) {
          missingDates.push(n.date);
          continue;
        }
        // Pick highest precedence; conflict if multiple at top precedence with different amounts
        const maxPrec = Math.max(...candidates.map((c) => Number(c.precedence ?? c.priority ?? 0)));
        const top = candidates.filter((c) => Number(c.precedence ?? c.priority ?? 0) === maxPrec);
        const distinctAmounts = new Set(top.map((c) => classifyRecordPrice(c).amount));
        if (top.length > 1 && distinctAmounts.size > 1) {
          return buildBlockedResponse(baseCtx, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.CONFLICTING_RULES,
            blockReason: `Xung đột nhiều mức giá phòng cho hạng ${rm.roomName || rm.roomId} đêm ${n.date}`,
            role,
            extra: { conflictDates: [n.date], revisionChanged }
          });
        }
        const chosen = top[0];
        if (isUnapprovedNetRecord(chosen)) {
          return buildBlockedResponse(baseCtx, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
            blockReason: `Đêm ${n.date} chỉ có giá NET nội bộ chưa duyệt giá CTV`,
            role,
            extra: { revisionChanged }
          });
        }
        const pInfo = classifyRecordPrice(chosen);
        if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
          return buildBlockedResponse(baseCtx, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
            blockReason: `Đêm ${n.date} chưa có giá xác định (${pInfo.rawText || 'Liên hệ Sales'}) — không biến thành 0đ`,
            role,
            extra: { missingDates: [n.date], revisionChanged }
          });
        }
        const unitCheck = normalizeChargeUnit(chosen.charge_unit ?? chosen.chargeUnit);
        if (!unitCheck.ok) {
          return buildBlockedResponse(baseCtx, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT,
            blockReason: unitCheck.reason,
            role,
            extra: { revisionChanged }
          });
        }

        roomBaseTotalVnd += pInfo.amount;
        roomNightsDetail.push({
          date: n.date,
          weekdayCode: n.weekdayCode,
          baseRateVnd: pInfo.amount,
          chargeUnit: unitCheck.unit,
          ruleId: chosen.rule_id ?? chosen.ruleId ?? chosen.room_id,
          includedChargeKeys: getIncludedChargeKeysSet(chosen),
          includedItems: getIncludedItemsSet(chosen)
        });
        const agg = nightsBreakdownMap.get(n.date);
        agg.roomBaseVnd += pInfo.amount;
        agg.totalVnd += pInfo.amount;
      }

      if (missingDates.length > 0) {
        return buildBlockedResponse(baseCtx, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE,
          blockReason: `Thiếu giá phòng cho các đêm: ${missingDates.join(', ')} — Liên hệ Sales, không lấy giá ngày khác thay thế`,
          role,
          extra: { missingDates, revisionChanged }
        });
      }

      roomLineItems.push({
        type: 'ROOM_BASE',
        roomIndex: rm.roomIndex,
        roomId: rm.roomId,
        roomName: rm.roomName,
        bedType: rm.bedType,
        chargeUnit: roomNightsDetail[0]?.chargeUnit || MODEL04_CHARGE_UNITS.ROOM_NIGHT,
        chargeMode: MODEL04_CHARGE_MODES.BASE,
        nights: totalNights,
        totalVnd: roomBaseTotalVnd,
        priceBasis: 'CTV'
      });
    }

    roomTotalVnd += roomBaseTotalVnd;

    // --- Per-room occupancy, children & extra bed evaluation ---
    const firstMatchedRate = matchingRoomPrices[0];
    const sourceOccupancyOnly = Boolean(
      roomDef?.source_occupancy_only
      ?? roomDef?.sourceOccupancyOnly
      ?? firstMatchedRate?.source_occupancy_only
      ?? firstMatchedRate?.sourceOccupancyOnly
    );
    const occupancyVerified = rm.occupancyVerified
      ?? roomDef?.occupancy_verified
      ?? roomDef?.occupancyVerified
      ?? firstMatchedRate?.occupancy_verified
      ?? (!sourceOccupancyOnly);

    const includedAdultsRaw = rm.includedAdults
      ?? roomDef?.included_adults
      ?? roomDef?.includedAdults
      ?? firstMatchedRate?.included_adults
      ?? firstMatchedRate?.includedAdults
      ?? null;

    if (request.requireVerifiedOccupancy === true && (!occupancyVerified || includedAdultsRaw === null)) {
      return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
        blockReason: `Hạng "${rm.roomName || rm.roomId}" chưa xác minh số khách đã bao gồm giá (chỉ có sức chứa nguồn) — Liên hệ Sales`,
        role,
        extra: { revisionChanged }
      });
    }

    // Validate child ages (T20 / #10)
    if (rm.children > 0) {
      if (!Array.isArray(rm.childrenAges) || rm.childrenAges.length < rm.children || rm.childrenAges.some((a) => a === null || a === undefined || a === '' || !Number.isFinite(Number(a)) || Number(a) < 0)) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_CHILD_AGE,
          blockReason: `Phòng #${rm.roomIndex + 1} (${rm.roomName || rm.roomId}) thiếu tuổi trẻ em — vui lòng nhập đúng tuổi, không tự mặc định miễn phí`,
          role,
          extra: { revisionChanged }
        });
      }
    }

    const childAges = Array.isArray(rm.childrenAges) ? rm.childrenAges.map(Number) : [];
    const adultThreshold = Number(progMeta?.adult_age_threshold ?? request.adultAgeThreshold ?? DEFAULT_ADULT_AGE_THRESHOLD);

    // Children aged >= adultThreshold count as adult / extra-bed trigger (T08 / #08)
    const adultAgedChildren = childAges.filter((a) => a >= adultThreshold);
    const minorChildren = childAges.filter((a) => a < adultThreshold);
    const effectiveAdults = rm.adults + adultAgedChildren.length;

    const includedAdults = includedAdultsRaw !== null ? Number(includedAdultsRaw) : 2;
    const extraAdults = Math.max(0, effectiveAdults - includedAdults);

    // Quy chuẩn 1 (28/12/2026): Evaluate 5-column Surcharge Limits (total vs extra, extra bed vs extra person, PA1/PA2 exclusive plans, blank = CONTACT_SALES)
    const combinedSurchargeLimits = [
      ...(Array.isArray(catalogOrRules?.surchargeLimits) ? catalogOrRules.surchargeLimits : []),
      ...(Array.isArray(catalogOrRules?.surcharge_limits) ? catalogOrRules.surcharge_limits : []),
      ...(Array.isArray(progMeta?.surchargeLimits) ? progMeta.surchargeLimits : []),
      ...(Array.isArray(progMeta?.surcharge_limits) ? progMeta.surcharge_limits : []),
      ...(Array.isArray(roomDef?.surchargeLimits) ? roomDef.surchargeLimits : []),
      ...(Array.isArray(roomDef?.surcharge_limits) ? roomDef.surcharge_limits : []),
      ...restrictionRecords.filter((r) => foldUpper(r.restriction_type ?? r.restrictionType ?? r.type) === 'SURCHARGE_LIMIT')
    ];
    const prelimNeededExtraBeds = rm.extraBedRequested > 0
      ? rm.extraBedRequested
      : (extraAdults > 0 && rm.autoExtraBedForExtraAdult ? extraAdults : 0);
    if (combinedSurchargeLimits.length > 0 || request.requireVerifiedSurchargeLimits === true) {
      const limitCheck = evaluateSurchargeLimitsModel04({
        limits: combinedSurchargeLimits,
        roomId: rm.roomId,
        roomName: rm.roomName,
        programId,
        market,
        includedAdults,
        includedChildren: (roomDef?.included_children_verified === true && Number.isInteger(Number(roomDef?.included_children_count)))
          ? Number(roomDef.included_children_count)
          : 0,
        totalAdults: effectiveAdults,
        totalChildren: minorChildren.length,
        extraAdults,
        extraChildren: minorChildren.length,
        extraBedsRequested: prelimNeededExtraBeds,
        requireVerifiedWhenExceeding: request.requireVerifiedSurchargeLimits === true
      });
      if (!limitCheck.ok) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
          status: limitCheck.status || MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: limitCheck.blockCode || MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
          blockReason: limitCheck.blockReason,
          role,
          extra: { revisionChanged }
        });
      }
    }

    // Per-room sharing children limit (Rule 5.2 / T20 / K12)
    const childAddonsAll = addonRecords.filter((r) => {
      const u = normalizeChargeUnit(r.charge_unit ?? r.chargeUnit).unit;
      return (u === MODEL04_CHARGE_UNITS.CHILD_NIGHT || (r.age_min != null || r.age_max != null || r.ageMin != null || r.ageMax != null))
        && u !== MODEL04_CHARGE_UNITS.BED_NIGHT
        && roomMatchesScope(r, rm.roomId, rm.roomName)
        && marketMatches(r.market, market)
        && segmentMatches(r.segment, segment);
    });

    const ruleMaxSharing = childAddonsAll
      .map((r) => r.max_sharing_children_per_room ?? r.maxSharingChildrenPerRoom ?? r.max_count_per_room ?? r.maxCountPerRoom)
      .find((v) => v != null);
    const maxSharingPerRoom = rm.maxSharingChildrenPerRoom ?? roomDef?.max_sharing_children_per_room ?? ruleMaxSharing ?? null;
    if (maxSharingPerRoom !== null && minorChildren.length > Number(maxSharingPerRoom)) {
      return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.EXCEEDS_FREE_CHILD_LIMIT,
        blockReason: `Phòng #${rm.roomIndex + 1} có ${minorChildren.length} trẻ dưới ${adultThreshold} tuổi vượt giới hạn ngủ chung tối đa ${maxSharingPerRoom} trẻ/phòng — Liên hệ Sales`,
        role,
        extra: { revisionChanged }
      });
    }

    const ruleFreeCap = childAddonsAll
      .filter((r) => foldUpper(r.charge_mode ?? r.chargeMode) === MODEL04_CHARGE_MODES.FREE)
      .map((r) => r.first_free_count ?? r.firstFreeCount ?? r.free_count ?? r.freeCount)
      .find((v) => v != null);
    const maxFreePerRoom = rm.maxFreeChildrenPerRoom ?? roomDef?.max_free_children_per_room ?? ruleFreeCap ?? null;

    let freeChildrenUsedInRoom = 0;
    let roomChildSurchargeVnd = 0;
    let roomOtherSurchargeVnd = 0;

    // Evaluate each minor child in THIS room (bucketed night-by-night so sum(lineItems) === ctvGrandTotalVnd across mixed seasons)
    for (let ci = 0; ci < minorChildren.length; ci += 1) {
      const age = minorChildren[ci];
      let childUsesPaidOverflow = false;
      let childCountedAsFree = false;
      const childBuckets = new Map();

      for (const n of nights) {
        const matchedChildRules = childAddonsAll.filter((r) => nightMatchesRecord(n, r) && ageMatchesRule(age, r));
        if (!matchedChildRules.length) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.MISSING_CHILD_POLICY,
            blockReason: `Thiếu chính sách phụ thu cho trẻ ${age} tuổi tại phòng #${rm.roomIndex + 1} đêm ${n.date} — Liên hệ Sales`,
            role,
            extra: { revisionChanged }
          });
        }

        let matchedRule = matchedChildRules[0];
        if (!childCountedAsFree && !childUsesPaidOverflow && foldUpper(matchedRule.charge_mode ?? matchedRule.chargeMode) === MODEL04_CHARGE_MODES.FREE) {
          if (maxFreePerRoom !== null && freeChildrenUsedInRoom >= Number(maxFreePerRoom)) {
            const paidFallback = matchedChildRules.find((r) => foldUpper(r.charge_mode ?? r.chargeMode) === MODEL04_CHARGE_MODES.AUTO_ADD);
            if (!paidFallback) {
              return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
                status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
                blockCode: MODEL04_BLOCK_CODES.EXCEEDS_FREE_CHILD_LIMIT,
                blockReason: `Phòng #${rm.roomIndex + 1} vượt giới hạn tối đa ${maxFreePerRoom} trẻ miễn phí/phòng (trẻ #${freeChildrenUsedInRoom + 1}) — Liên hệ Sales`,
                role,
                extra: { revisionChanged }
              });
            }
            childUsesPaidOverflow = true;
          } else {
            freeChildrenUsedInRoom += 1;
            childCountedAsFree = true;
          }
        }
        if (childUsesPaidOverflow) {
          matchedRule = matchedChildRules.find((r) => foldUpper(r.charge_mode ?? r.chargeMode) === MODEL04_CHARGE_MODES.AUTO_ADD) || matchedRule;
        }

        if (isUnapprovedNetRecord(matchedRule)) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
            blockReason: `Phụ thu trẻ em ${age} tuổi chỉ có giá NET nội bộ chưa duyệt giá bán CTV — Liên hệ Sales`,
            role,
            extra: { revisionChanged }
          });
        }

        const cMode = foldUpper(matchedRule.charge_mode ?? matchedRule.chargeMode);
        const pInfo = classifyRecordPrice(matchedRule);
        const ruleId = matchedRule.rule_id ?? matchedRule.ruleId;

        if (cMode === MODEL04_CHARGE_MODES.FREE && pInfo.isFreeVerified) {
          const bKey = `FREE|${ruleId}|0`;
          if (!childBuckets.has(bKey)) {
            childBuckets.set(bKey, {
              type: 'CHILD_SURCHARGE',
              roomIndex: rm.roomIndex,
              ruleId,
              label: `${matchedRule.display_name ?? matchedRule.displayName ?? 'Ăn sáng trẻ em'} (${age} tuổi — Miễn phí)`,
              childAge: age,
              chargeUnit: MODEL04_CHARGE_UNITS.CHILD_NIGHT,
              chargeMode: MODEL04_CHARGE_MODES.FREE,
              nights: 0,
              unitPriceVnd: 0,
              totalVnd: 0,
              isChildSurcharge: true,
              markupExempt: true,
              priceBasis: 'CTV'
            });
          }
          childBuckets.get(bKey).nights += 1;
        } else if (pInfo.priceStatus === MODEL04_PRICE_STATUS.EXACT && pInfo.amount !== null) {
          roomChildSurchargeVnd += pInfo.amount;
          const agg = nightsBreakdownMap.get(n.date);
          agg.childSurchargeVnd += pInfo.amount;
          agg.surchargeVnd += pInfo.amount;
          agg.totalVnd += pInfo.amount;
          agg.items.push({
            roomIndex: rm.roomIndex,
            ruleId,
            label: `${matchedRule.display_name ?? matchedRule.displayName ?? 'Phụ thu trẻ em'} (${age} tuổi)`,
            amountVnd: pInfo.amount,
            isChildSurcharge: true
          });
          const bKey = `${cMode}|${ruleId}|${pInfo.amount}`;
          if (!childBuckets.has(bKey)) {
            childBuckets.set(bKey, {
              type: 'CHILD_SURCHARGE',
              roomIndex: rm.roomIndex,
              ruleId,
              label: `${matchedRule.display_name ?? matchedRule.displayName ?? 'Phụ thu trẻ em'} (${age} tuổi)`,
              childAge: age,
              chargeUnit: MODEL04_CHARGE_UNITS.CHILD_NIGHT,
              chargeMode: cMode,
              nights: 0,
              unitPriceVnd: pInfo.amount,
              totalVnd: 0,
              isChildSurcharge: true,
              markupExempt: true,
              ctvDisplayApproved: true,
              priceBasis: 'CTV'
            });
          }
          const b = childBuckets.get(bKey);
          b.nights += 1;
          b.totalVnd += pInfo.amount;
        } else {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
            blockReason: `Phụ thu trẻ ${age} tuổi đang ở trạng thái Liên hệ Sales`,
            role,
            extra: { revisionChanged }
          });
        }
      }

      for (const bucket of childBuckets.values()) {
        roomLineItems.push(bucket);
      }
    }

    // --- Per-room Extra Bed & Extra Adult evaluation (T08, T16, K05, #12, #13, #14, #16) ---
    const extraBedAllowed = rm.extraBedAllowed !== undefined
      ? rm.extraBedAllowed
      : (roomDef?.extra_bed_allowed !== undefined ? roomDef.extra_bed_allowed : (firstMatchedRate?.extra_bed_allowed !== undefined ? firstMatchedRate.extra_bed_allowed : undefined));
    const maxExtraBeds = rm.maxExtraBeds ?? roomDef?.max_extra_beds ?? firstMatchedRate?.max_extra_beds ?? null;

    const neededExtraBeds = rm.extraBedRequested > 0
      ? rm.extraBedRequested
      : (extraAdults > 0 && rm.autoExtraBedForExtraAdult ? extraAdults : 0);

    const coveredItemsByExtraBed = new Set();

    if (neededExtraBeds > 0) {
      if (extraBedAllowed === false || maxExtraBeds === 0) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
          blockCode: MODEL04_BLOCK_CODES.EXTRA_BED_NOT_ALLOWED,
          blockReason: `Hạng phòng "${rm.roomName || rm.roomId}" không cho phép kê giường phụ`,
          role,
          extra: { revisionChanged }
        });
      }
      if (maxExtraBeds !== null && neededExtraBeds > Number(maxExtraBeds)) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.NOT_APPLICABLE,
          blockCode: MODEL04_BLOCK_CODES.EXTRA_BED_NOT_ALLOWED,
          blockReason: `Phòng #${rm.roomIndex + 1} yêu cầu ${neededExtraBeds} giường phụ vượt tối đa ${maxExtraBeds} giường/phòng`,
          role,
          extra: { revisionChanged }
        });
      }
      if (extraBedAllowed === null || (roomDef?.extra_bed_verified === false) || (!occupancyVerified && extraBedAllowed !== true)) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
          blockReason: `Chưa xác minh điều kiện kê giường phụ/sức chứa cho hạng "${rm.roomName || rm.roomId}" — Liên hệ Sales`,
          role,
          extra: { revisionChanged }
        });
      }

      const bedAddons = addonRecords.filter((r) => {
        const u = normalizeChargeUnit(r.charge_unit ?? r.chargeUnit).unit;
        return u === MODEL04_CHARGE_UNITS.BED_NIGHT
          && roomMatchesScope(r, rm.roomId, rm.roomName)
          && marketMatches(r.market, market)
          && segmentMatches(r.segment, segment);
      });

      let bedTotalForRoom = 0;
      let bedRuleUsed = null;

      for (const n of nights) {
        const bedRule = bedAddons.find((r) => nightMatchesRecord(n, r));
        if (!bedRule) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
            blockReason: `Thiếu đơn giá giường phụ đêm ${n.date} — Liên hệ Sales`,
            role,
            extra: { revisionChanged }
          });
        }
        if (isUnapprovedNetRecord(bedRule)) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
            blockReason: 'Giá giường phụ chỉ có NET nội bộ chưa duyệt giá bán CTV — Liên hệ Sales',
            role,
            extra: { revisionChanged }
          });
        }
        const pInfo = classifyRecordPrice(bedRule);
        if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
            blockReason: 'Giá giường phụ chưa xác định — Liên hệ Sales',
            role,
            extra: { revisionChanged }
          });
        }
        bedRuleUsed = bedRule;
        for (const item of getIncludedItemsSet(bedRule)) coveredItemsByExtraBed.add(item);
        coveredItemsByExtraBed.add('EXTRA_BED');
        coveredItemsByExtraBed.add('EXTRA_PERSON');

        const nightBedCost = pInfo.amount * neededExtraBeds;
        bedTotalForRoom += nightBedCost;
        const agg = nightsBreakdownMap.get(n.date);
        agg.surchargeVnd += nightBedCost;
        agg.totalVnd += nightBedCost;
        agg.items.push({
          roomIndex: rm.roomIndex,
          ruleId: bedRule.rule_id ?? bedRule.ruleId,
          label: bedRule.display_name ?? bedRule.displayName ?? 'Giường phụ',
          amountVnd: nightBedCost
        });
      }

      roomOtherSurchargeVnd += bedTotalForRoom;
      roomLineItems.push({
        type: 'EXTRA_BED',
        roomIndex: rm.roomIndex,
        roomId: rm.roomId,
        bedType: rm.bedType,
        ruleId: bedRuleUsed?.rule_id ?? bedRuleUsed?.ruleId,
        chargeKey: 'extra_bed',
        label: bedRuleUsed?.display_name ?? bedRuleUsed?.displayName ?? 'Giường phụ',
        chargeUnit: MODEL04_CHARGE_UNITS.BED_NIGHT,
        chargeMode: MODEL04_CHARGE_MODES.AUTO_ADD,
        beds: neededExtraBeds,
        nights: totalNights,
        unitPriceVnd: bedTotalForRoom / (neededExtraBeds * totalNights),
        totalVnd: bedTotalForRoom,
        includedItems: Array.from(coveredItemsByExtraBed),
        priceBasis: bedRuleUsed?.price_basis ?? bedRuleUsed?.priceBasis ?? 'CTV'
      });
    }

    // --- Per-night AUTO_ADD Surcharges (Weekend, Holiday, Inbound, Person-night, etc.) ---
    const nightAutoAddons = addonRecords.filter((r) => {
      const mode = foldUpper(r.charge_mode ?? r.chargeMode);
      if (mode !== MODEL04_CHARGE_MODES.AUTO_ADD && mode !== MODEL04_CHARGE_MODES.ON_REQUEST) return false;
      const u = normalizeChargeUnit(r.charge_unit ?? r.chargeUnit).unit;
      if (u === MODEL04_CHARGE_UNITS.CHILD_NIGHT || u === MODEL04_CHARGE_UNITS.BED_NIGHT) return false;
      if (r.age_min != null || r.age_max != null || r.ageMin != null || r.ageMax != null) return false;
      if (u === MODEL04_CHARGE_UNITS.VEHICLE_TRIP || u === MODEL04_CHARGE_UNITS.TOUR_GROUP || u === MODEL04_CHARGE_UNITS.PERSON_TOUR || u === MODEL04_CHARGE_UNITS.TICKET_USE || u === MODEL04_CHARGE_UNITS.PERCENT_OF_BASE) {
        return false;
      }
      return roomMatchesScope(r, rm.roomId, rm.roomName)
        && marketMatches(r.market, market)
        && segmentMatches(r.segment, segment);
    });

    for (let ni = 0; ni < nights.length; ni += 1) {
      const n = nights[ni];
      const nightBase = roomNightsDetail[ni];
      const appliedChargeKeysThisNight = new Set();

      for (const ad of nightAutoAddons) {
        if (!nightMatchesRecord(n, ad)) continue;

        const cKey = canonicalChargeFamily(ad.charge_key ?? ad.chargeKey ?? ad.type ?? ad.rule_id ?? ad.ruleId);

        // Rule K10: Unverified merged scope (e.g. KOI C110:C122 for Deluxe / Harmony Suite)
        if (ad.unverified_merged_scope === true || ad.unverifiedMergedScope === true) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.UNVERIFIED_MERGED_SCOPE,
            blockReason: `Phạm vi ô gộp phụ thu cho hạng "${rm.roomName || rm.roomId}" đêm ${n.date} chưa xác minh — cấm tự suy 0đ hoặc copy mù`,
            role,
            extra: { revisionChanged }
          });
        }

        // Prevent double-charge against extra bed included_items (e.g. breakfast / extra_person)
        if (coveredItemsByExtraBed.has(cKey)) {
          roomSkipped.push({ date: n.date, roomIndex: rm.roomIndex, ruleId: ad.rule_id ?? ad.ruleId, chargeKey: cKey, reason: 'ALREADY_COVERED_BY_EXTRA_BED' });
          continue;
        }

        // Prevent double-charge when base room rate ALREADY includes weekend / holiday / inbound (T03, T09, T19)
        if (nightBase?.includedChargeKeys?.has(cKey) || nightBase?.includedItems?.has(cKey)) {
          roomSkipped.push({ date: n.date, roomIndex: rm.roomIndex, ruleId: ad.rule_id ?? ad.ruleId, chargeKey: cKey, reason: 'ALREADY_INCLUDED_IN_BASE_RATE' });
          continue;
        }

        // Prevent duplicate same charge_key on the same (room, night)
        if (appliedChargeKeysThisNight.has(cKey)) {
          roomSkipped.push({ date: n.date, roomIndex: rm.roomIndex, ruleId: ad.rule_id ?? ad.ruleId, chargeKey: cKey, reason: 'DUPLICATE_CHARGE_KEY' });
          continue;
        }

        if (isUnapprovedNetRecord(ad)) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
            blockReason: `Phụ thu "${ad.display_name ?? ad.rule_id}" đêm ${n.date} chỉ có NET nội bộ`,
            role,
            extra: { revisionChanged }
          });
        }

        const pInfo = classifyRecordPrice(ad);
        if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
            blockReason: `Phụ thu bắt buộc "${ad.display_name ?? ad.rule_id}" đêm ${n.date} chưa có giá xác định (Liên hệ Sales)`,
            role,
            extra: { revisionChanged }
          });
        }

        const unitCheck = normalizeChargeUnit(ad.charge_unit ?? ad.chargeUnit);
        if (!unitCheck.ok) {
          return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
            status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
            blockCode: MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT,
            blockReason: unitCheck.reason,
            role,
            extra: { revisionChanged }
          });
        }

        let mult = 1;
        if (unitCheck.perBedroom === true || ad.per_bedroom === true || ad.perBedroom === true) {
          const brCount = rm.bedrooms ?? roomDef?.bedrooms ?? firstMatchedRate?.bedrooms ?? extractBedroomCountFromName(rm.roomName || rm.roomId);
          if (!Number.isInteger(Number(brCount)) || Number(brCount) <= 0) {
            return buildBlockedResponse({ ...baseCtx, roomTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd }, {
              status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
              blockCode: MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED,
              blockReason: `Phụ thu "${ad.display_name ?? ad.rule_id}" tính theo phòng ngủ/đêm nhưng chưa xác định số phòng ngủ của hạng "${rm.roomName || rm.roomId}" — Liên hệ Sales`,
              role,
              extra: { revisionChanged }
            });
          }
          mult = Number(brCount);
        } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PERSON_NIGHT) {
          const onlyExtra = ad.occupancy_trigger === 'EXTRA_ADULT' || ad.extra_only === true;
          mult = onlyExtra ? extraAdults : (effectiveAdults + minorChildren.length);
          if (mult <= 0) continue;
        } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.ROOM_NIGHT || unitCheck.unit === MODEL04_CHARGE_UNITS.VILLA_NIGHT) {
          mult = 1;
        }

        appliedChargeKeysThisNight.add(cKey);
        const nightAddonCost = pInfo.amount * mult;
        roomOtherSurchargeVnd += nightAddonCost;
        const agg = nightsBreakdownMap.get(n.date);
        agg.surchargeVnd += nightAddonCost;
        agg.totalVnd += nightAddonCost;
        agg.items.push({
          roomIndex: rm.roomIndex,
          ruleId: ad.rule_id ?? ad.ruleId,
          chargeKey: cKey,
          label: ad.display_name ?? ad.displayName ?? ad.rule_id,
          amountVnd: nightAddonCost
        });
        roomLineItems.push({
          type: 'NIGHT_SURCHARGE',
          roomIndex: rm.roomIndex,
          date: n.date,
          ruleId: ad.rule_id ?? ad.ruleId,
          chargeKey: cKey,
          label: ad.display_name ?? ad.displayName ?? ad.rule_id,
          chargeUnit: unitCheck.unit,
          chargeMode: MODEL04_CHARGE_MODES.AUTO_ADD,
          quantity: mult,
          unitPriceVnd: pInfo.amount,
          totalVnd: nightAddonCost,
          priceBasis: ad.price_basis ?? ad.priceBasis ?? 'CTV'
        });
      }
    }

    childSurchargeTotalVnd += roomChildSurchargeVnd;
    otherSurchargeTotalVnd += roomOtherSurchargeVnd;
    lineItems.push(...roomLineItems);
    skippedDuplicateCharges.push(...roomSkipped);

    roomsBreakdown.push({
      roomIndex: rm.roomIndex,
      roomId: rm.roomId,
      roomName: rm.roomName,
      bedType: rm.bedType,
      adults: rm.adults,
      effectiveAdults,
      minorChildrenAges: minorChildren,
      extraBedsCharged: neededExtraBeds,
      roomBaseTotalVnd,
      childSurchargeVnd: roomChildSurchargeVnd,
      otherSurchargeVnd: roomOtherSurchargeVnd,
      roomSubtotalVnd: roomBaseTotalVnd + roomChildSurchargeVnd + roomOtherSurchargeVnd,
      nights: roomNightsDetail.map((nd) => ({
        date: nd.date,
        weekdayCode: nd.weekdayCode,
        baseRateVnd: nd.baseRateVnd,
        chargeUnit: nd.chargeUnit,
        ruleId: nd.ruleId
      }))
    });
  }

  // 9. Priority 5: Optional Services, Trips, Tours, Events, and Percentage Addons (T13, T14, K13)
  const selectedAddons = Array.isArray(request.selectedAddons) ? request.selectedAddons : [];
  const usedExclusiveGroups = new Set();
  const nightsArr = Array.from(nightsBreakdownMap.values());

  for (const sel of selectedAddons) {
    const matched = addonRecords.find((r) => {
      if (sel.ruleId && (r.rule_id ?? r.ruleId) === sel.ruleId) return true;
      if (sel.chargeKey && canonicalKey(r.charge_key ?? r.chargeKey) === canonicalKey(sel.chargeKey)) {
        if (sel.tier && canonicalKey(r.tier ?? r.tier_key) !== canonicalKey(sel.tier)) return false;
        return true;
      }
      return false;
    });

    if (!matched) {
      return buildBlockedResponse({ ...baseCtx, roomTotalVnd, childSurchargeTotalVnd, otherSurchargeTotalVnd, surchargeTotalVnd: childSurchargeTotalVnd + otherSurchargeTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd + childSurchargeTotalVnd + otherSurchargeTotalVnd }, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE,
        blockReason: `Không tìm thấy dịch vụ chọn thêm "${sel.ruleId ?? sel.chargeKey}"`,
        role,
        extra: { revisionChanged }
      });
    }

    const exGroup = canonicalKey(matched.exclusive_group ?? matched.exclusiveGroup ?? '');
    if (exGroup) {
      if (usedExclusiveGroups.has(exGroup)) {
        // Exclusive group (e.g. late_checkout 50% vs 100%): NEVER double-charge both tiers!
        skippedDuplicateCharges.push({
          ruleId: matched.rule_id ?? matched.ruleId,
          exclusiveGroup: exGroup,
          reason: 'EXCLUSIVE_GROUP_ALREADY_APPLIED'
        });
        continue;
      }
      usedExclusiveGroups.add(exGroup);
    }

    const unitCheck = normalizeChargeUnit(matched.charge_unit ?? matched.chargeUnit);
    if (!unitCheck.ok) {
      return buildBlockedResponse({ ...baseCtx, roomTotalVnd, childSurchargeTotalVnd, otherSurchargeTotalVnd, surchargeTotalVnd: childSurchargeTotalVnd + otherSurchargeTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd + childSurchargeTotalVnd + otherSurchargeTotalVnd }, {
        status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
        blockCode: MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT,
        blockReason: unitCheck.reason,
        role,
        extra: { revisionChanged }
      });
    }

    if (unitCheck.unit === MODEL04_CHARGE_UNITS.PERCENT_OF_BASE) {
      const pBase = foldUpper(matched.percent_base ?? matched.percentBase);
      if (!pBase || !VALID_PERCENT_BASE_SET.has(pBase)) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, childSurchargeTotalVnd, otherSurchargeTotalVnd, surchargeTotalVnd: childSurchargeTotalVnd + otherSurchargeTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd + childSurchargeTotalVnd + otherSurchargeTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.MISSING_PERCENT_BASE,
          blockReason: `Khoản % "${matched.display_name ?? matched.rule_id}" thiếu cơ sở tính (percent_base) — Liên hệ Sales`,
          role,
          extra: { revisionChanged }
        });
      }
      const pct = Number(matched.percent);
      let baseAmt = 0;
      if (pBase === MODEL04_PERCENT_BASES.LAST_NIGHT) {
        baseAmt = nightsArr[nightsArr.length - 1]?.roomBaseVnd ?? 0;
      } else if (pBase === MODEL04_PERCENT_BASES.FIRST_NIGHT) {
        baseAmt = nightsArr[0]?.roomBaseVnd ?? 0;
      } else if (pBase === MODEL04_PERCENT_BASES.ELIGIBLE_TOTAL) {
        baseAmt = roomTotalVnd;
      } else if (pBase === MODEL04_PERCENT_BASES.NIGHT_RATE) {
        baseAmt = Number(sel.nightRateVnd ?? nightsArr[nightsArr.length - 1]?.roomBaseVnd ?? 0);
      }
      const occurrences = Number(sel.occurrences ?? sel.quantity ?? 1);
      const pctCost = Math.round(baseAmt * pct) * occurrences;
      otherSurchargeTotalVnd += pctCost;
      lineItems.push({
        type: 'OPTIONAL_PERCENT',
        ruleId: matched.rule_id ?? matched.ruleId,
        chargeKey: matched.charge_key ?? matched.chargeKey ?? null,
        exclusiveGroup: exGroup || null,
        label: matched.display_name ?? matched.displayName ?? matched.rule_id,
        chargeUnit: MODEL04_CHARGE_UNITS.PERCENT_OF_BASE,
        chargeMode: foldUpper(matched.charge_mode ?? matched.chargeMode),
        percent: pct,
        percentBase: pBase,
        baseAmountVnd: baseAmt,
        quantity: occurrences,
        totalVnd: pctCost,
        priceBasis: matched.price_basis ?? matched.priceBasis ?? 'CTV'
      });
    } else {
      if (isUnapprovedNetRecord(matched)) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, childSurchargeTotalVnd, otherSurchargeTotalVnd, surchargeTotalVnd: childSurchargeTotalVnd + otherSurchargeTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd + childSurchargeTotalVnd + otherSurchargeTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY,
          blockReason: `Dịch vụ "${matched.display_name ?? matched.rule_id}" chỉ có NET nội bộ`,
          role,
          extra: { revisionChanged }
        });
      }
      const pInfo = classifyRecordPrice(matched);
      if (pInfo.priceStatus !== MODEL04_PRICE_STATUS.EXACT || pInfo.amount === null) {
        return buildBlockedResponse({ ...baseCtx, roomTotalVnd, childSurchargeTotalVnd, otherSurchargeTotalVnd, surchargeTotalVnd: childSurchargeTotalVnd + otherSurchargeTotalVnd, roomAndSurchargeTotalVnd: roomTotalVnd + childSurchargeTotalVnd + otherSurchargeTotalVnd }, {
          status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
          blockCode: MODEL04_BLOCK_CODES.ON_REQUEST_PRICE,
          blockReason: `Dịch vụ "${matched.display_name ?? matched.rule_id}" chưa có giá xác định`,
          role,
          extra: { revisionChanged }
        });
      }

      let mult = 1;
      if (unitCheck.unit === MODEL04_CHARGE_UNITS.VEHICLE_TRIP) {
        mult = Number(sel.vehicles ?? sel.quantity ?? 1) * Number(sel.trips ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.TOUR_GROUP) {
        mult = Number(sel.tours ?? sel.quantity ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PERSON_TOUR) {
        mult = Number(sel.guests ?? sel.persons ?? sel.quantity ?? 1) * Number(sel.tours ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.TICKET_USE) {
        mult = Number(sel.tickets ?? sel.quantity ?? 1) * Number(sel.uses ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PERSON_EVENT) {
        mult = Number(sel.persons ?? sel.guests ?? sel.quantity ?? 1) * Number(sel.events ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.ROOM_EVENT) {
        mult = Number(sel.rooms ?? roomRequests.length) * Number(sel.events ?? 1);
      } else if (unitCheck.unit === MODEL04_CHARGE_UNITS.PACKAGE_STAY) {
        mult = Number(sel.packages ?? sel.quantity ?? 1);
      } else {
        mult = Number(sel.quantity ?? 1);
      }

      const svcCost = pInfo.amount * mult;
      otherSurchargeTotalVnd += svcCost;
      lineItems.push({
        type: 'OPTIONAL_SERVICE',
        ruleId: matched.rule_id ?? matched.ruleId,
        chargeKey: matched.charge_key ?? matched.chargeKey ?? null,
        label: matched.display_name ?? matched.displayName ?? matched.rule_id,
        chargeUnit: unitCheck.unit,
        chargeMode: foldUpper(matched.charge_mode ?? matched.chargeMode),
        quantity: mult,
        unitPriceVnd: pInfo.amount,
        totalVnd: svcCost,
        priceBasis: matched.price_basis ?? matched.priceBasis ?? 'CTV'
      });
    }
  }

  // 10. Gala Mandatory (NOTE_ONLY): NEVER added to totals; flags confirmation requirement (T11, K09, #21)
  const galaNotes = [];
  let galaNeedsSalesPrice = false;
  const noteOnlyAddons = addonRecords.filter((r) => (
    foldUpper(r.charge_mode ?? r.chargeMode) === MODEL04_CHARGE_MODES.NOTE_ONLY
    && marketMatches(r.market, market)
    && segmentMatches(r.segment, segment)
  ));

  for (const ga of noteOnlyAddons) {
    const hitNights = nights.filter((n) => nightMatchesRecord(n, ga));
    if (!hitNights.length) continue;

    const unitCheck = normalizeChargeUnit(ga.charge_unit ?? ga.chargeUnit);
    const netOnly = isUnapprovedNetRecord(ga);
    const pInfo = classifyRecordPrice(ga);
    const isExactCtv = !netOnly && pInfo.priceStatus === MODEL04_PRICE_STATUS.EXACT && pInfo.amount !== null;
    if (!isExactCtv) galaNeedsSalesPrice = true;

    for (const hn of hitNights) {
      galaNotes.push({
        ruleId: ga.rule_id ?? ga.ruleId,
        title: ga.display_name ?? ga.displayName ?? 'Gala bắt buộc',
        date: hn.date,
        guestGroup: ga.guest_group ?? ga.guestGroup ?? ga.target ?? 'Người lớn',
        chargeUnit: unitCheck.ok ? unitCheck.unit : null,
        amountVnd: isExactCtv ? pInfo.amount : null,
        priceBasis: netOnly ? 'NET' : (ga.price_basis ?? ga.priceBasis ?? 'CTV'),
        priceStatus: isExactCtv ? MODEL04_PRICE_STATUS.EXACT : MODEL04_PRICE_STATUS.ON_REQUEST,
        displayPrice: isExactCtv ? `${formatVnd(pInfo.amount)}/${ga.unit_label ?? 'người/lần'}` : 'Liên hệ Sales',
        mandatory: ga.mandatory !== false,
        excludedFromTotal: true,
        isFree: false,
        note: isExactCtv
          ? 'Chưa bao gồm trong tổng — vui lòng xác nhận nghĩa vụ Gala với khách trước khi chốt.'
          : 'Chưa bao gồm trong tổng — mức giá Gala cần Liên hệ Sales xác nhận trước khi chốt (không phải miễn phí).'
      });
    }
  }

  // 11. Benefits (BENEFIT): Filter by program, year/stay dates, room scope, market, min_nights, holiday exclusions (T18)
  const holidayDates = new Set(
    addonRecords
      .filter((r) => canonicalChargeFamily(r.charge_key ?? r.chargeKey ?? r.type) === 'HOLIDAY')
      .flatMap((r) => nights.filter((n) => nightMatchesRecord(n, r)).map((n) => n.date))
  );
  const stayTouchesHoliday = holidayDates.size > 0;

  const benefits = [];
  for (const ben of benefitRecords) {
    if (!marketMatches(ben.market, market) || !segmentMatches(ben.segment, segment)) continue;
    const roomMatched = roomRequests.some((rm) => roomMatchesScope(ben, rm.roomId, rm.roomName));
    if (!roomMatched) continue;
    // Stay dates must be within benefit validity
    const benRanges = getRecordDateRanges(ben);
    if (benRanges.length && !nights.every((n) => nightMatchesRecord(n, ben))) continue;
    // Holiday exclusion (e.g. KOI sauna/spa not valid on holidays)
    if ((ben.exclude_holidays === true || ben.excludeHolidays === true) && stayTouchesHoliday) continue;
    // Min nights threshold (e.g. Sheraton 2 nights afternoon tea; 3 nights afternoon tea + upgrade)
    const benMinNights = Number(ben.min_nights ?? ben.minNights ?? 0);
    if (benMinNights > 0 && totalNights < benMinNights) continue;

    benefits.push({
      benefitId: ben.benefit_id ?? ben.benefitId ?? ben.rule_id ?? ben.ruleId,
      programId: ben.program_id ?? ben.programId ?? programId,
      title: ben.title ?? ben.display_name ?? ben.displayName ?? '',
      description: ben.description ?? ben.notes ?? '',
      minNights: benMinNights,
      included: ben.included !== false,
      upgradeTargetRoom: ben.upgrade_target_room ?? ben.upgradeTargetRoom ?? null,
      availabilityPrerequisite: Boolean(ben.availability_prerequisite ?? ben.availabilityPrerequisite),
      addedToPriceVnd: 0
    });
  }

  // 12. Totals & Markup (Markup applied ONCE separately; NEVER added onto child surcharges!)
  const surchargeTotalVnd = childSurchargeTotalVnd + otherSurchargeTotalVnd;
  const roomAndSurchargeTotalVnd = roomTotalVnd + surchargeTotalVnd;
  const totalGuests = roomsBreakdown.reduce((s, r) => s + r.effectiveAdults + r.minorChildrenAges.length, 0);
  const markupTotalVnd = computeMarkupTotal(request.markup ?? request.markupVnd, {
    roomsCount: roomRequests.length,
    totalNights,
    totalGuests,
    roomTotalVnd,
    otherSurchargeTotalVnd
  });

  // If Gala is mandatory ON_REQUEST (e.g. KOI K09 31/12/2027), block auto-confirm while showing verified partial room total
  if (galaNeedsSalesPrice) {
    return buildBlockedResponse({
      ...baseCtx,
      roomTotalVnd,
      childSurchargeTotalVnd,
      otherSurchargeTotalVnd,
      surchargeTotalVnd,
      roomAndSurchargeTotalVnd,
      partialTotalVnd: roomAndSurchargeTotalVnd,
      galaNotes,
      benefits,
      nightsBreakdown: nightsArr,
      roomsBreakdown,
      lineItems,
      skippedDuplicateCharges
    }, {
      status: MODEL04_QUOTE_STATUS.CONTACT_SALES,
      blockCode: MODEL04_BLOCK_CODES.GALA_ON_REQUEST,
      blockReason: 'Tiệc Gala bắt buộc chưa có mức giá xác nhận — Liên hệ Sales trước khi chốt (không tự cộng tổng phòng và không coi miễn phí)',
      role,
      extra: {
        galaPriceNeedsSalesConfirmation: true,
        requiresGalaConfirmation: true,
        revisionChanged
      }
    });
  }

  const requiresGalaConfirmation = galaNotes.length > 0;
  const result = {
    schemaVersion: MODEL04_SCHEMA_VERSION,
    rulebookVersion: MODEL04_RULEBOOK_VERSION,
    revisionId,
    revisionChanged,
    hotelId,
    programId,
    status: MODEL04_QUOTE_STATUS.PRICED,
    statusLabel: MODEL04_QUOTE_STATUS_LABELS.PRICED,
    blocked: false,
    blockQuoteActions: false,
    canAutoConfirmBooking: !requiresGalaConfirmation && !revisionChanged,
    blockCode: null,
    blockReason: '',
    checkIn,
    checkOut,
    totalNights,
    bookingDate,
    market,
    segment,
    roomTotalVnd,
    childSurchargeTotalVnd,
    otherSurchargeTotalVnd,
    surchargeTotalVnd,
    roomAndSurchargeTotalVnd,
    markupTotalVnd,
    ctvGrandTotalVnd: roomAndSurchargeTotalVnd,
    clientGrandTotalVnd: roomAndSurchargeTotalVnd + markupTotalVnd,
    grandTotalVnd: roomAndSurchargeTotalVnd,
    galaNotes,
    requiresGalaConfirmation,
    galaPriceNeedsSalesConfirmation: false,
    benefits,
    nightsBreakdown: nightsArr,
    roomsBreakdown,
    lineItems,
    skippedDuplicateCharges,
    warnings: baseCtx.warnings
  };

  return sanitizeModel04QuoteForRole(result, role);
}

/**
 * Creates an evaluator function 100% compatible with StayPricingAdapter.evaluateStayQuoteViaAdapter().
 * Bridges Model 04 engine output cleanly to both Model 04 consumers and existing StayModal / Combo callers.
 */
export function createModel04AdapterEvaluator(defaultOptions = {}) {
  return function evaluateModel04ForAdapter(params = {}) {
    const hotel = params.hotel || params.detail || null;
    const program = params.program || params.roomOption?.prog || null;

    const records = params.model04Rules
      || params.model04Records
      || program?.model04Rules
      || program?.model04Records
      || hotel?.model04Rules
      || hotel?.model04Records
      || defaultOptions.records
      || [];

    const catalog = {
      hotel_id: hotel?.hotel_id ?? hotel?.id ?? defaultOptions.hotel_id ?? null,
      revision_id: program?.revision_id ?? program?.revisionId ?? hotel?.revision_id ?? hotel?.revisionId ?? defaultOptions.revision_id ?? null,
      programs: program ? [program] : (hotel?.programs || defaultOptions.programs || []),
      rooms: hotel?.model04Rooms || program?.model04Rooms || defaultOptions.rooms || [],
      notes: program?.model04Notes || hotel?.model04Notes || defaultOptions.notes || [],
      allotment: params.allotment || program?.allotment || hotel?.allotment || defaultOptions.allotment || null,
      records
    };

    const req = {
      hotelId: catalog.hotel_id,
      programId: params.programId ?? program?.program_id ?? program?.programId ?? program?.id ?? null,
      roomId: params.roomId ?? params.roomRow?.room_id ?? params.roomName ?? params.roomOption?.room ?? '',
      roomName: params.roomName ?? params.roomOption?.room ?? params.roomRow?.room ?? '',
      checkIn: params.checkIn ?? params.fromDate,
      checkOut: params.checkOut ?? params.toDate,
      bookingDate: params.bookingDate ?? params.bookingDateIso,
      market: params.market ?? program?.market ?? 'DOM',
      segment: params.segment ?? program?.segment ?? 'FIT',
      role: params.role ?? defaultOptions.role ?? 'ctv',
      rooms: params.rooms,
      adults: params.adults,
      children: params.children,
      childrenAges: params.childrenAges,
      extraBedRequested: params.extraBedRequested,
      extraBedAllowed: params.extraBedAllowed,
      includedAdults: params.includedAdults,
      maxFreeChildrenPerRoom: params.maxFreeChildrenPerRoom,
      selectedAddons: params.selectedAddons,
      markup: params.markup ?? params.markupVnd,
      allotment: params.allotment,
      expectedRevisionId: params.expectedRevisionId,
      blockOnStaleRevision: params.blockOnStaleRevision,
      requireVerifiedOccupancy: params.requireVerifiedOccupancy,
      requireVerifiedAvailability: params.requireVerifiedAvailability,
      strictContractKeys: params.strictContractKeys ?? defaultOptions.strictContractKeys
    };

    const evalOut = evaluateStayModel04(req, catalog);
    const roomsCount = Array.isArray(evalOut.roomsBreakdown) && evalOut.roomsBreakdown.length > 0
      ? evalOut.roomsBreakdown.length
      : (Number.isInteger(params.rooms) && params.rooms > 0 ? params.rooms : 1);

    const perRoomNights = (evalOut.nightsBreakdown || []).map((n) => ({
      date: n.date,
      amount: Math.round(n.totalVnd / Math.max(1, roomsCount)),
      roomBaseVnd: Math.round(n.roomBaseVnd / Math.max(1, roomsCount)),
      surchargeVnd: Math.round(n.surchargeVnd / Math.max(1, roomsCount)),
      label: `M04:${evalOut.programId || 'AUTO'}`
    }));

    const rates = perRoomNights.map((n) => n.amount);
    const minNightRate = rates.length ? Math.min(...rates) : 0;
    const maxNightRate = rates.length ? Math.max(...rates) : 0;
    const baseTotalPerRoom = evalOut.blocked
      ? (evalOut.partialTotalVnd != null ? Math.round(evalOut.partialTotalVnd / Math.max(1, roomsCount)) : 0)
      : Math.round((evalOut.grandTotalVnd || 0) / Math.max(1, roomsCount));

    // Build contiguous segments for UI preview parity
    const segments = [];
    for (const n of perRoomNights) {
      const prev = segments[segments.length - 1];
      if (prev && prev.amount === n.amount) {
        prev.to = n.date;
        prev.nights += 1;
      } else {
        segments.push({ from: n.date, to: n.date, nights: 1, amount: n.amount, label: n.label });
      }
    }

    return {
      ...evalOut,
      // StayPricingAdapter + CtvTools compatibility fields
      legacyStatus: evalOut.status === MODEL04_QUOTE_STATUS.PRICED ? 'EXACT' : evalOut.status,
      unconfirmedReason: evalOut.blockReason || '',
      nights: perRoomNights,
      matchedCount: evalOut.blocked ? 0 : perRoomNights.length,
      missingDates: evalOut.missingDates || [],
      conflictDates: evalOut.conflictDates || [],
      blackoutNights: evalOut.blackoutNights || [],
      baseTotalPerRoom,
      minNightRate,
      maxNightRate,
      isUniformRate: rates.length > 0 && minNightRate === maxNightRate,
      segments,
      needsSalesAllotmentCheck: Boolean(
        evalOut.needsSalesAllotmentCheck
        || evalOut.status === MODEL04_QUOTE_STATUS.PENDING_AVAILABILITY
      )
    };
  };
}
