/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — M04.2 + M04.3) — OpsCtvRequestsView (src/views/ops/OpsCtvRequestsView.js)
 * Faithfully implements the 6 approved Mobile & Desktop mockups (IMG_06..IMG_11):
 *   - Screen 1 (IMG_06 Mobile, IMG_07 Desktop):
 *       Header "← Yêu cầu CTV" + real count badge + Founder-only "Sửa kịch bản" button at page header (Position 1/2),
 *       4 status tabs ("Cần xử lý", "Đang xử lý", "Đã xong", "Tất cả") — NO separate "Thông tin gấp" tab (merged into HT),
 *       Search "Tìm mã, CTV, khách sạn" + "Bộ lọc" (GIA/HT/BS group + role-scoped assignee),
 *       Red overdue-30m alert banner ("X yêu cầu quá 30 phút" + "Lọc") calculated strictly from real CTV send time createdAt,
 *       Short codes GIA0001 / HT0001 / BS0001 (hiding long ORD_ / TT- IDs), "CTV gửi lúc",
 *       "Chi tiết" (expand read-only content below row without claiming) & dark-green "Nhận & phản hồi" (atomic claim -> "Bạn phụ trách", "Đang xử lý", expands Screen 2 inline with no navigation).
 *   - Screen 2 (IMG_08 Mobile, IMG_09 Desktop):
 *       GIA group: 3 quick-reply buttons ("Còn phòng", "Hết phòng", "Có thay đổi") backed by Founder templates (opsClient.getCtvReplyTemplates) + variable substitution ({Khách sạn}, {Hạng phòng}, {Số khách}, {Ngày ở}) eliminating "hạng hạng phòng" and blocking send if unresolved {...} remains;
 *       HT & BS groups: free-form reply composer (NO 3 room buttons, NO Tạo booking);
 *       "Trả lời" button strictly PRESERVES existing text in "Nội dung gửi CTV" for editing;
 *       "Gửi" sends reply, saves history, and KEEPS status "Đang xử lý" (with explicit "Đánh dấu Đã xong" button);
 *       "Đóng" / "×" collapses inline panel without deleting/cancelling;
 *       M04.2 "Tạo booking" lazy-imports "./OpsOrderDetailInlineEditor.js" and mounts M01 booking editor inline right below the request card (zero navigation, allocates TIMESBK ONLY on formal Save via opsClient.saveBookingFromCtvRequest, reopens existing linkedOrderCode without duplicate).
 *   - Screen 3 (IMG_10 Mobile, IMG_11 Desktop):
 *       Founder-ONLY (0-DOM for Sales) "Sửa kịch bản" accessible at BOTH page header AND inline inside Screen 2,
 *       3 template buttons ("Còn phòng", "Hết phòng", "Có thay đổi"), 4 cursor-insert variable chips ("Khách sạn", "Hạng phòng", "Số khách", "Ngày ở"),
 *       textarea "Nội dung mẫu", "Hủy" and "Lưu kịch bản" calling opsClient.saveCtvReplyTemplates.
 *   - 0 Unicode Emoji, 0 External CDN.
 */

import {
  SALES_OFFER_HELP_TEXT_MUC_E,
  LOYALTY_RULES_LINK_LABEL
} from '../../FirestoreCatalog.js';

export const CTV_REQUEST_TYPES = Object.freeze({
  BOOKING_INQUIRY: 'booking_inquiry',
  URGENT_SUPPORT: 'urgent_support',
  FEEDBACK_SUPPORT: 'feedback_support'
});

export const CTV_WEB_ONLY_VOUCHER_HELP_TEXT = SALES_OFFER_HELP_TEXT_MUC_E;

export const CTV_REQUEST_TYPE_LABELS = Object.freeze({
  booking_inquiry: 'Hỏi giá / Booking',
  urgent_support: 'Góp ý & hỗ trợ',
  feedback_support: 'Góp ý & hỗ trợ'
});

export const CTV_SHORT_PREFIX_LABELS = Object.freeze({
  GIA: 'Hỏi giá / Booking',
  HT: 'Góp ý & hỗ trợ',
  BS: 'Bổ sung bảng giá'
});

export const CTV_TEMPLATE_VARIABLES = Object.freeze([
  'Khách sạn',
  'Hạng phòng',
  'Số khách',
  'Ngày ở'
]);

export const DEFAULT_FOUNDER_REPLY_TEMPLATES = Object.freeze({
  available: '{Khách sạn} còn phòng {Hạng phòng} cho {Số khách} từ {Ngày ở}. Anh/chị muốn giữ phòng thì phản hồi giúp em nhé.',
  sold_out: '{Khách sạn} hiện hết phòng {Hạng phòng} cho {Số khách} từ {Ngày ở}. Em xin phép đề xuất hạng phòng hoặc khách sạn tương đương để anh/chị tham khảo nhé.',
  changed: '{Khách sạn} ({Hạng phòng} · {Số khách} · {Ngày ở}) có thay đổi về giá hoặc tình trạng phòng. Anh/chị xem lại giúp em trước khi chốt nhé.'
});

export const CTV_QUICK_REPLY_TEMPLATES = Object.freeze({
  booking_inquiry: Object.freeze([
    Object.freeze({
      key: 'available',
      outcome: 'available',
      label: 'Còn phòng',
      buildText: (req, customTemplates) => sanitizeAndFillCtvReplyTemplate(
        customTemplates?.available || DEFAULT_FOUNDER_REPLY_TEMPLATES.available,
        req
      ).text
    }),
    Object.freeze({
      key: 'sold_out',
      outcome: 'sold_out',
      label: 'Hết phòng',
      buildText: (req, customTemplates) => sanitizeAndFillCtvReplyTemplate(
        customTemplates?.sold_out || DEFAULT_FOUNDER_REPLY_TEMPLATES.sold_out,
        req
      ).text
    }),
    Object.freeze({
      key: 'changed',
      outcome: 'changed',
      label: 'Có thay đổi',
      buildText: (req, customTemplates) => sanitizeAndFillCtvReplyTemplate(
        customTemplates?.changed || DEFAULT_FOUNDER_REPLY_TEMPLATES.changed,
        req
      ).text
    })
  ]),
  urgent_support: Object.freeze([]),
  feedback_support: Object.freeze([])
});

const STYLE_ID = 'tt-ctv-req-t31-style';
const SVG_NS = 'http://www.w3.org/2000/svg';
const SHORT_CODE_RE = /^(GIA|HT|BS)\d{4,}$/;
const FOUNDER_EMAIL = 'book.timestravel@gmail.com';

function normalizeFold(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgIcon(doc, kind, size = 15) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  const addCircle = (cx, cy, r) => {
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    svg.appendChild(c);
  };

  if (kind === 'back') {
    addPath('M19 12H5');
    addPath('M12 19l-7-7 7-7');
  } else if (kind === 'clock') {
    addCircle(12, 12, 9);
    addPath('M12 7v5l3 2');
  } else if (kind === 'filter') {
    addPath('M22 3H2l8 9.46V19l4 2v-8.54L22 3z');
  } else if (kind === 'user') {
    addPath('M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2');
    addCircle(12, 7, 4);
  } else if (kind === 'chevronDown') {
    addPath('M6 9l6 6 6-6');
  } else if (kind === 'chevronUp') {
    addPath('M18 15l-6-6-6 6');
  } else if (kind === 'check') {
    addPath('M20 6L9 17l-5-5');
  } else if (kind === 'edit') {
    addPath('M12 20h9');
    addPath('M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z');
  } else if (kind === 'close') {
    addPath('M18 6L6 18');
    addPath('M6 6l12 12');
  } else if (kind === 'search') {
    addCircle(11, 11, 8);
    addPath('M21 21l-4.35-4.35');
  } else if (kind === 'sliders') {
    addPath('M4 21v-7');
    addPath('M4 10V3');
    addPath('M12 21v-9');
    addPath('M12 8V3');
    addPath('M20 21v-5');
    addPath('M20 12V3');
    addPath('M1 14h6');
    addPath('M9 8h6');
    addPath('M17 16h6');
  }
  return svg;
}

function formatVndCompact(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (n <= 0) return '0đ';
  return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

function isWebChannelValue(rawChannel, rawSourceChannel) {
  const explicit = String(rawSourceChannel || rawChannel || '').trim().toLowerCase();
  if (!explicit) return true;
  if (explicit === 'web' || explicit === 'ctv_web' || explicit === 'portal_web') return true;
  if (explicit === 'zalo' || explicit === 'outside_web' || explicit === 'offline' || explicit === 'manual') return false;
  return explicit.includes('web') && !explicit.includes('ngoai') && !explicit.includes('ngoài') && !explicit.includes('outside');
}

function formatCompactDateRange(checkIn, checkOut) {
  const a = String(checkIn || '').trim().slice(0, 10);
  const b = String(checkOut || '').trim().slice(0, 10);
  if (!a) return '';
  const pa = a.split('-');
  const pb = b ? b.split('-') : [];
  if (pa.length === 3 && pb.length === 3) {
    if (pa[0] === pb[0] && pa[1] === pb[1]) {
      return `${pa[2]}–${pb[2]}/${pa[1]}/${pa[0]}`;
    }
    return `${pa[2]}/${pa[1]}–${pb[2]}/${pb[1]}/${pb[0]}`;
  }
  if (pa.length === 3) return `${pa[2]}/${pa[1]}/${pa[0]}`;
  return a;
}

function formatSentAtVn(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return s.slice(0, 16);
  const dt = new Date(ms + 7 * 3600_000);
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mm = String(dt.getUTCMinutes()).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const yr = dt.getUTCFullYear();
  return `${hh}:${mm} · ${dd}/${mo}/${yr}`;
}

function formatShortTime(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return s.slice(11, 16) || '';
  const dt = new Date(ms + 7 * 3600_000);
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mm = String(dt.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatGuestsVi(req = {}) {
  const explicit = String(req.guestsLabel || req.guestsSummary || '').trim();
  if (explicit) return explicit;
  const adults = Math.max(0, Number(req.adults ?? 0) || 0);
  const children = Math.max(0, Number(req.children ?? 0) || 0);
  const parts = [];
  if (adults > 0) parts.push(`${adults} người lớn`);
  if (children > 0) parts.push(`${children} trẻ em`);
  if (parts.length > 0) return parts.join(', ');
  const pax = String(req.paxSummary || '').trim();
  if (pax) {
    return pax
      .replace(/\bNL\b/g, 'người lớn')
      .replace(/\bTE\b/g, 'trẻ em');
  }
  return '';
}

function diffIsoNightsSafe(checkIn, checkOut) {
  const a = Date.parse(String(checkIn || '').slice(0, 10));
  const b = Date.parse(String(checkOut || '').slice(0, 10));
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 1;
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

export function isFounderCtvRequestsActor(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'founder' || role === 'super_admin') return true;
  const email = String(actor.email || '').trim().toLowerCase();
  if (email === FOUNDER_EMAIL) return true;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === 'NV001') return true;
  return false;
}

/**
 * Browser-safe M04.1 short prefix classifier:
 *   - GIA: Hỏi giá / Booking (includes better_price / best_price)
 *   - BS:  Bổ sung bảng giá (add_price / catalog_request)
 *   - HT:  Góp ý & hỗ trợ (merges urgent_support / Thông tin gấp into HT)
 */
export function resolveCtvRequestShortPrefix(raw = {}) {
  if (typeof raw === 'string') {
    const up = raw.trim().toUpperCase();
    if (/^GIA/.test(up)) return 'GIA';
    if (/^BS/.test(up)) return 'BS';
    if (/^HT/.test(up)) return 'HT';
  }
  const obj = raw && typeof raw === 'object' ? raw : {};
  const explicitPfx = String(obj.shortPrefix || '').trim().toUpperCase();
  if (explicitPfx === 'GIA' || explicitPfx === 'HT' || explicitPfx === 'BS') return explicitPfx;

  const codeProbe = String(obj.shortCode || obj.requestCode || obj.code || '').trim().toUpperCase();
  if (/^GIA\d{4,}$/.test(codeProbe)) return 'GIA';
  if (/^BS\d{4,}$/.test(codeProbe)) return 'BS';
  if (/^HT\d{4,}$/.test(codeProbe)) return 'HT';

  const tokens = [
    obj.typeId,
    obj.supportType,
    obj.topic,
    obj.requestType,
    obj.type,
    obj.category,
    obj.requestCategory,
    obj.requestKind
  ].map((t) => String(t || '').trim().toLowerCase().replace(/[\s-]+/g, '_')).filter(Boolean);

  for (const tok of tokens) {
    if (
      tok === 'add_price'
      || tok === 'add_hotel_price'
      || tok === 'add_hotel'
      || tok === 'missing_hotel'
      || tok === 'them_gia_ks'
      || tok === 'catalog_request'
      || tok === 'bo_sung_bang_gia'
      || tok === 'bs'
    ) {
      return 'BS';
    }
  }
  const textProbe = normalizeFold([
    obj.title,
    obj.subject,
    obj.supportTypeLabel,
    obj.typeLabel,
    obj.hotelName,
    obj.summary,
    obj.message,
    obj.note
  ].filter(Boolean).join(' '));

  if (/\b(?:bo sung bang gia|them bang gia|bo sung gia|them gia ks|them khach san|chua co tren web)\b/.test(textProbe)) {
    return 'BS';
  }

  for (const tok of tokens) {
    if (
      tok === 'better_price'
      || tok === 'best_price'
      || tok === 'price_inquiry'
      || tok === 'booking'
      || tok === 'booking_request'
      || tok === 'booking_inquiry'
      || tok === 'quote_booking'
      || tok === 'room_inquiry'
      || tok === 'check_room'
      || tok === 'confirm_booking'
      || tok === 'gia'
    ) {
      return 'GIA';
    }
  }
  for (const tok of tokens) {
    if (
      tok === 'urgent_support'
      || tok === 'urgent'
      || tok === 'support'
      || tok === 'feedback'
      || tok === 'feedback_support'
      || tok === 'feedback_web'
      || tok === 'report_bug'
      || tok === 'web_bug'
      || tok === 'other_support'
      || tok === 'support_feedback'
      || tok === 'khieu_nai'
      || tok === 'complaint'
      || tok === 'ht'
    ) {
      return 'HT';
    }
  }
  if (/\b(?:gop y|ho tro|khieu nai|bao loi|loi web|web tien hon|album anh|phan anh|thac mac)\b/.test(textProbe)) {
    return 'HT';
  }
  if (/\b(?:hoi gia|kiem phong|hoi phong|dat phong|booking|ve cap treo|ve vui choi|bao gia)\b/.test(textProbe)) {
    return 'GIA';
  }
  if (/^TT-/i.test(codeProbe) || obj.isSupportFeedback === true) return 'HT';
  return 'GIA';
}

/**
 * Formats short display code (`GIA0001` / `HT0001` / `BS0001`),
 * hiding verbose legacy `ORD_...` UUIDs or raw `TT-...` strings whenever a short code is present,
 * and mapping unbackfilled `TT-07B387`/`TT-A6C06A` to `HT-07B387`/`BS-A6C06A` so prefix is always explicit.
 */
export function formatCtvRequestDisplayCode(raw = {}) {
  const shortCode = String(raw.shortCode || '').trim().toUpperCase();
  if (SHORT_CODE_RE.test(shortCode)) return shortCode;
  const reqCode = String(raw.requestCode || raw.unifiedCode || raw.code || '').trim().toUpperCase();
  if (SHORT_CODE_RE.test(reqCode)) return reqCode;
  const pfx = resolveCtvRequestShortPrefix(raw);
  const ttMatch = /^TT-([A-Z0-9-]+)$/.exec(reqCode);
  if (ttMatch) {
    return `${pfx}-${ttMatch[1]}`;
  }
  // Never let a giant ORD_ UUID overflow 2 lines on mobile
  if (!reqCode || /^ORD_[A-Z0-9-]{12,}$/.test(reqCode) || reqCode.length > 20) {
    const digits = (reqCode || String(raw.requestId || raw.id || '')).replace(/\D/g, '').slice(-4);
    if (digits) return `${pfx}${digits.padStart(4, '0')}`;
    const alnum = (reqCode || String(raw.requestId || raw.id || '')).replace(/^ORD_/i, '').replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase();
    return alnum ? `${pfx}-${alnum}` : pfx;
  }
  return reqCode;
}

/**
 * Replaces both Vietnamese human-friendly chips ({Khách sạn}, {Hạng phòng}, {Số khách}, {Ngày ở})
 * and English aliases ({hotelName}, {roomName}, {guests}, {dates}), eliminates phrase duplication
 * ("hạng hạng phòng", "phòng phòng", "khách sạn khách sạn"), and flags any unresolved `{...}` tokens.
 */
export function sanitizeAndFillCtvReplyTemplate(template, req = {}) {
  const src = String(template ?? '');
  const r = req && typeof req === 'object' ? req : {};
  const hotelVal = String(r.hotelName || r.productTitle || '').trim();
  const roomVal = String(r.roomsSummary || r.roomName || r.roomSummary || '').trim();
  const guestsVal = formatGuestsVi(r);
  const datesVal = String(r.dates || r.dateRange || formatCompactDateRange(r.checkIn, r.checkOut) || '').trim();
  const ctvVal = String(r.ctvName || '').trim();
  const priceVal = Number(r.baseCtvTotal || r.totalReceivable || r.totalVnd || 0) > 0
    ? formatVndCompact(r.baseCtvTotal || r.totalReceivable || r.totalVnd)
    : '';

  const lookup = {
    'khach san': hotelVal,
    'khach_san': hotelVal,
    hotelname: hotelVal,
    hotel: hotelVal,
    'hang phong': roomVal,
    'hang_phong': roomVal,
    roomname: roomVal,
    room: roomVal,
    'so khach': guestsVal,
    'so_khach': guestsVal,
    guests: guestsVal,
    pax: guestsVal,
    'ngay o': datesVal,
    'ngay_o': datesVal,
    dates: datesVal,
    daterange: datesVal,
    'ten ctv': ctvVal,
    'ten_ctv': ctvVal,
    ctvname: ctvVal,
    gia: priceVal,
    price: priceVal
  };

  let out = src.replace(/\{([^{}]+)\}/g, (match, rawKey) => {
    const folded = normalizeFold(rawKey).replace(/\s+/g, ' ');
    const compact = folded.replace(/\s+/g, '_');
    const val = Object.prototype.hasOwnProperty.call(lookup, folded)
      ? lookup[folded]
      : (Object.prototype.hasOwnProperty.call(lookup, compact) ? lookup[compact] : undefined);
    if (val === undefined || val === null || String(val).trim() === '') {
      return match;
    }
    return String(val).trim();
  });

  // Kill duplicate Vietnamese room/hotel words ("hạng hạng phòng", "phòng hạng phòng", "phòng phòng", etc.)
  out = out
    .replace(/\bhạng\s+hạng\s+phòng\b/gi, (m) => (m[0] === 'H' ? 'Hạng phòng' : 'hạng phòng'))
    .replace(/\b(hạng\s+phòng)\s+\1\b/gi, '$1')
    .replace(/\bphòng\s+hạng\s+phòng\b/gi, (m) => (m[0] === 'P' ? 'Phòng' : 'phòng'))
    .replace(/\bphòng\s+phòng\b/gi, (m) => (m[0] === 'P' ? 'Phòng' : 'phòng'))
    .replace(/\bkhách\s+sạn\s+khách\s+sạn\b/gi, (m) => (m[0] === 'K' ? 'Khách sạn' : 'khách sạn'))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  const unresolvedTokens = [];
  const tokenRe = /\{([^{}]+)\}/g;
  let m;
  while ((m = tokenRe.exec(out)) !== null) {
    if (!unresolvedTokens.includes(m[0])) {
      unresolvedTokens.push(m[0]);
    }
  }

  return {
    ok: unresolvedTokens.length === 0,
    text: out,
    unresolvedTokens
  };
}

/**
 * Builds complete prefill payload for OpsDetailedOrderView (`create-order`) from a CTV/Guest GIA request.
 * Supports multi-service `req.items` / `req.cartLines` as well as single-service hotel requests.
 * Leaves `unitNet: null` so OpsDetailedOrderView auto-loads NCC/allotment/NET, and NEVER auto-sends NCC email.
 */
export function buildOrderPrefillFromRequest(req = {}, actor = {}) {
  const isRetail = String(req.sourceType || '').trim().toUpperCase() === 'RETAIL';
  const nights = diffIsoNightsSafe(req.checkIn, req.checkOut);
  const roomsCount = Math.max(1, Number(req.roomsCount || req.rooms || 1) || 1);
  const totalReceivable = Math.max(
    0,
    Math.round(Number(req.baseCtvTotal || req.totalReceivable || req.totalVnd || 0) || 0)
  );
  const defaultUnitSell = totalReceivable > 0 ? Math.round(totalReceivable / Math.max(1, roomsCount * nights)) : null;

  let items = [];
  if (Array.isArray(req.items) && req.items.length > 0) {
    items = req.items.map((it) => {
      const itNights = diffIsoNightsSafe(it?.checkIn || req.checkIn, it?.checkOut || req.checkOut);
      const itRooms = Math.max(1, Number(it?.roomsCount || it?.qty || roomsCount) || 1);
      const rawLines = Array.isArray(it?.roomLines) && it.roomLines.length > 0
        ? it.roomLines.map((rl) => ({
            ...rl,
            roomName: String(rl?.roomName || it?.roomName || req.roomsSummary || req.roomName || '').trim(),
            qty: Math.max(1, Number(rl?.qty || itRooms) || 1),
            nights: Math.max(1, Number(rl?.nights || itNights) || 1),
            unitSell: rl?.unitSell !== undefined && rl?.unitSell !== null ? Number(rl.unitSell) : defaultUnitSell,
            unitNet: null
          }))
        : [{
            roomName: String(it?.roomName || it?.roomOrVariant || req.roomsSummary || req.roomName || '').trim(),
            qty: itRooms,
            nights: itNights,
            bedType: String(it?.bedType || req.bedType || 'Double'),
            unitSell: it?.unitSell !== undefined && it?.unitSell !== null
              ? Number(it.unitSell)
              : (Number(it?.totalVnd) > 0 ? Math.round(Number(it.totalVnd) / Math.max(1, itRooms * itNights)) : defaultUnitSell),
            unitNet: null
          }];
      return {
        serviceType: String(it?.serviceType || req.serviceType || 'hotel').trim().toLowerCase(),
        facilityId: String(it?.facilityId || it?.hotelId || it?.productId || req.hotelId || req.hotelPublicId || '').trim(),
        supplierCode: String(it?.supplierCode || req.supplierCode || '').trim(),
        supplierName: String(it?.supplierName || it?.hotelName || it?.productName || req.hotelName || '').trim(),
        checkIn: String(it?.checkIn || it?.useDate || req.checkIn || '').slice(0, 10),
        checkOut: String(it?.checkOut || req.checkOut || '').slice(0, 10),
        adults: Math.max(1, Number(it?.adults ?? req.adults ?? 2) || 2),
        children: Math.max(0, Number(it?.children ?? req.children ?? 0) || 0),
        roomLines: rawLines,
        surcharges: Array.isArray(it?.surcharges) ? it.surcharges : [],
        supplierNote: String(it?.supplierNote || it?.notes || '').trim(),
        expanded: true
      };
    });
  } else if (Array.isArray(req.cartLines) && req.cartLines.length > 0) {
    items = req.cartLines.map((ln) => {
      const lnSvcType = String(ln?.serviceType || 'hotel').trim().toLowerCase();
      const lnCheckIn = String(ln?.checkIn || ln?.useDate || req.checkIn || '').slice(0, 10);
      const lnCheckOut = String(ln?.checkOut || req.checkOut || '').slice(0, 10);
      const lnNights = Math.max(1, Number(ln?.nights) || diffIsoNightsSafe(lnCheckIn, lnCheckOut));
      const lnQty = Math.max(1, Number(ln?.qty || 1) || 1);
      const lnTotal = Number(ln?.totalVnd);
      const lnUnitSell = Number.isFinite(lnTotal) && lnTotal > 0
        ? Math.round(lnTotal / Math.max(1, lnQty * (lnSvcType === 'hotel' ? lnNights : 1)))
        : null;
      return {
        serviceType: lnSvcType === 'commit_voucher' || lnSvcType === 'allotment' ? 'hotel' : lnSvcType,
        facilityId: String(ln?.productId || '').trim(),
        supplierCode: String(ln?.supplierCode || '').trim(),
        supplierName: String(ln?.productName || req.hotelName || '').trim(),
        checkIn: lnCheckIn,
        checkOut: lnCheckOut,
        adults: Math.max(1, Number(req.adults || 2) || 2),
        children: Math.max(0, Number(req.children || 0) || 0),
        roomLines: [{
          roomName: String(ln?.roomOrVariant || '').trim(),
          qty: lnQty,
          nights: lnSvcType === 'hotel' ? lnNights : 1,
          bedType: 'Double',
          unitSell: lnUnitSell,
          unitNet: null
        }],
        surcharges: [],
        supplierNote: String(ln?.notes || '').trim(),
        expanded: true
      };
    });
  } else {
    items = [{
      serviceType: String(req.serviceType || 'hotel').trim().toLowerCase(),
      facilityId: String(req.hotelId || req.hotelPublicId || '').trim(),
      supplierCode: String(req.supplierCode || '').trim(),
      supplierName: String(req.hotelName || '').trim(),
      checkIn: String(req.checkIn || '').slice(0, 10),
      checkOut: String(req.checkOut || '').slice(0, 10),
      adults: Math.max(1, Number(req.adults || 2) || 2),
      children: Math.max(0, Number(req.children || 0) || 0),
      roomLines: [{
        roomName: String(req.roomsSummary || req.roomName || '').trim(),
        qty: roomsCount,
        nights,
        bedType: String(req.bedType || 'Double'),
        unitSell: defaultUnitSell,
        unitNet: null
      }],
      surcharges: [],
      supplierNote: '',
      expanded: true
    }];
  }

  return {
    orderType: 'BOOKING',
    customerMode: isRetail ? 'RETAIL' : 'CTV_AGENCY',
    customerType: isRetail ? 'RETAIL' : 'CTV',
    customerSource: 'online_web',
    fromWebRequest: true,
    sourceChannel: 'web',
    ctvUid: isRetail ? '' : String(req.ctvUid || '').trim(),
    ctvName: isRetail ? '' : String(req.ctvName || '').trim(),
    ctvEmail: isRetail ? '' : String(req.ctvEmail || '').trim(),
    ctvPhone: isRetail ? '' : String(req.ctvPhone || '').trim(),
    ctvProfileCode: isRetail ? '' : String(req.ctvProfileCode || '').trim(),
    guestRepName: String(req.guestRepName || (isRetail ? req.ctvName : '') || '').trim(),
    guestPhone: String(req.guestPhone || req.ctvPhone || '').trim(),
    sourceQuoteCode: String(req.quoteCode || req.sourceQuoteCode || '').trim().toUpperCase(),
    sourceCtvRequestId: String(req.requestId || '').trim(),
    sourceCtvShortCode: String(req.shortCode || req.displayCode || req.requestCode || '').trim().toUpperCase(),
    quotedClientSellingTotal: totalReceivable,
    internalNote: String(req.note || req.summary || '').trim(),
    salesEmail: String(req.claimedByEmail || req.assignedSalesEmail || actor?.email || '').trim().toLowerCase(),
    salesName: String(req.claimedByName || req.assignedSalesName || actor?.name || '').trim(),
    adults: Math.max(1, Number(req.adults || 2) || 2),
    children: Math.max(0, Number(req.children || 0) || 0),
    autoSendSupplierEmail: false,
    items
  };
}

/**
 * Builds pre-filled M01 inline booking draft from a CTV GIA request.
 * IMPORTANT (M04.2): orderCode stays '' until Sales clicks Save -> backend allocates TIMESBK atomically!
 */
export function buildInlineBookingDraftFromRequest(req = {}, actor = {}) {
  const nights = diffIsoNightsSafe(req.checkIn, req.checkOut);
  const roomsCount = Math.max(1, Number(req.roomsCount || req.rooms || 1) || 1);
  const totalReceivable = Math.max(
    0,
    Math.round(Number(req.baseCtvTotal || req.totalReceivable || req.totalVnd || 0) || 0)
  );
  const unitSell = totalReceivable > 0 ? Math.round(totalReceivable / Math.max(1, roomsCount * nights)) : 0;
  const items = Array.isArray(req.items) && req.items.length > 0
    ? req.items
    : [{
        itemId: '',
        serviceType: req.serviceType || 'hotel',
        supplierCode: req.supplierCode || '',
        supplierName: req.hotelName || 'Khách sạn',
        title: req.hotelName || 'Dịch vụ từ yêu cầu CTV',
        checkIn: req.checkIn || '',
        checkOut: req.checkOut || '',
        nights,
        roomsCount,
        adults: Math.max(1, Number(req.adults || 2) || 2),
        children: Math.max(0, Number(req.children || 0) || 0),
        roomLines: [{
          roomName: req.roomsSummary || req.roomName || '',
          qty: roomsCount,
          nights,
          bedType: req.bedType || 'Double',
          unitSell,
          unitNet: null,
          netStatus: 'missing'
        }],
        surcharges: [],
        supplierNote: req.note || req.summary || ''
      }];

  return {
    orderCode: req.linkedOrderCode || '',
    sourceCtvRequestId: req.requestId || '',
    sourceCtvShortCode: req.shortCode || req.displayCode || req.requestCode || '',
    customerType: 'CTV',
    ctvUid: req.ctvUid || '',
    ctvName: req.ctvName || '',
    ctvEmail: req.ctvEmail || '',
    ctvPhone: req.ctvPhone || '',
    guestRepName: req.guestRepName || req.ctvName || '',
    guestPhone: req.guestPhone || req.ctvPhone || '',
    salesEmail: req.claimedByEmail || req.assignedSalesEmail || actor?.email || '',
    salesName: req.claimedByName || req.assignedSalesName || actor?.name || '',
    branch: actor?.branch || 'Đà Nẵng',
    checkIn: req.checkIn || '',
    checkOut: req.checkOut || '',
    totalReceivable,
    actualReceived: 0,
    totalNet: null,
    orderProfit: null,
    hasCompleteNet: false,
    internalNote: req.note || req.summary || '',
    accountingNote: '',
    items
  };
}

/**
 * Canonical classifier (retains export compatibility while M04.1 maps urgent_support into HT group).
 */
export function classifyCtvRequestType(raw = {}) {
  const explicit = String(raw.requestType || raw.type || '').trim().toLowerCase();
  if (explicit === 'urgent_support' || explicit === 'urgent') {
    return CTV_REQUEST_TYPES.URGENT_SUPPORT;
  }
  if (explicit === 'feedback_support' || explicit === 'support_feedback') {
    return CTV_REQUEST_TYPES.FEEDBACK_SUPPORT;
  }
  if (explicit === 'booking_inquiry' || explicit === 'quote_booking' || explicit === 'booking_request' || explicit === 'room_inquiry') {
    return CTV_REQUEST_TYPES.BOOKING_INQUIRY;
  }
  const pfx = resolveCtvRequestShortPrefix(raw);
  if (pfx === 'GIA') return CTV_REQUEST_TYPES.BOOKING_INQUIRY;
  const prio = String(raw.priority || raw.urgency || '').trim().toLowerCase();
  const tid = String(raw.typeId || raw.topic || raw.supportType || '').trim().toLowerCase();
  if (prio === 'urgent' || prio === 'high' || /(?:urgent|checkin|emergency|gap)/i.test(tid)) {
    return CTV_REQUEST_TYPES.URGENT_SUPPORT;
  }
  return CTV_REQUEST_TYPES.FEEDBACK_SUPPORT;
}

export function normalizeCtvRequestItem(raw = {}, nowMs = Date.now()) {
  const reqId = String(raw.requestId || raw.id || '').trim();
  const shortPrefix = resolveCtvRequestShortPrefix(raw);
  const shortCode = SHORT_CODE_RE.test(String(raw.shortCode || '').trim().toUpperCase())
    ? String(raw.shortCode).trim().toUpperCase()
    : (SHORT_CODE_RE.test(String(raw.requestCode || '').trim().toUpperCase())
      ? String(raw.requestCode).trim().toUpperCase()
      : '');
  const displayCode = formatCtvRequestDisplayCode({ ...raw, shortCode, shortPrefix });
  const reqCode = shortCode || String(raw.requestCode || raw.unifiedCode || raw.code || displayCode || reqId).trim().toUpperCase();
  const legacyId = String(raw.legacyId || raw.legacyRequestId || raw.legacyCode || reqId).trim();
  const requestType = classifyCtvRequestType(raw);
  const isSupportFeedback = shortPrefix !== 'GIA';
  const kindRaw = String(raw.requestKind || raw.intent || '').trim().toUpperCase();
  const requestKind = isSupportFeedback
    ? 'SUPPORT_FEEDBACK'
    : (kindRaw === 'ROOM_INQUIRY' ? 'ROOM_INQUIRY' : 'CONFIRM_BOOKING');
  const linkedOrderCode = String(raw.linkedOrderCode || raw.linkedOpsOrderCode || '').trim().toUpperCase();
  const relatedOrderCode = String(raw.relatedOrderCode || raw.orderCode || linkedOrderCode || '').trim().toUpperCase();
  const claimedByEmail = String(raw.claimedByEmail || raw.claimedBySalesEmail || '').trim().toLowerCase();
  const claimedByName = String(raw.claimedByName || raw.claimedBySalesName || '').trim();
  const assignedOwnerEmail = String(raw.assignedOwnerEmail || raw.ownerEmail || '').trim().toLowerCase();
  const assignedSalesEmail = String(raw.assignedSalesEmail || raw.salesEmail || assignedOwnerEmail || '').trim().toLowerCase();
  const assignedSalesName = String(raw.assignedSalesName || raw.ownerLabel || '').trim();
  const supportStatus = String(raw.supportStatus || raw.ticketStatus || '').trim().toLowerCase();
  const statusText = String(
    raw.statusLabel
    || raw.status
    || (isSupportFeedback ? 'Mới nhận' : (requestKind === 'ROOM_INQUIRY' ? 'Chờ kiểm phòng' : 'Mới nhận'))
  ).trim();
  const createdAt = String(raw.createdAt || '').trim();
  const publicReplies = Array.isArray(raw.publicReplies) ? raw.publicReplies : [];
  const isResolved = Boolean(
    raw.isResolved === true
    || raw.markedDone === true
    || supportStatus === 'resolved'
    || (!isSupportFeedback && Boolean(linkedOrderCode))
    || /đã xong|hoàn tất|hoàn thành|đã xử lý|đã tạo đơn|đã tạo booking|đã hủy|resolved|done|closed|cancelled/i.test(statusText)
  );
  const isClaimed = Boolean(claimedByEmail || linkedOrderCode || isResolved);
  const isInProgress = !isResolved && Boolean(
    claimedByEmail
    || publicReplies.length > 0
    || /đang xử lý|in_progress|processing/i.test(statusText)
    || supportStatus === 'in_progress'
    || supportStatus === 'processing'
    || String(raw.lastRespondedAt || '').trim()
  );
  const isPendingUnclaimed = !isResolved && !isInProgress && !claimedByEmail;
  const isUnassigned = Boolean(!claimedByEmail && !assignedSalesEmail && !assignedOwnerEmail);
  const rawSourceType = String(raw.sourceType || raw.requestSourceType || '').trim().toUpperCase();
  const sourceType = (rawSourceType === 'RETAIL' || rawSourceType === 'KHACH_LE' || rawSourceType === 'GUEST')
    ? 'RETAIL'
    : (rawSourceType === 'CTV'
      ? 'CTV'
      : ((raw.ctvUid || raw.ctvId || raw.ctvProfileCode || raw.ctvCode)
        ? 'CTV'
        : ((raw.isRetail === true || raw.publicTrackTokenHash) ? 'RETAIL' : 'CTV')));
  const sourceLabel = sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV';
  const customerConfirmedAt = String(raw.customerConfirmedAt || '').trim();
  const isCustomerConfirmed = !isResolved && !linkedOrderCode && Boolean(
    customerConfirmedAt
    || raw.customerConfirmed === true
    || /khach da chot|customer_confirmed/i.test(normalizeFold(statusText))
  );
  const confirmNote = String(raw.confirmNote || '').trim();
  const rawDeliveryLog = raw.deliveryLog || raw.notificationDeliveryLog || null;
  const deliveryLog = Array.isArray(rawDeliveryLog)
    ? (rawDeliveryLog.length ? rawDeliveryLog[rawDeliveryLog.length - 1] : null)
    : (rawDeliveryLog && typeof rawDeliveryLog === 'object' ? rawDeliveryLog : null);

  // Overdue 30m is ALWAYS computed from real CTV send time `createdAt` (NEVER claim time) while unclaimed/pending
  let isOverdue30m = false;
  if (isPendingUnclaimed) {
    if (createdAt) {
      const createdMs = Date.parse(createdAt);
      if (Number.isFinite(createdMs)) {
        isOverdue30m = (nowMs - createdMs) >= 30 * 60_000;
      } else if (raw.isOverdue30m === true || raw.overdue30m === true) {
        isOverdue30m = true;
      }
    } else if (raw.isOverdue30m === true || raw.overdue30m === true || Number(raw.overdueMinutes) >= 30) {
      isOverdue30m = true;
    }
  }

  const roomsCount = Math.max(1, Number(raw.roomsCount || raw.rooms || 1) || 1);
  const adults = Math.max(0, Number(raw.adults ?? 0) || 0);
  const children = Math.max(0, Number(raw.children ?? 0) || 0);
  const paxSummary = String(raw.paxSummary || '').trim() || (
    adults > 0 ? `${adults} người lớn${children > 0 ? `, ${children} trẻ em` : ''}` : ''
  );

  const rawChannel = String(raw.channel || raw.sourceChannel || 'Web').trim();
  const isWebChannel = isWebChannelValue(raw.channel, raw.sourceChannel);
  const appliedVoucherCode = String(
    raw.appliedVoucherCode || raw.ctvAppliedVoucherCode || raw.voucherCode || ''
  ).trim().toUpperCase();
  const appliedVoucherTitle = String(raw.appliedVoucherTitle || raw.voucherTitle || '').trim();
  const appliedVoucherValueVnd = Math.max(
    0,
    Math.round(Number(raw.appliedVoucherValueVnd ?? raw.voucherDiscountVnd ?? 0) || 0)
  );
  const directRedeemPoints = Math.max(0, Math.round(Number(raw.directRedeemPoints || 0) || 0));
  const directRedeemValueVnd = Math.max(
    0,
    Math.round(Number(raw.directRedeemValueVnd ?? (directRedeemPoints * 1000)) || 0)
  );

  return {
    ...raw,
    requestId: reqId,
    shortCode,
    shortPrefix,
    displayCode,
    requestCode: reqCode,
    legacyId,
    codeKind: shortPrefix === 'GIA' ? 'YC' : 'TT',
    requestType,
    isSupportFeedback,
    requestCategory: shortPrefix === 'GIA' ? 'BOOKING' : 'SUPPORT',
    requestKind,
    sourceType,
    sourceLabel,
    isCustomerConfirmed,
    customerConfirmedAt,
    confirmNote,
    deliveryLog,
    notificationDeliveryLog: Array.isArray(rawDeliveryLog) ? rawDeliveryLog : (deliveryLog ? [deliveryLog] : []),
    priority: String(raw.priority || (requestType === CTV_REQUEST_TYPES.URGENT_SUPPORT ? 'urgent' : 'normal')).trim().toLowerCase(),
    channel: rawChannel,
    isWebChannel,
    appliedVoucherCode,
    appliedVoucherTitle,
    appliedVoucherValueVnd,
    directRedeemPoints,
    directRedeemValueVnd,
    status: statusText,
    supportStatus,
    isResolved,
    isClaimed,
    isInProgress,
    isPendingUnclaimed,
    isUnassigned,
    // T31-3 (v6.11.41): Cần xử lý CHỈ chứa yêu cầu chưa ai nhận (!isResolved && !isInProgress && !claimedByEmail)
    isActionable: isPendingUnclaimed,
    isOverdue30m,
    supportTypeLabel: String(raw.supportTypeLabel || raw.typeLabel || raw.topicLabel || raw.subject || raw.title || '').trim(),
    ownerTeam: String(raw.ownerTeam || '').trim(),
    ownerLabel: String(raw.ownerLabel || '').trim(),
    assignedOwnerEmail,
    assignedSalesEmail,
    assignedSalesName,
    claimedByEmail,
    claimedBySalesEmail: claimedByEmail,
    claimedByName,
    claimedBySalesName: claimedByName,
    claimedAt: String(raw.claimedAt || '').trim(),
    publicReplies,
    internalNotes: Array.isArray(raw.internalNotes) ? raw.internalNotes : [],
    quoteCode: String(raw.quoteCode || raw.sourceQuoteCode || '').trim().toUpperCase(),
    linkedOrderCode,
    linkedOpsOrderCode: linkedOrderCode,
    relatedOrderCode,
    hotelName: String(
      raw.hotelName
      || raw.title
      || raw.productName
      || raw.serviceName
      || raw.subject
      || CTV_SHORT_PREFIX_LABELS[shortPrefix]
      || 'Yêu cầu CTV'
    ).trim(),
    guestRepName: String(raw.guestRepName || raw.guestName || raw.customerName || '').trim(),
    ctvName: String(raw.ctvName || raw.senderName || raw.userName || '').trim(),
    ctvProfileCode: String(raw.ctvProfileCode || raw.profileCode || '').trim(),
    ctvPhone: String(raw.ctvPhone || raw.phone || '').trim(),
    checkIn: String(raw.checkIn || raw.fromDate || '').slice(0, 10),
    checkOut: String(raw.checkOut || raw.toDate || '').slice(0, 10),
    roomsCount,
    adults,
    children,
    roomsSummary: String(raw.roomsSummary || raw.roomSummary || raw.roomName || '').trim(),
    paxSummary,
    note: String(raw.note || raw.notes || raw.message || raw.summary || raw.content || raw.customerNote || '').trim(),
    availabilityOutcome: String(raw.availabilityOutcome || '').trim().toLowerCase(),
    inquiryResult: String(raw.inquiryResult || '').trim().toUpperCase(),
    createdAt
  };
}

function dedupeNormalizedCtvRequests(rawList = [], nowMs = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const raw of (Array.isArray(rawList) ? rawList : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw?.shortPrefix && typeof raw?.isPendingUnclaimed === 'boolean'
      ? raw
      : normalizeCtvRequestItem(raw, nowMs);
    const dedupeKey = String(item.requestId || item.legacyId || item.shortCode || item.requestCode || '').trim().toLowerCase();
    if (dedupeKey && seen.has(dedupeKey)) continue;
    if (dedupeKey) seen.add(dedupeKey);
    out.push(item);
  }
  return out;
}

export function computeCtvRequestTypeCounts(items = [], serverCounts = null, nowMs = Date.now()) {
  const list = dedupeNormalizedCtvRequests(items, nowMs);
  let bookingCount = 0;
  let urgentCount = 0;
  let feedbackCount = 0;
  let giaCount = 0;
  let htCount = 0;
  let bsCount = 0;
  let pendingLocal = 0;
  let inProgressLocal = 0;
  let doneLocal = 0;
  let unassignedLocal = 0;
  let overdueLocal = 0;

  for (const item of list) {
    if (item.requestType === CTV_REQUEST_TYPES.URGENT_SUPPORT) urgentCount += 1;
    else if (item.requestType === CTV_REQUEST_TYPES.FEEDBACK_SUPPORT) feedbackCount += 1;
    else bookingCount += 1;

    if (item.shortPrefix === 'BS') bsCount += 1;
    else if (item.shortPrefix === 'HT') htCount += 1;
    else giaCount += 1;

    if (item.isResolved) doneLocal += 1;
    else if (item.isInProgress) inProgressLocal += 1;
    else pendingLocal += 1;

    if (!item.isResolved && !item.isClaimed && !item.assignedSalesEmail) unassignedLocal += 1;
    if (item.isOverdue30m) overdueLocal += 1;
  }

  const all = bookingCount + urgentCount + feedbackCount;
  // T31-3 (v6.11.41): Cần xử lý (actionableCount) CHỈ đếm đúng nhóm pendingLocal (chưa ai nhận), KHÔNG gom Đang xử lý!
  const actionableLocal = pendingLocal;
  const sc = serverCounts && typeof serverCounts === 'object' ? serverCounts : null;
  return {
    all,
    GIA: giaCount,
    HT: htCount,
    BS: bsCount,
    booking_inquiry: bookingCount,
    urgent_support: urgentCount,
    feedback_support: feedbackCount,
    pendingCount: pendingLocal,
    inProgressCount: inProgressLocal,
    doneCount: doneLocal,
    actionableCount: Number.isFinite(Number(sc?.actionableCount)) ? Math.max(0, Number(sc.actionableCount)) : actionableLocal,
    unassignedCount: Number.isFinite(Number(sc?.unassignedCount)) ? Math.max(0, Number(sc.unassignedCount)) : unassignedLocal,
    overdue30mCount: overdueLocal,
    totalCount: Number.isFinite(Number(sc?.totalCount)) ? Math.max(0, Number(sc.totalCount)) : all
  };
}

function getAssigneeDisplayForActor(req, actor = {}) {
  const myEmail = String(actor?.email || '').trim().toLowerCase();
  const claimer = String(req.claimedByEmail || '').trim().toLowerCase();
  const assigned = String(req.assignedSalesEmail || req.assignedOwnerEmail || '').trim().toLowerCase();
  if (myEmail && (claimer === myEmail || (assigned === myEmail && req.isClaimed))) {
    return 'Bạn phụ trách';
  }
  if (req.claimedByName) return req.claimedByName;
  if (req.assignedSalesName) return req.assignedSalesName;
  if (req.ownerLabel && !/quản trị web|it|sản phẩm/i.test(req.ownerLabel)) return req.ownerLabel;
  if (req.claimedByEmail) return req.claimedByEmail;
  if (req.assignedSalesEmail) return req.assignedSalesEmail;
  return 'Chờ phân công';
}

function getStatusBadgeMeta(req) {
  if (req.isResolved) {
    return { label: 'Đã xong', cls: 'is-done' };
  }
  if (req.isCustomerConfirmed && !req.linkedOrderCode) {
    return { label: 'Khách đã chốt — chờ Sales xử lý', cls: 'is-confirmed', customerConfirmed: true };
  }
  if (req.isOverdue30m && req.isPendingUnclaimed) {
    return { label: 'Quá 30 phút', cls: 'is-overdue', overdue: true };
  }
  if (req.isInProgress || req.isClaimed) {
    return { label: 'Đang xử lý', cls: 'is-progress' };
  }
  return { label: 'Chờ xử lý', cls: 'is-pending' };
}

function formatDeliveryChannelStatus(channel, entry) {
  if (!entry || typeof entry !== 'object') return { text: 'Chưa rõ', cls: 'is-skip' };
  const st = String(entry.status || entry.reason || '').trim().toLowerCase();
  if (entry.sent === true || entry.ok === true || entry.written === true || Number(entry.sentCount || 0) > 0 || st === 'sent' || st === 'written' || st === 'ok') {
    return { text: channel === 'bell' ? 'Đã bật' : 'Đã gửi', cls: 'is-ok' };
  }
  if (entry.skipped === true || st.includes('skip') || st.includes('pilot') || st.includes('not_configured') || st.includes('no_device') || st.includes('no_mailbox') || st.includes('kill_switch')) {
    if (st.includes('pilot')) return { text: 'Chặn Pilot', cls: 'is-skip' };
    if (st.includes('not_configured') || st.includes('vapid')) return { text: 'Chờ VAPID', cls: 'is-skip' };
    if (st.includes('no_device')) return { text: 'Chưa bật Push', cls: 'is-skip' };
    if (st.includes('no_mailbox')) return { text: 'Thiếu hộp thư', cls: 'is-skip' };
    return { text: 'Bỏ qua', cls: 'is-skip' };
  }
  if (entry.error || st.includes('fail') || st.includes('err')) {
    return { text: 'Lỗi gửi', cls: 'is-err' };
  }
  return { text: st ? st.slice(0, 24) : 'Chờ xử lý', cls: 'is-skip' };
}

function buildDeliveryLogStrip(doc, req) {
  const log = req?.deliveryLog;
  if (!log || typeof log !== 'object') return null;
  const emailInfo = log.email || log.emailDelivery || null;
  const bellInfo = log.bell || log.bellDelivery || null;
  const pushInfo = log.webPush || log.push || log.pushDelivery || null;
  if (!emailInfo && !bellInfo && !pushInfo) return null;

  const strip = el(doc, 'div', 'tt-ctvr-delivery-strip');
  strip.setAttribute('data-ctv-delivery-log', '1');
  strip.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Trạng thái 3 kênh:'));

  const defs = [
    { key: 'email', label: 'Email', info: emailInfo },
    { key: 'bell', label: 'Chuông', info: bellInfo },
    { key: 'push', label: 'Push', info: pushInfo }
  ];
  for (const d of defs) {
    const meta = formatDeliveryChannelStatus(d.key, d.info);
    const chip = el(doc, 'span', `tt-ctvr-delivery-chip ${meta.cls}`, `${d.label}: ${meta.text}`);
    chip.setAttribute('data-delivery-channel', d.key);
    strip.appendChild(chip);
  }
  return strip;
}

function isCustomerSideReply(rep) {
  if (!rep || typeof rep !== 'object') return false;
  const role = String(rep.authorRole || rep.senderType || rep.senderRole || rep.role || '').trim().toLowerCase();
  if (role === 'guest' || role === 'ctv' || role === 'customer' || role === 'retail' || role === 'client') return true;
  return String(rep.direction || '').trim().toLowerCase() === 'inbound';
}

function ensureCtvRequestsStyles(doc) {
  if (!doc || !doc.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.tt-ctvr-root { display: flex; flex-direction: column; gap: 14px; color: #111827; font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif; }
.tt-ctvr-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.tt-ctvr-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.tt-ctvr-header-left { display: flex; align-items: center; gap: 10px; }
.tt-ctvr-back-btn { width: 34px; height: 34px; border-radius: 999px; border: 1px solid #E5E7EB; background: #FFFFFF; color: #1B4332; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }
.tt-ctvr-back-btn:hover { background: #EDF6F0; }
.tt-ctvr-page-title { margin: 0; font-size: 20px; font-weight: 800; color: #1B4332; line-height: 1.2; }
.tt-ctvr-count-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 26px; padding: 0 8px; border-radius: 999px; background: #E6F4EA; color: #1B4332; font-size: 13px; font-weight: 800; }
.tt-ctvr-header-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tt-ctvr-overdue-bar { display: inline-flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 14px; border-radius: 12px; background: #FEF2F2; border: 1px solid #FECACA; color: #B91C1C; font-size: 13px; font-weight: 700; }
.tt-ctvr-overdue-bar[hidden] { display: none; }
.tt-ctvr-overdue-left { display: inline-flex; align-items: center; gap: 7px; }
.tt-ctvr-overdue-filter-btn { background: transparent; border: 0; color: #9F1239; font-size: 13px; font-weight: 800; cursor: pointer; padding: 2px 6px; border-radius: 6px; text-decoration: underline; }
.tt-ctvr-overdue-filter-btn.is-active { background: #9F1239; color: #FFFFFF; text-decoration: none; }
.tt-ctvr-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-ctvr-status-tabs { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tt-ctvr-status-tab { padding: 8px 14px; border-radius: 999px; border: 1px solid #E5E7EB; background: #FFFFFF; color: #374151; font-size: 13.5px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; transition: background .12s, color .12s, border-color .12s; }
.tt-ctvr-status-tab:hover { border-color: #1B4332; color: #1B4332; }
.tt-ctvr-status-tab.is-active { background: #1B4332; border-color: #1B4332; color: #FFFFFF; }
.tt-ctvr-search-row { display: flex; align-items: center; gap: 8px; flex: 1 1 280px; justify-content: flex-end; }
.tt-ctvr-search-wrap { position: relative; flex: 1 1 220px; max-width: 340px; }
.tt-ctvr-search-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: #6B7280; pointer-events: none; display: inline-flex; }
.tt-ctvr-search { width: 100%; height: 38px; padding: 0 12px 0 34px; border: 1px solid #D1D5DB; border-radius: 10px; font-size: 13.5px; color: #111827; background: #FFFFFF; box-sizing: border-box; }
.tt-ctvr-filter-panel { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px; background: #F8FAF9; border: 1px solid #E5E7EB; border-radius: 12px; }
.tt-ctvr-filter-panel[hidden] { display: none; }
.tt-ctvr-select { height: 36px; padding: 0 28px 0 12px; border: 1px solid #D1D5DB; border-radius: 10px; font-size: 13px; font-weight: 600; color: #1F2937; background: #FFFFFF; cursor: pointer; }
.tt-ctvr-surface { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 16px; overflow: hidden; }
.tt-ctvr-head-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) 150px 140px 124px 204px; gap: 12px; padding: 11px 16px; font-size: 12px; font-weight: 700; color: #1B4332; background: #EDF6F0; border-bottom: 1px solid #DCECE2; }
.tt-ctvr-list { display: flex; flex-direction: column; }
.tt-ctvr-item-wrap { border-bottom: 1px solid #F1F5F9; background: #FFFFFF; }
.tt-ctvr-item-wrap:last-child { border-bottom: 0; }
.tt-ctvr-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) 150px 140px 124px 204px; gap: 12px; align-items: center; padding: 14px 16px; }
.tt-ctvr-col-req { display: flex; flex-direction: column; gap: 3px; }
.tt-ctvr-code { font-size: 14px; font-weight: 800; color: #1B4332; letter-spacing: 0.01em; }
.tt-ctvr-group-sub { font-size: 12px; color: #6B7280; font-weight: 600; }
.tt-ctvr-col-content { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.tt-ctvr-row-title { margin: 0; font-size: 14.5px; font-weight: 700; color: #111827; line-height: 1.35; }
.tt-ctvr-row-sub { font-size: 12.5px; color: #6B7280; line-height: 1.4; }
.tt-ctvr-col-time { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: #4B5563; font-weight: 600; }
.tt-ctvr-col-owner { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: #1F2937; }
.tt-ctvr-col-owner.is-self { color: #1B4332; font-weight: 700; }
.tt-ctvr-col-status { display: flex; align-items: center; gap: 8px; }
.tt-ctvr-status-pill { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
.tt-ctvr-status-pill.is-overdue { background: #FEF2F2; color: #B91C1C; }
.tt-ctvr-status-pill.is-progress { background: #E6F4EA; color: #1B4332; }
.tt-ctvr-status-pill.is-pending { background: #FEF3C7; color: #92400E; }
.tt-ctvr-status-pill.is-confirmed { background: #DBEAFE; color: #1E40AF; border: 1px solid #93C5FD; white-space: normal; line-height: 1.25; }
.tt-ctvr-status-pill.is-done { background: #F3F4F6; color: #374151; }
.tt-ctvr-code-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tt-ctvr-source-badge { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 800; line-height: 1.3; letter-spacing: 0.01em; }
.tt-ctvr-source-badge.is-ctv { background: #EDF6F0; color: #1B4332; border: 1px solid #C5DFCE; }
.tt-ctvr-source-badge.is-retail { background: #FEF3C7; color: #92400E; border: 1px solid #FCD34D; }
.tt-ctvr-confirmed-banner { padding: 8px 12px; border-radius: 10px; background: #EFF6FF; border: 1px solid #BFDBFE; color: #1E3A8A; font-size: 12.5px; font-weight: 700; line-height: 1.4; }
.tt-ctvr-delivery-strip { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 10px; border-radius: 10px; background: #F8FAFC; border: 1px solid #E2E8F0; font-size: 11.5px; }
.tt-ctvr-delivery-chip { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
.tt-ctvr-delivery-chip.is-ok { background: #DCFCE7; color: #166534; }
.tt-ctvr-delivery-chip.is-skip { background: #F1F5F9; color: #475569; }
.tt-ctvr-delivery-chip.is-err { background: #FEE2E2; color: #991B1B; }
.tt-ctvr-col-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: nowrap; }
.tt-ctvr-mobile-close { display: none; border: 0; background: transparent; color: #9F1239; font-size: 20px; font-weight: 800; cursor: pointer; padding: 2px 6px; line-height: 1; }
.tt-ctvr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 6px 13px; border-radius: 10px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #1F2937; font-size: 13px; font-weight: 700; cursor: pointer; transition: background .12s, border-color .12s; white-space: nowrap; }
.tt-ctvr-btn:hover:not(:disabled) { background: #F9FAFB; border-color: #9CA3AF; }
.tt-ctvr-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.tt-ctvr-btn-primary { background: #1B4332; border-color: #1B4332; color: #FFFFFF; }
.tt-ctvr-btn-primary:hover:not(:disabled) { background: #143326; border-color: #143326; }
.tt-ctvr-btn-burgundy { background: #FFFFFF; border-color: #E5E7EB; color: #9F1239; }
.tt-ctvr-btn-burgundy:hover:not(:disabled) { background: #FFF1F2; border-color: #FECDD3; }
.tt-ctvr-btn-ghost { background: transparent; border: 0; padding: 6px 8px; color: #374151; font-size: 13px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.tt-ctvr-btn-ghost:hover { color: #1B4332; }
.tt-ctvr-btn-link { background: transparent; border: 0; padding: 4px 2px; color: #9F1239; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-ctvr-expand-detail { padding: 14px 18px 16px; background: #F8FAF9; border-top: 1px solid #E5ECE8; display: flex; flex-direction: column; gap: 10px; }
.tt-ctvr-inline-panel { padding: 16px 18px 18px; background: #FAFCFB; border-top: 1px solid #DCECE2; display: grid; grid-template-columns: minmax(240px, 32%) minmax(0, 1fr); gap: 18px; align-items: start; }
.tt-ctvr-quote-card { background: #EDF6F0; border: 1px solid #D5E8DC; border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.tt-ctvr-quote-title { font-size: 12px; font-weight: 800; color: #1B4332; text-transform: uppercase; letter-spacing: 0.03em; }
.tt-ctvr-quote-body { font-size: 13.5px; color: #1F2937; line-height: 1.5; white-space: pre-wrap; }
.tt-ctvr-composer-col { display: flex; flex-direction: column; gap: 12px; }
.tt-ctvr-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-ctvr-section-lbl { font-size: 13px; font-weight: 800; color: #1F2937; }
.tt-ctvr-tpl-btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-ctvr-tpl-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 13px; border-radius: 10px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #1F2937; font-size: 13px; font-weight: 700; cursor: pointer; }
.tt-ctvr-tpl-btn.is-active { background: #EDF6F0; border-color: #1B4332; color: #1B4332; }
.tt-ctvr-var-chips { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-ctvr-var-chip { padding: 6px 12px; border-radius: 999px; border: 1px solid #C5DFCE; background: #EDF6F0; color: #1B4332; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.tt-ctvr-var-chip:hover { background: #DCECE2; }
.tt-ctvr-textarea { width: 100%; min-height: 86px; padding: 10px 12px; border: 1px solid #D1D5DB; border-radius: 10px; font-size: 13.5px; line-height: 1.5; color: #111827; background: #FFFFFF; resize: vertical; box-sizing: border-box; font-family: inherit; }
.tt-ctvr-textarea:focus { outline: none; border-color: #1B4332; box-shadow: 0 0 0 2px rgba(27,67,50,.12); }
.tt-ctvr-composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-ctvr-composer-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-ctvr-internal-box { padding: 10px 12px; background: #FEF9E7; border: 1px solid #F6E09E; border-radius: 10px; display: flex; flex-direction: column; gap: 6px; }
.tt-ctvr-internal-title { font-size: 12.5px; font-weight: 700; color: #92400E; }
.tt-ctvr-tpl-editor-card { padding: 16px 18px; background: #FFFFFF; border: 1px solid #C5DFCE; border-radius: 14px; display: flex; flex-direction: column; gap: 12px; }
.tt-ctvr-booking-inline-host { padding: 16px 18px; background: #F9FAFB; border-top: 2px solid #1B4332; display: flex; flex-direction: column; gap: 12px; }
.tt-ctvr-booking-inline-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.tt-ctvr-chat { display: flex; flex-direction: column; gap: 8px; }
.tt-ctvr-bubble { padding: 8px 12px; border-radius: 10px; font-size: 13px; line-height: 1.45; }
.tt-ctvr-bubble.is-ctv { background: #FFFFFF; border: 1px solid #E5E7EB; color: #111827; }
.tt-ctvr-bubble.is-staff { background: #E6F4EA; border: 1px solid #C5DFCE; color: #143326; }
.tt-ctvr-bubble-head { display: flex; justify-content: space-between; gap: 10px; font-size: 11.5px; font-weight: 700; margin-bottom: 3px; opacity: 0.8; }
.tt-ctvr-voucher-ro-wrap { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.tt-ctvr-voucher-ro { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 4px 10px; border-radius: 999px; background: #ECFDF5; border: 1px solid #A7F3D0; color: #065F46; font-size: 12px; font-weight: 700; width: fit-content; }
.tt-ctvr-voucher-ro.is-outside { background: #F3F4F6; border-color: #E5E7EB; color: #4B5563; font-weight: 600; }
.tt-ctvr-help-btn { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 999px; border: 1px solid #94A3B8; background: #FFFFFF; color: #1E293B; font-size: 11px; font-weight: 800; cursor: pointer; padding: 0; line-height: 1; }
.tt-ctvr-help-pop { padding: 8px 10px; border-radius: 8px; border: 1px solid #CBD5E1; background: #FFFDF9; color: #334155; font-size: 12px; line-height: 1.45; max-width: 420px; }
.tt-ctvr-help-pop[hidden] { display: none; }
.tt-ctvr-empty { padding: 28px 18px; text-align: center; color: #6B7280; font-size: 14px; }
.tt-ctvr-error { color: #B91C1C; font-size: 12.5px; font-weight: 700; }
.tt-ctvr-foot { display: flex; align-items: center; justify-content: space-between; padding: 11px 16px; border-top: 1px solid #F1F5F9; font-size: 12.5px; color: #6B7280; background: #FAFAFB; }
.tt-ctvr-detail-wrap { display: flex; flex-direction: column; gap: 14px; }
.tt-ctvr-panel { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
.tt-ctvr-info-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 14px; }
.tt-ctvr-info-cell { display: flex; flex-direction: column; gap: 2px; }
.tt-ctvr-info-lbl { font-size: 12px; color: #6B7280; }
.tt-ctvr-info-val { font-size: 13.5px; font-weight: 700; color: #111827; }
@media (max-width: 860px) {
  .tt-ctvr-head-row { display: none; }
  .tt-ctvr-row { grid-template-columns: 1fr; gap: 8px; padding: 14px; }
  .tt-ctvr-col-actions { justify-content: space-between; }
  .tt-ctvr-inline-panel { grid-template-columns: 1fr; gap: 12px; padding: 14px; }
  .tt-ctvr-overdue-bar { width: 100%; box-sizing: border-box; }
  .tt-ctvr-mobile-close { display: inline-flex; }
  .tt-ctvr-info-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
  doc.head.appendChild(style);
}

/**
 * Mounts the Thẻ 31 M04.2 + M04.3 CTV Requests workspace inside `hostEl`.
 */
export function renderOpsCtvRequestsView(hostEl, options = {}) {
  const doc = options.doc || hostEl?.ownerDocument || document;
  ensureCtvRequestsStyles(doc);

  let destroyed = false;
  const busyReqIds = new Set();
  const replyingReqIds = new Set();
  let inlineBookingEditorHandle = null;
  let mountedBookingRowId = '';
  let mountedBookingHostEl = null;

  const loadInlineEditor = typeof options.loadInlineEditor === 'function'
    ? options.loadInlineEditor
    : () => import('./OpsOrderDetailInlineEditor.js');

  let props = {
    client: options.client || null,
    actor: options.actor || {},
    roleFlags: options.roleFlags || {},
    staffList: Array.isArray(options.staffList) ? options.staffList : [],
    nowMs: Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now(),
    requests: [],
    counts: options.counts || null,
    loading: Boolean(options.loading),
    error: String(options.error || ''),
    statusFilter: normalizeStatusTab(options.statusFilter || 'actionable'),
    groupFilter: String(options.groupFilter || 'all').toUpperCase(),
    assigneeFilter: String(options.assigneeFilter || 'all'),
    searchQuery: String(options.searchQuery || ''),
    onBack: typeof options.onBack === 'function' ? options.onBack : null,
    onToast: options.onToast || (() => {}),
    onOpenOrderDetail: options.onOpenOrderDetail || options.ctx?.onOpenOrderDetail || null,
    onOpenDetailedOrder: options.onOpenDetailedOrder || options.ctx?.onOpenDetailedOrder || null,
    onOpenEmailPreview: options.onOpenEmailPreview || null,
    onCtvRequestConverted: options.onCtvRequestConverted || null,
    onReload: options.onReload || null,
    onSyncCounts: options.onSyncCounts || null,
    onSearchChange: options.onSearchChange || null,
    onStatusFilterChange: options.onStatusFilterChange || null,
    onCategoryFilterChange: options.onCategoryFilterChange || null
  };
  props.requests = Array.isArray(options.requests)
    ? dedupeNormalizedCtvRequests(options.requests, props.nowMs)
    : [];

  // UI state
  let viewMode = options.initialRequestId ? 'detail' : 'list';
  let activeDetailId = String(options.initialRequestId || '').trim();
  let onlyOverdue30m = false;
  let filterPanelOpen = false;
  let expandedDetailId = '';
  let openReplyRowId = '';
  let replySelectedOutcome = '';
  let replyDraftText = '';
  let replyInternalNote = '';
  let replyErrorMsg = '';
  let openBookingRowId = '';
  let bookingLoadingReqId = '';

  // Founder reply templates cache & Screen 3 editor state
  let founderTemplates = { ...DEFAULT_FOUNDER_REPLY_TEMPLATES };
  let templatesLoaded = false;
  let templateEditorMode = ''; // '' | 'header' | 'inline'
  let templateEditorRowId = '';
  let templateEditorKey = 'available';
  let templateEditorDraft = { ...DEFAULT_FOUNDER_REPLY_TEMPLATES };
  let templateSaving = false;
  let templateErrorMsg = '';

  function normalizeStatusTab(raw) {
    const k = String(raw || '').trim().toLowerCase();
    if (k === 'in_progress' || k === 'claimed') return 'in_progress';
    if (k === 'done' || k === 'resolved') return 'done';
    if (k === 'all') return 'all';
    if (k === 'overdue_30m') {
      onlyOverdue30m = true;
      return 'actionable';
    }
    return 'actionable';
  }

  function isFounderActor() {
    return isFounderCtvRequestsActor(props.actor);
  }

  function isSalesOnlyActor() {
    if (props.roleFlags?.isSalesOnly === true) return true;
    const a = props.actor || {};
    if (isFounderActor() || a.isManager || a.isOperator || a.canViewAllBranches) return false;
    return Boolean(a.isSales || String(a.staffRole || a.role || '').toLowerCase() === 'sales');
  }

  function isReadOnly() {
    return Boolean(props.roleFlags?.isPersonaReadOnly || props.actor?.isPersonaReadOnly || props.actor?.isPilotPersonaReadOnly);
  }

  function isMobileViewport() {
    try {
      const w = doc.defaultView?.innerWidth || globalThis.window?.innerWidth || 1280;
      return Number(w) <= 860;
    } catch (_) {
      return false;
    }
  }

  function destroyInlineBookingEditor() {
    if (inlineBookingEditorHandle && typeof inlineBookingEditorHandle.destroy === 'function') {
      try { inlineBookingEditorHandle.destroy(); } catch (_) {}
    }
    inlineBookingEditorHandle = null;
    mountedBookingRowId = '';
    mountedBookingHostEl = null;
  }

  async function ensureTemplatesLoaded() {
    if (templatesLoaded || !props.client || typeof props.client.getCtvReplyTemplates !== 'function') return;
    templatesLoaded = true;
    try {
      const res = await props.client.getCtvReplyTemplates({});
      if (destroyed) return;
      if (res?.templates && typeof res.templates === 'object') {
        founderTemplates = {
          available: String(res.templates.available || DEFAULT_FOUNDER_REPLY_TEMPLATES.available),
          sold_out: String(res.templates.sold_out || DEFAULT_FOUNDER_REPLY_TEMPLATES.sold_out),
          changed: String(res.templates.changed || DEFAULT_FOUNDER_REPLY_TEMPLATES.changed)
        };
      }
    } catch (_) {
      templatesLoaded = false;
    }
  }

  // Root shell (persistent search input so typing never loses focus)
  const root = el(doc, 'div', 'tt-ctvr-root');
  root.setAttribute('data-ops-ctv-requests-view', 'v6.11.34');
  hostEl.innerHTML = '';
  hostEl.appendChild(root);

  const listShell = el(doc, 'div', 'tt-ctvr-list-shell');
  listShell.style.display = 'flex';
  listShell.style.flexDirection = 'column';
  listShell.style.gap = '12px';

  // Header
  const headerBar = el(doc, 'div', 'tt-ctvr-header');
  headerBar.setAttribute('data-ctv-header', '1');

  const headerLeft = el(doc, 'div', 'tt-ctvr-header-left');
  const backBtn = el(doc, 'button', 'tt-ctvr-back-btn');
  backBtn.type = 'button';
  backBtn.setAttribute('aria-label', 'Quay lại');
  backBtn.setAttribute('data-action', 'back-to-orders');
  backBtn.appendChild(svgIcon(doc, 'back', 16));
  backBtn.addEventListener('click', () => { props.onBack?.(); });

  const pageTitle = el(doc, 'h2', 'tt-ctvr-page-title', 'Yêu cầu CTV');
  const headerCountBadge = el(doc, 'span', 'tt-ctvr-count-badge', '0');
  headerCountBadge.setAttribute('data-ctv-header-count', '1');
  headerLeft.append(backBtn, pageTitle, headerCountBadge);

  const headerRight = el(doc, 'div', 'tt-ctvr-header-right');
  headerRight.setAttribute('data-ctv-header-right', '1');
  headerBar.append(headerLeft, headerRight);

  // Overdue 30m red alert banner
  const overdueBar = el(doc, 'div', 'tt-ctvr-overdue-bar');
  overdueBar.setAttribute('data-ctv-overdue-banner', '1');
  overdueBar.hidden = true;
  const overdueLeft = el(doc, 'span', 'tt-ctvr-overdue-left');
  const overdueText = el(doc, 'span', '', '0 yêu cầu quá 30 phút');
  overdueText.setAttribute('data-ctv-overdue-count-text', '1');
  overdueLeft.append(svgIcon(doc, 'clock', 15), overdueText);
  const overdueFilterBtn = el(doc, 'button', 'tt-ctvr-overdue-filter-btn', 'Lọc');
  overdueFilterBtn.type = 'button';
  overdueFilterBtn.setAttribute('data-action', 'filter-overdue-30m');
  overdueFilterBtn.addEventListener('click', () => {
    onlyOverdue30m = !onlyOverdue30m;
    if (onlyOverdue30m) props.statusFilter = 'actionable';
    renderControls();
    renderListRows();
  });
  overdueBar.append(overdueLeft, overdueFilterBtn);

  // Founder header-level template editor host (Position 1 of 2 — works even when list is empty!)
  const headerTemplateEditorSlot = el(doc, 'div');
  headerTemplateEditorSlot.setAttribute('data-ctv-header-template-slot', '1');

  // Toolbar: 4 Status Tabs + Search + Bộ lọc
  const toolbar = el(doc, 'div', 'tt-ctvr-toolbar');
  const statusTabsWrap = el(doc, 'div', 'tt-ctvr-status-tabs');
  statusTabsWrap.setAttribute('role', 'tablist');
  statusTabsWrap.setAttribute('data-ctv-status-tabs', '1');

  const searchRow = el(doc, 'div', 'tt-ctvr-search-row');
  searchRow.setAttribute('data-ctv-filter-bar', '1');
  const searchWrap = el(doc, 'div', 'tt-ctvr-search-wrap');
  const searchIcon = el(doc, 'span', 'tt-ctvr-search-icon');
  searchIcon.appendChild(svgIcon(doc, 'search', 14));
  const searchInp = doc.createElement('input');
  searchInp.type = 'search';
  searchInp.className = 'tt-ctvr-search';
  searchInp.setAttribute('data-ctv-unified-search', '1');
  searchInp.placeholder = 'Tìm mã, CTV, khách sạn';
  searchInp.setAttribute('aria-label', 'Tìm mã, CTV, khách sạn');
  searchInp.value = props.searchQuery;
  searchInp.addEventListener('input', () => {
    props.searchQuery = searchInp.value;
    props.onSearchChange?.(props.searchQuery);
    renderListRows();
  });
  searchWrap.append(searchIcon, searchInp);

  const filterToggleBtn = el(doc, 'button', 'tt-ctvr-btn');
  filterToggleBtn.type = 'button';
  filterToggleBtn.setAttribute('data-action', 'toggle-filter-drawer');
  filterToggleBtn.setAttribute('aria-expanded', 'false');
  filterToggleBtn.append(svgIcon(doc, 'filter', 14), el(doc, 'span', '', 'Bộ lọc'));
  filterToggleBtn.addEventListener('click', () => {
    filterPanelOpen = !filterPanelOpen;
    filterToggleBtn.setAttribute('aria-expanded', filterPanelOpen ? 'true' : 'false');
    filterPanel.hidden = !filterPanelOpen;
  });

  searchRow.append(searchWrap, filterToggleBtn);
  toolbar.append(statusTabsWrap, searchRow);

  // Filter Panel (Group GIA/HT/BS + Role-scoped Assignee)
  const filterPanel = el(doc, 'div', 'tt-ctvr-filter-panel');
  filterPanel.setAttribute('data-ctv-filter-panel', '1');
  filterPanel.hidden = true;

  const groupSel = doc.createElement('select');
  groupSel.className = 'tt-ctvr-select';
  groupSel.setAttribute('data-ctv-group-filter', '1');
  groupSel.setAttribute('aria-label', 'Lọc theo nhóm yêu cầu');
  for (const opt of [
    { value: 'ALL', label: 'Tất cả nhóm (GIA / HT / BS)' },
    { value: 'GIA', label: 'GIA · Hỏi giá / Booking' },
    { value: 'HT', label: 'HT · Góp ý & hỗ trợ' },
    { value: 'BS', label: 'BS · Bổ sung bảng giá' }
  ]) {
    const o = doc.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    groupSel.appendChild(o);
  }
  groupSel.value = ['GIA', 'HT', 'BS'].includes(props.groupFilter) ? props.groupFilter : 'ALL';
  groupSel.addEventListener('change', () => {
    props.groupFilter = groupSel.value || 'ALL';
    props.onCategoryFilterChange?.(props.groupFilter === 'ALL' ? 'all' : props.groupFilter.toLowerCase());
    renderListRows();
  });

  const assigneeSel = doc.createElement('select');
  assigneeSel.className = 'tt-ctvr-select';
  assigneeSel.setAttribute('data-ctv-assignee-select', '1');
  assigneeSel.setAttribute('aria-label', 'Lọc theo người phụ trách');
  assigneeSel.addEventListener('change', () => {
    props.assigneeFilter = assigneeSel.value || 'all';
    renderListRows();
  });

  filterPanel.append(groupSel, assigneeSel);

  // List Table Surface
  const surface = el(doc, 'div', 'tt-ctvr-surface');
  const headRow = el(doc, 'div', 'tt-ctvr-head-row');
  headRow.append(
    el(doc, 'span', '', 'Yêu cầu'),
    el(doc, 'span', '', 'Nội dung'),
    el(doc, 'span', '', 'CTV gửi lúc'),
    el(doc, 'span', '', 'Phụ trách'),
    el(doc, 'span', '', 'Trạng thái'),
    el(doc, 'span', '', 'Thao tác')
  );
  const listBody = el(doc, 'div', 'tt-ctvr-list');
  listBody.setAttribute('data-ctv-requests-list', 'true');
  const footBar = el(doc, 'div', 'tt-ctvr-foot');
  surface.append(headRow, listBody, footBar);

  listShell.append(headerBar, overdueBar, headerTemplateEditorSlot, toolbar, filterPanel, surface);

  // Optional legacy standalone Detail Shell (kept for openDetail() callers such as v6107_loyalty_ui)
  const detailShell = el(doc, 'div', 'tt-ctvr-detail-wrap');
  detailShell.hidden = true;

  root.append(listShell, detailShell);

  async function reloadAfterMutation() {
    if (typeof props.onReload === 'function') {
      await props.onReload({ silent: true });
      return;
    }
    if (props.client && typeof props.client.listUnifiedCtvRequests === 'function') {
      try {
        const res = await props.client.listUnifiedCtvRequests({
          statusFilter: props.statusFilter,
          search: props.searchQuery,
          limit: 200
        });
        if (destroyed) return;
        const rawArr = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.requests) ? res.requests : []);
        props.requests = dedupeNormalizedCtvRequests(rawArr, props.nowMs);
        props.counts = res?.counts || null;
        props.onSyncCounts?.(res, props.requests);
      } catch (_) {}
    }
  }

  function openTemplateEditor(mode, rowId = '') {
    if (!isFounderActor() || isReadOnly()) return;
    templateEditorMode = mode;
    templateEditorRowId = mode === 'inline' ? rowId : '';
    templateEditorKey = 'available';
    templateErrorMsg = '';
    templateEditorDraft = { ...founderTemplates };
    ensureTemplatesLoaded().then(() => {
      if (!destroyed && templateEditorMode === mode) {
        templateEditorDraft = { ...founderTemplates };
        renderCurrentMode();
      }
    });
    renderCurrentMode();
  }

  function closeTemplateEditor() {
    templateEditorMode = '';
    templateEditorRowId = '';
    templateErrorMsg = '';
    renderCurrentMode();
  }

  async function saveTemplateEditor() {
    if (!isFounderActor() || isReadOnly() || templateSaving) return;
    const clean = {
      available: String(templateEditorDraft.available || '').trim(),
      sold_out: String(templateEditorDraft.sold_out || '').trim(),
      changed: String(templateEditorDraft.changed || '').trim()
    };
    if (!clean.available || !clean.sold_out || !clean.changed) {
      templateErrorMsg = 'Vui lòng nhập đầy đủ nội dung cho cả 3 kịch bản (Còn phòng, Hết phòng, Có thay đổi).';
      renderCurrentMode();
      return;
    }
    templateSaving = true;
    templateErrorMsg = '';
    renderCurrentMode();
    try {
      if (props.client && typeof props.client.saveCtvReplyTemplates === 'function') {
        const res = await props.client.saveCtvReplyTemplates(clean);
        if (destroyed) return;
        if (res?.templates && typeof res.templates === 'object') {
          founderTemplates = {
            available: String(res.templates.available || clean.available),
            sold_out: String(res.templates.sold_out || clean.sold_out),
            changed: String(res.templates.changed || clean.changed)
          };
        } else {
          founderTemplates = { ...clean };
        }
      } else {
        founderTemplates = { ...clean };
      }
      templatesLoaded = true;
      templateEditorMode = '';
      templateEditorRowId = '';
      props.onToast?.('Đã lưu kịch bản phản hồi CTV.', 'success');
    } catch (err) {
      if (!destroyed) {
        templateErrorMsg = err?.message || 'Không thể lưu kịch bản phản hồi.';
        props.onToast?.(templateErrorMsg, 'error');
      }
    } finally {
      templateSaving = false;
      if (!destroyed) renderCurrentMode();
    }
  }

  function buildTemplateEditorPanel(mode) {
    // STRICT Founder-only 0-DOM guard
    if (!isFounderActor() || isReadOnly()) return null;
    const card = el(doc, 'section', 'tt-ctvr-tpl-editor-card');
    card.setAttribute('data-ctv-template-editor', mode);

    const head = el(doc, 'div', 'tt-ctvr-section-head');
    head.appendChild(el(doc, 'span', 'tt-ctvr-section-lbl', 'Sửa kịch bản'));
    const closeBtn = el(doc, 'button', 'tt-ctvr-btn-ghost');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng sửa kịch bản');
    closeBtn.setAttribute('data-action', 'cancel-template-editor');
    closeBtn.appendChild(svgIcon(doc, 'close', 16));
    closeBtn.addEventListener('click', closeTemplateEditor);
    head.appendChild(closeBtn);
    card.appendChild(head);

    if (templateErrorMsg) {
      const errEl = el(doc, 'div', 'tt-ctvr-error', templateErrorMsg);
      errEl.setAttribute('data-ctv-template-error', '1');
      card.appendChild(errEl);
    }

    // 3 template buttons: Còn phòng, Hết phòng, Có thay đổi
    const tplRow = el(doc, 'div', 'tt-ctvr-tpl-btn-row');
    for (const def of [
      { key: 'available', label: 'Còn phòng' },
      { key: 'sold_out', label: 'Hết phòng' },
      { key: 'changed', label: 'Có thay đổi' }
    ]) {
      const active = templateEditorKey === def.key;
      const b = el(doc, 'button', `tt-ctvr-tpl-btn${active ? ' is-active' : ''}`);
      b.type = 'button';
      b.setAttribute('data-tpl-key', def.key);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) b.appendChild(svgIcon(doc, 'check', 14));
      b.appendChild(el(doc, 'span', '', def.label));
      b.addEventListener('click', () => {
        templateEditorKey = def.key;
        renderCurrentMode();
      });
      tplRow.appendChild(b);
    }
    card.appendChild(tplRow);

    // 4 variable insertion chips
    const varWrap = el(doc, 'div');
    varWrap.style.display = 'flex';
    varWrap.style.flexDirection = 'column';
    varWrap.style.gap = '6px';
    varWrap.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Chèn thông tin từ yêu cầu'));
    const chipsRow = el(doc, 'div', 'tt-ctvr-var-chips');
    for (const varName of CTV_TEMPLATE_VARIABLES) {
      const chip = el(doc, 'button', 'tt-ctvr-var-chip', varName);
      chip.type = 'button';
      chip.setAttribute('data-tpl-var', varName);
      chip.addEventListener('click', () => {
        const token = `{${varName}}`;
        const curVal = String(ta.value || '');
        const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : curVal.length;
        const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : curVal.length;
        const nextVal = `${curVal.slice(0, start)}${token}${curVal.slice(end)}`;
        ta.value = nextVal;
        templateEditorDraft[templateEditorKey] = nextVal;
        try {
          ta.focus();
          const pos = start + token.length;
          ta.setSelectionRange(pos, pos);
        } catch (_) {}
      });
      chipsRow.appendChild(chip);
    }
    varWrap.appendChild(chipsRow);
    card.appendChild(varWrap);

    // Textarea: Nội dung mẫu
    const taWrap = el(doc, 'div');
    taWrap.style.display = 'flex';
    taWrap.style.flexDirection = 'column';
    taWrap.style.gap = '6px';
    taWrap.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Nội dung mẫu'));
    const ta = doc.createElement('textarea');
    ta.className = 'tt-ctvr-textarea';
    ta.setAttribute('data-field', 'templateContent');
    ta.value = String(templateEditorDraft[templateEditorKey] || '');
    ta.addEventListener('input', () => {
      templateEditorDraft[templateEditorKey] = ta.value;
    });
    taWrap.appendChild(ta);
    card.appendChild(taWrap);

    // 2 bottom buttons: Hủy & Lưu kịch bản
    const foot = el(doc, 'div', 'tt-ctvr-composer-actions');
    foot.style.justifyContent = 'flex-end';
    const cancelBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-burgundy', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.setAttribute('data-action', 'cancel-template-editor');
    cancelBtn.addEventListener('click', closeTemplateEditor);

    const saveBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', templateSaving ? 'Đang lưu...' : 'Lưu kịch bản');
    saveBtn.type = 'button';
    saveBtn.disabled = templateSaving;
    saveBtn.setAttribute('data-action', 'save-template-editor');
    saveBtn.addEventListener('click', saveTemplateEditor);

    foot.append(cancelBtn, saveBtn);
    card.appendChild(foot);
    return card;
  }

  async function handleAtomicClaimAndOpenReply(req) {
    if (!req?.requestId || isReadOnly() || busyReqIds.has(req.requestId)) return;
    if (!props.client) {
      // Allow offline/local preview fallback if no client
      req.claimedByEmail = String(props.actor?.email || 'sales@timestravel.vn').toLowerCase();
      req.claimedByName = String(props.actor?.name || 'Bạn');
      req.isClaimed = true;
      req.isInProgress = true;
      req.isPendingUnclaimed = false;
      req.isOverdue30m = false;
      req.status = 'Đang xử lý';
      openInlineReplyFor(req);
      return;
    }
    const useClaimUnified = typeof props.client.claimCtvRequest === 'function';
    const useClaimSupport = req.isSupportFeedback && typeof props.client.claimSupportTicket === 'function';
    if (!useClaimUnified && !useClaimSupport) {
      openInlineReplyFor(req);
      return;
    }

    busyReqIds.add(req.requestId);
    renderListRows();
    try {
      const res = useClaimUnified
        ? await props.client.claimCtvRequest({ requestId: req.requestId, claimOnly: true })
        : await props.client.claimSupportTicket(req.requestId, {});
      if (destroyed) return;
      const claimerEmail = String(
        res?.claimedByEmail || res?.claimedBySalesEmail || res?.assignedSalesEmail || props.actor?.email || ''
      ).trim().toLowerCase();
      const claimerName = String(
        res?.claimedByName || res?.assignedSalesName || props.actor?.name || claimerEmail
      ).trim();
      req.claimedByEmail = claimerEmail;
      req.claimedBySalesEmail = claimerEmail;
      req.claimedByName = claimerName;
      req.claimedBySalesName = claimerName;
      req.assignedSalesEmail = claimerEmail;
      req.assignedSalesName = claimerName;
      req.isClaimed = true;
      req.isInProgress = true;
      req.isPendingUnclaimed = false;
      req.isActionable = false;
      req.isUnassigned = false;
      req.isOverdue30m = false;
      req.status = 'Đang xử lý';
      busyReqIds.delete(req.requestId);
      await ensureTemplatesLoaded();
      if (destroyed) return;
      openInlineReplyFor(req);
      props.onToast?.(`Đã tiếp nhận yêu cầu ${req.displayCode || req.requestCode}.`, 'success');
      await reloadAfterMutation();
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.error || '');
      if (err?.status === 409 || errCode === 'ALREADY_CLAIMED_BY_SALES') {
        const byName = String(
          err?.payload?.claimedByName
          || err?.payload?.claimedByEmail
          || err?.payload?.claimedBySalesEmail
          || 'Sales khác'
        ).trim();
        const byEmail = String(
          err?.payload?.claimedByEmail
          || err?.payload?.claimedBySalesEmail
          || ''
        ).trim().toLowerCase();
        req.claimedByName = byName;
        req.claimedBySalesName = byName;
        if (byEmail) {
          req.claimedByEmail = byEmail;
          req.claimedBySalesEmail = byEmail;
          req.assignedSalesEmail = byEmail;
          req.assignedSalesName = byName;
        }
        req.isClaimed = true;
        req.isInProgress = true;
        req.isPendingUnclaimed = false;
        req.isActionable = false;
        req.isUnassigned = false;
        req.isOverdue30m = false;
        props.onToast?.(err?.payload?.message || `Yêu cầu đã được ${byName} tiếp nhận.`, 'warn');
        await reloadAfterMutation();
      } else {
        props.onToast?.(err?.message || 'Không thể tiếp nhận yêu cầu CTV.', 'error');
      }
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCurrentMode();
    }
  }

  function openInlineReplyFor(req, presetOutcome = '') {
    openReplyRowId = req.requestId;
    expandedDetailId = '';
    replyErrorMsg = '';
    replyInternalNote = '';
    if (req.shortPrefix === 'GIA') {
      const outcome = presetOutcome || 'available';
      replySelectedOutcome = outcome;
      const tpl = founderTemplates[outcome] || DEFAULT_FOUNDER_REPLY_TEMPLATES[outcome] || '';
      replyDraftText = tpl ? sanitizeAndFillCtvReplyTemplate(tpl, req).text : '';
    } else {
      replySelectedOutcome = '';
      replyDraftText = '';
    }
    ensureTemplatesLoaded().then(() => {
      if (!destroyed && openReplyRowId === req.requestId && req.shortPrefix === 'GIA' && replySelectedOutcome) {
        const tpl = founderTemplates[replySelectedOutcome];
        if (tpl && !replyDraftText) {
          replyDraftText = sanitizeAndFillCtvReplyTemplate(tpl, req).text;
          renderListRows();
        }
      }
    });
    renderCurrentMode();
  }

  function closeInlineReply() {
    openReplyRowId = '';
    replyErrorMsg = '';
    if (templateEditorMode === 'inline') {
      templateEditorMode = '';
      templateEditorRowId = '';
    }
    renderCurrentMode();
  }

  async function handleSendReply(req, { publicReply = '', internalNote = '', markDone = false, availabilityOutcome = '' } = {}) {
    if (!req?.requestId || !props.client || isReadOnly() || replyingReqIds.has(req.requestId)) return false;
    const rawPub = String(publicReply || '').trim();
    const priv = String(internalNote || '').trim();

    if (!rawPub && !priv && !markDone) {
      replyErrorMsg = 'Vui lòng nhập nội dung gửi CTV hoặc ghi chú nội bộ.';
      renderCurrentMode();
      return false;
    }

    // Validate zero unresolved {...} placeholders before sending to CTV!
    let pub = rawPub;
    if (rawPub) {
      const sanitized = sanitizeAndFillCtvReplyTemplate(rawPub, req);
      if (!sanitized.ok) {
        replyErrorMsg = `Vui lòng điền hoặc xóa biến chưa có dữ liệu trước khi gửi: ${sanitized.unresolvedTokens.join(', ')}`;
        renderCurrentMode();
        return false;
      }
      pub = sanitized.text;
    }

    replyingReqIds.add(req.requestId);
    replyErrorMsg = '';
    renderCurrentMode();
    try {
      if (typeof props.client.respondCtvRequest === 'function') {
        const payload = {
          requestId: req.requestId,
          publicReply: pub,
          internalNote: priv,
          markDone: Boolean(markDone),
          // M04.3: Sending a reply KEEPS status "Đang xử lý" unless Sales explicitly clicks "Đánh dấu Đã xong"!
          keepInProgress: !markDone
        };
        if (availabilityOutcome && availabilityOutcome !== 'custom') {
          payload.availabilityOutcome = availabilityOutcome;
        }
        await props.client.respondCtvRequest(payload);
      } else if (req.isSupportFeedback && typeof props.client.respondSupportTicket === 'function') {
        if (pub || priv) {
          await props.client.respondSupportTicket(req.requestId, { publicReply: pub, replyText: pub, internalNote: priv });
        }
        if (markDone && typeof props.client.resolveSupportTicket === 'function') {
          await props.client.resolveSupportTicket(req.requestId, { note: priv || pub });
        }
      } else if (markDone && typeof props.client.updateCtvRequestMeta === 'function') {
        await props.client.updateCtvRequestMeta({ requestId: req.requestId, status: 'Hoàn tất' });
      } else {
        throw new Error('Chưa kết nối API phản hồi yêu cầu CTV.');
      }
      if (destroyed) return false;
      const nowIso = new Date().toISOString();
      if (pub) {
        req.publicReplies = [...(req.publicReplies || []), {
          body: pub,
          text: pub,
          authorName: props.actor?.name || props.actor?.email || 'Sales',
          createdAt: nowIso
        }];
      }
      if (priv) {
        req.internalNotes = [...(req.internalNotes || []), {
          body: priv,
          text: priv,
          authorName: props.actor?.name || props.actor?.email || 'Sales',
          createdAt: nowIso
        }];
      }
      if (availabilityOutcome) req.availabilityOutcome = availabilityOutcome;
      if (markDone) {
        req.isResolved = true;
        req.isInProgress = false;
        req.isActionable = false;
        req.status = 'Đã xong';
        openReplyRowId = '';
      } else {
        // Strictly keep "Đang xử lý" after clicking "Gửi"!
        req.isClaimed = true;
        req.isInProgress = true;
        req.isPendingUnclaimed = false;
        req.isResolved = false;
        req.status = 'Đang xử lý';
      }
      replyDraftText = '';
      replyInternalNote = '';
      replyingReqIds.delete(req.requestId);
      renderCurrentMode();
      props.onToast?.(
        markDone
          ? `Đã đánh dấu hoàn tất yêu cầu ${req.displayCode || req.requestCode}.`
          : (pub ? `Đã gửi phản hồi tới CTV cho ${req.displayCode || req.requestCode}.` : 'Đã lưu ghi chú nội bộ.'),
        'success'
      );
      await reloadAfterMutation();
      return true;
    } catch (err) {
      if (!destroyed) {
        replyErrorMsg = err?.message || 'Không thể gửi phản hồi yêu cầu CTV.';
        props.onToast?.(replyErrorMsg, 'error');
      }
      return false;
    } finally {
      replyingReqIds.delete(req.requestId);
      if (!destroyed) renderCurrentMode();
    }
  }

  function handleOpenLinkedOrderDirect(req) {
    const code = String(req?.linkedOrderCode || '').trim().toUpperCase();
    if (!code) return;
    if (typeof props.onOpenOrderDetail === 'function') {
      props.onOpenOrderDetail(code);
      return;
    }
    const winOpenDetail = doc?.defaultView?.__ttOpenOpsOrderDetail || globalThis?.window?.__ttOpenOpsOrderDetail;
    if (typeof winOpenDetail === 'function') {
      winOpenDetail(code);
      return;
    }
    handleOpenInlineBooking(req);
  }

  function handleCreateOrderFromRequest(req) {
    if (!req?.requestId || isReadOnly()) return;
    if (req.shortPrefix !== 'GIA') {
      props.onToast?.('Yêu cầu Hỗ trợ (HT) hoặc Bổ sung bảng giá (BS) không tạo đơn booking.', 'warn');
      return;
    }
    if (req.linkedOrderCode) {
      handleOpenLinkedOrderDirect(req);
      return;
    }
    const prefill = buildOrderPrefillFromRequest(req, props.actor);
    if (typeof props.onOpenDetailedOrder === 'function') {
      props.onOpenDetailedOrder(prefill);
      return;
    }
    const winOpenDetailed = doc?.defaultView?.__ttOpenOpsDetailedOrder || globalThis?.window?.__ttOpenOpsDetailedOrder;
    if (typeof winOpenDetailed === 'function') {
      winOpenDetailed(prefill);
      return;
    }
    handleOpenInlineBooking(req);
  }

  /**
   * M04.2: Opens the inline M01 booking editor directly below the request card on the same page.
   * - Lazy-imports `./OpsOrderDetailInlineEditor.js` (0 KB when browsing list)
   * - If req.linkedOrderCode exists -> opens existing order (mode: 'edit_existing', 0 duplicate)
   * - If new -> mode: 'create_from_ctv_request' with orderCode: '' (TIMESBK allocated ONLY on Save!)
   */
  async function handleOpenInlineBooking(req) {
    if (!req?.requestId || isReadOnly()) return;
    if (req.shortPrefix !== 'GIA') {
      props.onToast?.('Yêu cầu Hỗ trợ (HT) hoặc Bổ sung bảng giá (BS) không tạo booking phòng.', 'warn');
      return;
    }

    if (openBookingRowId === req.requestId) {
      // Already open on this row -> keep focus
      return;
    }

    destroyInlineBookingEditor();
    openBookingRowId = req.requestId;
    bookingLoadingReqId = req.requestId;

    const bkHost = el(doc, 'div', 'tt-ctvr-booking-inline-host');
    bkHost.setAttribute('data-ctv-inline-booking-host', req.requestId);
    const bkHead = el(doc, 'div', 'tt-ctvr-booking-inline-head');
    bkHead.appendChild(el(
      doc,
      'strong',
      '',
      req.linkedOrderCode
        ? `Chi tiết booking ${req.linkedOrderCode} (Yêu cầu ${req.displayCode})`
        : `Tạo booking từ yêu cầu ${req.displayCode}`
    ));
    const bkClose = el(doc, 'button', 'tt-ctvr-btn-ghost', 'Đóng khung booking');
    bkClose.type = 'button';
    bkClose.setAttribute('data-action', 'close-inline-booking');
    bkClose.addEventListener('click', () => {
      destroyInlineBookingEditor();
      openBookingRowId = '';
      bookingLoadingReqId = '';
      renderListRows();
    });
    bkHead.appendChild(bkClose);
    const editorHost = el(doc, 'div');
    editorHost.setAttribute('data-ctv-inline-booking-body', req.requestId);
    editorHost.appendChild(el(doc, 'div', 'tt-ctvr-empty', 'Đang tải biểu mẫu booking M01...'));
    bkHost.append(bkHead, editorHost);

    mountedBookingRowId = req.requestId;
    mountedBookingHostEl = bkHost;
    renderListRows();

    const isExisting = Boolean(req.linkedOrderCode);
    let initialOrder = buildInlineBookingDraftFromRequest(req, props.actor);
    if (isExisting && props.client && typeof props.client.getOrderDetail === 'function') {
      try {
        const det = await props.client.getOrderDetail(req.linkedOrderCode);
        if (!destroyed && det?.order) {
          initialOrder = {
            ...det.order,
            items: Array.isArray(det.items) ? det.items : (Array.isArray(det.order.items) ? det.order.items : initialOrder.items)
          };
        }
      } catch (_) {}
    }
    if (destroyed || openBookingRowId !== req.requestId) return;

    const wrappedClient = props.client
      ? Object.assign(Object.create(Object.getPrototypeOf(props.client)), props.client, {
          saveBookingFromCtvRequest: (requestIdArg, orderDraftArg, extraArg) => {
            if (typeof props.client.saveBookingFromCtvRequest === 'function') {
              return props.client.saveBookingFromCtvRequest(requestIdArg || req.requestId, orderDraftArg || {}, extraArg || {});
            }
            if (typeof props.client.convertCtvRequestToBooking === 'function') {
              return props.client.convertCtvRequestToBooking({ requestId: requestIdArg || req.requestId, orderDraft: orderDraftArg || {} });
            }
            if (typeof props.client.convertCtvRequest === 'function') {
              return props.client.convertCtvRequest(requestIdArg || req.requestId, { orderDraft: orderDraftArg || {} });
            }
            return Promise.reject(new Error('Chưa kết nối API lưu booking từ yêu cầu CTV.'));
          }
        })
      : null;

    const onSaved = async (savedRes = {}) => {
      const newCode = String(
        savedRes?.orderCode || savedRes?.linkedOrderCode || savedRes?.order?.orderCode || ''
      ).trim().toUpperCase();
      if (newCode) {
        req.linkedOrderCode = newCode;
        req.linkedOpsOrderCode = newCode;
        req.isClaimed = true;
        req.isInProgress = true;
        req.isOverdue30m = false;
      }
      props.onToast?.(
        newCode
          ? `Đã lưu booking ${newCode} cho yêu cầu ${req.displayCode || req.requestCode}.`
          : 'Đã lưu thay đổi booking.',
        'success'
      );
      if (newCode) {
        props.onCtvRequestConverted?.({ requestId: req.requestId, orderCode: newCode, response: savedRes });
      }
      await reloadAfterMutation();
      if (!destroyed) renderCurrentMode();
    };

    const onCancel = () => {
      destroyInlineBookingEditor();
      openBookingRowId = '';
      bookingLoadingReqId = '';
      renderListRows();
    };

    try {
      const mod = await loadInlineEditor();
      if (destroyed || openBookingRowId !== req.requestId) return;
      const mountFn = mod?.mountOpsOrderDetailInlineEditor;
      if (typeof mountFn === 'function') {
        bookingLoadingReqId = '';
        editorHost.innerHTML = '';
        inlineBookingEditorHandle = mountFn(editorHost, {
          doc,
          mode: isExisting ? 'edit_existing' : 'create_from_ctv_request',
          order: initialOrder,
          actor: props.actor,
          client: wrappedClient,
          ctvRequest: req,
          isMobile: isMobileViewport(),
          onToast: props.onToast,
          onSaved,
          onCancel
        });
        return;
      }
    } catch (_) {
      // Graceful built-in M01 fallback if OpsOrderDetailInlineEditor.js is not yet bundled in isolated test environments
    }

    if (destroyed || openBookingRowId !== req.requestId) return;
    bookingLoadingReqId = '';
    mountFallbackInlineBookingForm(editorHost, {
      req,
      order: initialOrder,
      isExisting,
      client: wrappedClient,
      onSaved,
      onCancel
    });
  }

  function mountFallbackInlineBookingForm(container, { req, order, isExisting, client, onSaved, onCancel }) {
    container.innerHTML = '';
    const form = el(doc, 'div', 'tt-ctvr-panel');
    form.setAttribute('data-inline-booking-fallback', '1');
    form.setAttribute('data-inline-booking-mode', isExisting ? 'edit_existing' : 'create_from_ctv_request');

    const title = el(
      doc,
      'div',
      'tt-ctvr-section-lbl',
      isExisting ? `Đơn booking đã tạo: ${order.orderCode}` : `Tạo booking từ yêu cầu ${req.displayCode || req.requestCode} (chưa cấp mã TIMESBK)`
    );
    form.appendChild(title);

    const grid = el(doc, 'div', 'tt-ctvr-info-grid');
    const makeInputCell = (label, field, value, type = 'text') => {
      const cell = el(doc, 'label', 'tt-ctvr-info-cell');
      cell.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', label));
      const inp = doc.createElement('input');
      inp.type = type;
      inp.className = 'tt-ctvr-search';
      inp.style.paddingLeft = '10px';
      inp.setAttribute('data-booking-field', field);
      inp.value = String(value ?? '');
      cell.appendChild(inp);
      return { cell, inp };
    };

    const guestInp = makeInputCell('Tên khách đại diện', 'guestRepName', order.guestRepName);
    const hotelInp = makeInputCell('Khách sạn / Dịch vụ', 'supplierName', order.items?.[0]?.supplierName || req.hotelName);
    const roomInp = makeInputCell('Hạng phòng', 'roomName', order.items?.[0]?.roomLines?.[0]?.roomName || req.roomsSummary);
    const inInp = makeInputCell('Nhận phòng', 'checkIn', order.checkIn, 'date');
    const outInp = makeInputCell('Trả phòng', 'checkOut', order.checkOut, 'date');
    const totalInp = makeInputCell('Tổng phải thu (VND)', 'totalReceivable', order.totalReceivable || '', 'number');
    grid.append(guestInp.cell, hotelInp.cell, roomInp.cell, inInp.cell, outInp.cell, totalInp.cell);
    form.appendChild(grid);

    const noteInp = doc.createElement('textarea');
    noteInp.className = 'tt-ctvr-textarea';
    noteInp.style.minHeight = '54px';
    noteInp.setAttribute('data-booking-field', 'internalNote');
    noteInp.placeholder = 'Ghi chú đơn hàng...';
    noteInp.value = order.internalNote || '';
    form.appendChild(noteInp);

    // 4 actions disabled before formal Save per OPS_INLINE_EDITOR_CONTRACT
    const disabledBar = el(doc, 'div', 'tt-ctvr-composer-actions');
    for (const act of [
      { key: 'email_supplier', label: 'Gửi NCC' },
      { key: 'email_customer', label: 'Gửi khách' },
      { key: 'qr', label: 'Tạo QR' },
      { key: 'vat', label: 'Yêu cầu VAT' }
    ]) {
      const b = el(doc, 'button', 'tt-ctvr-btn', act.label);
      b.type = 'button';
      b.disabled = !isExisting;
      b.setAttribute('data-inline-action', act.key);
      disabledBar.appendChild(b);
    }
    form.appendChild(disabledBar);

    const foot = el(doc, 'div', 'tt-ctvr-composer-actions');
    foot.style.justifyContent = 'flex-end';
    const cancelBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-burgundy', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.setAttribute('data-action', 'cancel-inline-booking');
    cancelBtn.addEventListener('click', onCancel);

    const saveBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isExisting ? 'Lưu thay đổi' : 'Lưu tạo booking');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-action', 'save-inline-booking');
    saveBtn.addEventListener('click', async () => {
      if (!client) return;
      saveBtn.disabled = true;
      try {
        const draftPayload = {
          guestRepName: guestInp.inp.value.trim(),
          checkIn: inInp.inp.value.trim(),
          checkOut: outInp.inp.value.trim(),
          totalReceivable: Number(totalInp.inp.value) || 0,
          internalNote: noteInp.value.trim(),
          items: [{
            ...(order.items?.[0] || {}),
            supplierName: hotelInp.inp.value.trim(),
            title: hotelInp.inp.value.trim(),
            checkIn: inInp.inp.value.trim(),
            checkOut: outInp.inp.value.trim(),
            roomLines: [{
              ...(order.items?.[0]?.roomLines?.[0] || {}),
              roomName: roomInp.inp.value.trim()
            }]
          }]
        };
        const res = await client.saveBookingFromCtvRequest(req.requestId, draftPayload);
        await onSaved(res);
      } catch (err) {
        props.onToast?.(err?.message || 'Không thể lưu booking.', 'error');
      } finally {
        saveBtn.disabled = false;
      }
    });
    foot.append(cancelBtn, saveBtn);
    form.appendChild(foot);
    container.appendChild(form);
    inlineBookingEditorHandle = {
      destroy() { container.innerHTML = ''; },
      getDirtyState() { return false; },
      setOrder() {}
    };
  }

  function populateAssigneeSelect() {
    const salesOnly = isSalesOnlyActor();
    assigneeSel.innerHTML = '';
    if (salesOnly) {
      const optSelf = doc.createElement('option');
      optSelf.value = String(props.actor?.email || 'self').toLowerCase();
      optSelf.textContent = props.actor?.name || 'Của tôi';
      assigneeSel.appendChild(optSelf);
      assigneeSel.disabled = true;
      assigneeSel.hidden = true;
      assigneeSel.setAttribute('data-sales-locked', '1');
      return;
    }
    assigneeSel.disabled = false;
    assigneeSel.hidden = false;
    assigneeSel.removeAttribute('data-sales-locked');

    const baseOpts = [
      { value: 'all', label: 'Tất cả người phụ trách' },
      { value: 'unassigned', label: 'Chờ phân công' }
    ];
    const seen = new Set(baseOpts.map((o) => o.value));
    for (const r of props.requests) {
      const email = String(r.claimedByEmail || r.assignedSalesEmail || '').trim().toLowerCase();
      if (email && !seen.has(email)) {
        seen.add(email);
        baseOpts.push({ value: email, label: getAssigneeDisplayForActor(r, props.actor) });
      }
    }
    for (const opt of baseOpts) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      assigneeSel.appendChild(o);
    }
    assigneeSel.value = seen.has(props.assigneeFilter) ? props.assigneeFilter : 'all';
  }

  function renderControls() {
    const c = computeCtvRequestTypeCounts(props.requests, props.counts, props.nowMs);
    headerCountBadge.textContent = String(c.actionableCount);

    // Header right: Founder-only "Sửa kịch bản" button (Position 1 of 2 — 0-DOM for Sales!)
    headerRight.innerHTML = '';
    if (isFounderActor() && !isReadOnly()) {
      const hdrEditTplBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-burgundy');
      hdrEditTplBtn.type = 'button';
      hdrEditTplBtn.setAttribute('data-action', 'open-template-editor-header');
      hdrEditTplBtn.append(svgIcon(doc, 'edit', 14), el(doc, 'span', '', 'Sửa kịch bản'));
      hdrEditTplBtn.addEventListener('click', () => {
        if (templateEditorMode === 'header') closeTemplateEditor();
        else openTemplateEditor('header');
      });
      headerRight.appendChild(hdrEditTplBtn);
    }

    // Overdue 30m banner (real createdAt count)
    if (c.overdue30mCount > 0) {
      overdueBar.hidden = false;
      overdueText.textContent = `${c.overdue30mCount} yêu cầu quá 30 phút`;
      overdueFilterBtn.classList.toggle('is-active', onlyOverdue30m);
      overdueFilterBtn.textContent = onlyOverdue30m ? 'Bỏ lọc' : 'Lọc';
    } else {
      overdueBar.hidden = true;
      onlyOverdue30m = false;
    }

    // Header-level Founder Template Editor (when open from header button — works even when list is empty!)
    headerTemplateEditorSlot.innerHTML = '';
    if (templateEditorMode === 'header' && isFounderActor() && !isReadOnly()) {
      const ed = buildTemplateEditorPanel('header');
      if (ed) headerTemplateEditorSlot.appendChild(ed);
    }

    // 4 Status Tabs (IMG_06 / IMG_07): Cần xử lý | Đang xử lý | Đã xong | Tất cả
    statusTabsWrap.innerHTML = '';
    const tabs = [
      { key: 'actionable', label: 'Cần xử lý', count: c.actionableCount },
      { key: 'in_progress', label: 'Đang xử lý', count: c.inProgressCount },
      { key: 'done', label: 'Đã xong', count: c.doneCount },
      { key: 'all', label: 'Tất cả', count: c.all }
    ];
    for (const tab of tabs) {
      const active = props.statusFilter === tab.key;
      const btn = el(doc, 'button', `tt-ctvr-status-tab${active ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-ctv-status-tab', tab.key);
      btn.setAttribute('data-ctv-req-filter', tab.key);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.appendChild(el(doc, 'span', '', tab.label));
      if (tab.key === 'actionable') {
        btn.appendChild(el(doc, 'span', 'tt-ctvr-sr-only', ` (${tab.count})`));
      }
      btn.addEventListener('click', () => {
        if (props.statusFilter === tab.key && !onlyOverdue30m) return;
        onlyOverdue30m = false;
        props.statusFilter = tab.key;
        props.onStatusFilterChange?.(tab.key);
        renderControls();
        renderListRows();
        if (typeof props.onReload === 'function') {
          props.onReload({ statusFilter: tab.key });
        }
      });
      statusTabsWrap.appendChild(btn);
    }

    if (searchInp.value !== props.searchQuery) searchInp.value = props.searchQuery;
    groupSel.value = ['GIA', 'HT', 'BS'].includes(props.groupFilter) ? props.groupFilter : 'ALL';
    populateAssigneeSelect();
  }

  function getFilteredRequests() {
    const qFold = normalizeFold(props.searchQuery);
    return props.requests.filter((r) => {
      if (onlyOverdue30m && !r.isOverdue30m) return false;

      if (props.statusFilter === 'actionable') {
        const isActiveInline = r.requestId === openReplyRowId || r.requestId === openBookingRowId;
        if (!r.isActionable && !isActiveInline) return false;
      }
      if (props.statusFilter === 'in_progress' && (r.isResolved || !r.isInProgress)) return false;
      if (props.statusFilter === 'done' && !r.isResolved) return false;

      if (props.groupFilter && props.groupFilter !== 'ALL' && r.shortPrefix !== props.groupFilter) return false;

      if (!isSalesOnlyActor() && props.assigneeFilter && props.assigneeFilter !== 'all') {
        if (props.assigneeFilter === 'unassigned') {
          if (r.isClaimed || r.assignedSalesEmail) return false;
        } else {
          const owner = String(r.claimedByEmail || r.assignedSalesEmail || '').toLowerCase();
          if (owner !== props.assigneeFilter) return false;
        }
      }

      if (!qFold) return true;
      const hay = normalizeFold([
        r.displayCode,
        r.shortCode,
        r.requestCode,
        r.requestId,
        r.legacyId,
        r.quoteCode,
        r.linkedOrderCode,
        r.relatedOrderCode,
        r.hotelName,
        r.supportTypeLabel,
        r.ctvName,
        r.ctvPhone,
        r.guestRepName,
        r.roomsSummary,
        r.note,
        getAssigneeDisplayForActor(r, props.actor)
      ].join(' '));
      return hay.includes(qFold);
    });
  }

  function buildReadOnlyVoucherBadge(req, { showOutsideNote = false, showEmptyWebNote = false } = {}) {
    if (!req || req.shortPrefix !== 'GIA') return null;
    const hasWebVoucher = req.isWebChannel && (Boolean(req.appliedVoucherCode) || req.directRedeemPoints > 0);
    if (!hasWebVoucher && (!showOutsideNote || req.isWebChannel) && !(showEmptyWebNote && req.isWebChannel)) return null;

    const wrap = el(doc, 'div', 'tt-ctvr-voucher-ro-wrap');
    const pill = el(doc, 'span', hasWebVoucher ? 'tt-ctvr-voucher-ro' : 'tt-ctvr-voucher-ro is-outside');
    if (hasWebVoucher) {
      pill.setAttribute('data-ctv-voucher-readonly', '1');
      if (req.appliedVoucherCode) pill.setAttribute('data-ctv-applied-voucher', req.appliedVoucherCode);
      const labelTxt = req.appliedVoucherCode
        ? `Mã voucher CTV đã áp: ${req.appliedVoucherCode}${req.appliedVoucherValueVnd > 0 ? ` (-${formatVndCompact(req.appliedVoucherValueVnd)})` : ''}`
        : `Mã voucher CTV đã áp: Đổi ${req.directRedeemPoints} điểm${req.directRedeemValueVnd > 0 ? ` (-${formatVndCompact(req.directRedeemValueVnd)})` : ''}`;
      pill.appendChild(el(doc, 'span', '', labelTxt));
    } else if (!req.isWebChannel) {
      pill.setAttribute('data-ctv-voucher-outside-note', '1');
      pill.appendChild(el(doc, 'span', '', 'Đơn đặt ngoài Web / Zalo: không áp dụng ưu đãi & đổi điểm.'));
    } else {
      pill.setAttribute('data-ctv-voucher-empty-note', '1');
      pill.appendChild(el(doc, 'span', '', 'Ưu đãi CTV (chỉ đọc): CTV không chọn ưu đãi cho yêu cầu này.'));
    }

    const helpBtn = el(doc, 'button', 'tt-ctvr-help-btn', '?');
    helpBtn.type = 'button';
    helpBtn.setAttribute('data-ctv-voucher-help-btn', '1');
    helpBtn.setAttribute('aria-label', 'Quy định ưu đãi và đổi điểm Web-only');
    helpBtn.setAttribute('aria-expanded', 'false');

    const pop = el(doc, 'div', 'tt-ctvr-help-pop');
    pop.setAttribute('data-ctv-voucher-help-popover', '1');
    pop.setAttribute('role', 'region');
    pop.hidden = true;

    const copyP = el(doc, 'div', '', CTV_WEB_ONLY_VOUCHER_HELP_TEXT);
    copyP.setAttribute('data-offer-help-copy', '1');
    const rulesDetail = el(
      doc,
      'div',
      '',
      'Quy chế điểm & hạng: Đơn Web tích 5–7 điểm/đêm theo hạng, ngoài Web 1 điểm/đêm; 1 điểm = 1.000đ. Tối đa 1 voucher/đơn, không cộng dồn, không hoàn tiền mặt.'
    );
    rulesDetail.hidden = true;
    rulesDetail.style.cssText = 'margin-top:6px;padding-top:6px;border-top:1px dashed #CBD5E1;color:#475569';
    const rulesLink = el(doc, 'button', 'tt-ctvr-btn-link', LOYALTY_RULES_LINK_LABEL);
    rulesLink.type = 'button';
    rulesLink.setAttribute('data-loyalty-rules-link', '1');
    rulesLink.style.cssText = 'margin-top:4px;font-size:12px;text-decoration:underline;display:inline-block';
    rulesLink.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (typeof options.onOpenLoyaltyRules === 'function') {
        options.onOpenLoyaltyRules();
        return;
      }
      rulesDetail.hidden = !rulesDetail.hidden;
    });
    pop.append(copyP, rulesLink, rulesDetail);

    helpBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nextOpen = pop.hidden;
      pop.hidden = !nextOpen;
      helpBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    pill.appendChild(helpBtn);
    wrap.append(pill, pop);
    return wrap;
  }

  function buildReadOnlyExpandPanel(req) {
    const box = el(doc, 'div', 'tt-ctvr-expand-detail');
    box.setAttribute('data-ctv-expand-detail', req.requestId);

    const grid = el(doc, 'div', 'tt-ctvr-info-grid');
    const cells = req.shortPrefix === 'GIA'
      ? [
          { lbl: 'CTV gửi yêu cầu', val: [req.ctvName, req.ctvPhone].filter(Boolean).join(' · ') || 'Chưa rõ' },
          { lbl: 'Hạng phòng', val: req.roomsSummary || 'Chưa rõ' },
          { lbl: 'Ngày ở', val: formatCompactDateRange(req.checkIn, req.checkOut) || 'Chưa rõ' },
          { lbl: 'Số khách', val: formatGuestsVi(req) || 'Chưa rõ' },
          { lbl: 'Mã booking liên kết', val: req.linkedOrderCode || 'Chưa tạo booking' }
        ]
      : [
          { lbl: 'CTV gửi yêu cầu', val: [req.ctvName, req.ctvPhone].filter(Boolean).join(' · ') || 'Chưa rõ' },
          { lbl: 'Nhóm yêu cầu', val: CTV_SHORT_PREFIX_LABELS[req.shortPrefix] || 'Góp ý & hỗ trợ' },
          { lbl: 'Mã đơn liên quan', val: req.relatedOrderCode || 'Không có' }
        ];
    for (const c of cells) {
      const cell = el(doc, 'div', 'tt-ctvr-info-cell');
      cell.append(el(doc, 'span', 'tt-ctvr-info-lbl', c.lbl), el(doc, 'span', 'tt-ctvr-info-val', c.val));
      grid.appendChild(cell);
    }
    box.appendChild(grid);

    const qCard = el(doc, 'div', 'tt-ctvr-quote-card');
    qCard.append(
      el(doc, 'span', 'tt-ctvr-quote-title', req.sourceType === 'RETAIL' ? 'Yêu cầu của Khách lẻ' : 'Yêu cầu của CTV'),
      el(doc, 'div', 'tt-ctvr-quote-body', req.note || 'Chưa có mô tả chi tiết.')
    );
    box.appendChild(qCard);

    if (req.isCustomerConfirmed && !req.linkedOrderCode) {
      const confBanner = el(
        doc,
        'div',
        'tt-ctvr-confirmed-banner',
        `Khách đã chốt — chờ Sales xử lý (chưa tạo đơn TIMESBK chính thức)${req.confirmNote ? ` · Ghi chú: ${req.confirmNote}` : ''}`
      );
      confBanner.setAttribute('data-ctv-customer-confirmed-banner', '1');
      box.appendChild(confBanner);
    }

    const delivStrip = buildDeliveryLogStrip(doc, req);
    if (delivStrip) box.appendChild(delivStrip);

    if (req.publicReplies.length > 0) {
      const chat = el(doc, 'div', 'tt-ctvr-chat');
      chat.setAttribute('data-ctv-public-replies', '1');
      for (const rep of req.publicReplies) {
        const bodyTxt = typeof rep === 'string' ? rep : String(rep?.body || rep?.text || rep?.message || '');
        if (!bodyTxt) continue;
        const fromCustomer = isCustomerSideReply(rep);
        const bbl = el(doc, 'div', `tt-ctvr-bubble ${fromCustomer ? 'is-ctv' : 'is-staff'}`);
        bbl.setAttribute('data-reply-direction', fromCustomer ? 'inbound' : 'outbound');
        const bh = el(doc, 'div', 'tt-ctvr-bubble-head');
        const fallbackAuthor = fromCustomer ? (req.sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV') : 'Sales';
        bh.append(el(doc, 'span', '', rep?.authorName || fallbackAuthor), el(doc, 'span', '', formatShortTime(rep?.createdAt)));
        bbl.append(bh, el(doc, 'div', '', bodyTxt));
        chat.appendChild(bbl);
      }
      box.appendChild(chat);
    }
    return box;
  }

  /**
   * Builds Screen 2 (IMG_08 Mobile, IMG_09 Desktop) — or swaps right column to Screen 3 (IMG_10/IMG_11) when Founder clicks Sửa kịch bản inline.
   */
  function buildInlineReplyPanel(req) {
    const panel = el(doc, 'div', 'tt-ctvr-inline-panel');
    panel.setAttribute('data-ctv-inline-reply-panel', req.requestId);
    panel.setAttribute('data-ctv-reply-modal', req.requestId);

    // Left column: Yêu cầu của CTV + History + Internal Note
    const leftCol = el(doc, 'div');
    leftCol.style.display = 'flex';
    leftCol.style.flexDirection = 'column';
    leftCol.style.gap = '10px';

    const quoteCard = el(doc, 'div', 'tt-ctvr-quote-card');
    quoteCard.append(
      el(doc, 'span', 'tt-ctvr-quote-title', req.sourceType === 'RETAIL' ? 'Yêu cầu của Khách lẻ' : 'Yêu cầu của CTV'),
      el(doc, 'div', 'tt-ctvr-quote-body', req.note || req.hotelName || 'Chưa có nội dung chi tiết.')
    );
    const metaLines = [];
    if (req.roomsSummary) metaLines.push(`Hạng phòng: ${req.roomsSummary}`);
    const dt = formatCompactDateRange(req.checkIn, req.checkOut);
    if (dt) metaLines.push(`Ngày ở: ${dt}`);
    const pax = formatGuestsVi(req);
    if (pax) metaLines.push(`Số khách: ${pax}`);
    if (req.ctvName || req.ctvPhone) metaLines.push(`${req.sourceType === 'RETAIL' ? 'Khách' : 'CTV'}: ${[req.ctvName, req.ctvPhone].filter(Boolean).join(' · ')}`);
    if (metaLines.length > 0) {
      quoteCard.appendChild(el(doc, 'div', 'tt-ctvr-row-sub', metaLines.join(' · ')));
    }
    leftCol.appendChild(quoteCard);

    if (req.isCustomerConfirmed && !req.linkedOrderCode) {
      const confBanner = el(
        doc,
        'div',
        'tt-ctvr-confirmed-banner',
        `Khách đã chốt — chờ Sales xử lý (chưa tạo đơn TIMESBK chính thức)${req.confirmNote ? ` · Ghi chú: ${req.confirmNote}` : ''}`
      );
      confBanner.setAttribute('data-ctv-customer-confirmed-banner', '1');
      leftCol.appendChild(confBanner);
    }

    const delivStrip = buildDeliveryLogStrip(doc, req);
    if (delivStrip) leftCol.appendChild(delivStrip);

    if (req.publicReplies.length > 0) {
      const chat = el(doc, 'div', 'tt-ctvr-chat');
      chat.setAttribute('data-ctv-public-replies', '1');
      for (const rep of req.publicReplies) {
        const bodyTxt = typeof rep === 'string' ? rep : String(rep?.body || rep?.text || rep?.message || '');
        if (!bodyTxt) continue;
        const fromCustomer = isCustomerSideReply(rep);
        const bbl = el(doc, 'div', `tt-ctvr-bubble ${fromCustomer ? 'is-ctv' : 'is-staff'}`);
        bbl.setAttribute('data-reply-direction', fromCustomer ? 'inbound' : 'outbound');
        const bh = el(doc, 'div', 'tt-ctvr-bubble-head');
        const fallbackAuthor = fromCustomer ? (req.sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV') : 'Sales';
        bh.append(el(doc, 'span', '', rep?.authorName || fallbackAuthor), el(doc, 'span', '', formatShortTime(rep?.createdAt)));
        bbl.append(bh, el(doc, 'div', '', bodyTxt));
        chat.appendChild(bbl);
      }
      leftCol.appendChild(chat);
    }

    // Yellow internal note box (CTV never sees)
    const intBox = el(doc, 'div', 'tt-ctvr-internal-box');
    intBox.setAttribute('data-ctv-internal-notes-box', '1');
    intBox.appendChild(el(doc, 'span', 'tt-ctvr-internal-title', 'Ghi chú nội bộ · CTV không thấy'));
    if (req.internalNotes.length > 0) {
      for (const n of req.internalNotes) {
        const txt = typeof n === 'string' ? n : String(n?.body || n?.text || '');
        if (txt) intBox.appendChild(el(doc, 'div', 'tt-ctvr-row-sub', txt));
      }
    }
    const intTa = doc.createElement('textarea');
    intTa.className = 'tt-ctvr-textarea';
    intTa.style.minHeight = '48px';
    intTa.setAttribute('data-field', 'internalNote');
    intTa.placeholder = 'Lưu ý nội bộ cho Sales / Quản lý...';
    intTa.value = replyInternalNote;
    intTa.addEventListener('input', () => { replyInternalNote = intTa.value; });
    intBox.appendChild(intTa);
    leftCol.appendChild(intBox);

    // Right column: Screen 3 (Founder Sửa kịch bản inline) OR Screen 2 (Composer)
    const rightCol = el(doc, 'div', 'tt-ctvr-composer-col');
    if (templateEditorMode === 'inline' && templateEditorRowId === req.requestId && isFounderActor() && !isReadOnly()) {
      const edPanel = buildTemplateEditorPanel('inline');
      if (edPanel) rightCol.appendChild(edPanel);
      panel.append(leftCol, rightCol);
      return panel;
    }

    const isGia = req.shortPrefix === 'GIA';
    if (isGia) {
      const secHead = el(doc, 'div', 'tt-ctvr-section-head');
      secHead.appendChild(el(doc, 'span', 'tt-ctvr-section-lbl', 'Phản hồi nhanh'));
      // Founder-only "Sửa kịch bản" button inside Screen 2 (Position 2 of 2 — 0-DOM for Sales!)
      if (isFounderActor() && !isReadOnly()) {
        const inlineEditTplBtn = el(doc, 'button', 'tt-ctvr-btn-ghost');
        inlineEditTplBtn.type = 'button';
        inlineEditTplBtn.style.color = '#9F1239';
        inlineEditTplBtn.setAttribute('data-action', 'open-template-editor-inline');
        inlineEditTplBtn.append(svgIcon(doc, 'edit', 14), el(doc, 'span', '', 'Sửa kịch bản'));
        inlineEditTplBtn.addEventListener('click', () => openTemplateEditor('inline', req.requestId));
        secHead.appendChild(inlineEditTplBtn);
      }
      rightCol.appendChild(secHead);

      // 3 Quick-reply buttons + "Trả lời" button
      const btnRow = el(doc, 'div', 'tt-ctvr-tpl-btn-row');
      for (const preset of [
        { key: 'available', label: 'Còn phòng' },
        { key: 'sold_out', label: 'Hết phòng' },
        { key: 'changed', label: 'Có thay đổi' }
      ]) {
        const active = replySelectedOutcome === preset.key;
        const pBtn = el(doc, 'button', `tt-ctvr-tpl-btn${active ? ' is-active' : ''}`);
        pBtn.type = 'button';
        pBtn.setAttribute('data-quick-outcome', preset.key);
        pBtn.setAttribute('data-request-id', req.requestId);
        pBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        if (active) pBtn.appendChild(svgIcon(doc, 'check', 14));
        pBtn.appendChild(el(doc, 'span', '', preset.label));
        pBtn.addEventListener('click', () => {
          replySelectedOutcome = preset.key;
          replyErrorMsg = '';
          const tpl = founderTemplates[preset.key] || DEFAULT_FOUNDER_REPLY_TEMPLATES[preset.key] || '';
          const filled = sanitizeAndFillCtvReplyTemplate(tpl, req);
          replyDraftText = filled.text;
          pubTa.value = replyDraftText;
          renderListRows();
        });
        btnRow.appendChild(pBtn);
      }

      // "Trả lời" button: STRICTLY PRESERVES existing text in "Nội dung gửi CTV" ([4.4])!
      const manualReplyBtn = el(doc, 'button', `tt-ctvr-tpl-btn${replySelectedOutcome === 'custom' ? ' is-active' : ''}`);
      manualReplyBtn.type = 'button';
      manualReplyBtn.setAttribute('data-action', 'reply-edit-mode');
      manualReplyBtn.setAttribute('data-quick-outcome', 'custom');
      manualReplyBtn.append(svgIcon(doc, 'edit', 14), el(doc, 'span', '', 'Trả lời'));
      manualReplyBtn.addEventListener('click', () => {
        // Keep whatever text is currently in textarea! NEVER clear pubTa.value!
        replyDraftText = pubTa.value;
        replySelectedOutcome = 'custom';
        manualReplyBtn.classList.add('is-active');
        try {
          pubTa.focus();
          const len = pubTa.value.length;
          pubTa.setSelectionRange(len, len);
        } catch (_) {}
      });
      btnRow.appendChild(manualReplyBtn);
      rightCol.appendChild(btnRow);
    } else {
      // HT & BS: free-form reply header (NO 3 room buttons, NO Tạo booking)
      rightCol.appendChild(el(doc, 'span', 'tt-ctvr-section-lbl', 'Phản hồi tự do tới CTV'));
    }

    if (replyErrorMsg) {
      const err = el(doc, 'div', 'tt-ctvr-error', replyErrorMsg);
      err.setAttribute('data-ctv-reply-error', '1');
      rightCol.appendChild(err);
    }

    const pubWrap = el(doc, 'div');
    pubWrap.style.display = 'flex';
    pubWrap.style.flexDirection = 'column';
    pubWrap.style.gap = '6px';
    pubWrap.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Nội dung gửi CTV'));
    const pubTa = doc.createElement('textarea');
    pubTa.className = 'tt-ctvr-textarea';
    pubTa.setAttribute('data-field', 'publicReply');
    pubTa.placeholder = isGia
      ? 'Chọn mẫu phía trên hoặc nhập nội dung phản hồi cho CTV...'
      : 'Nhập nội dung hỗ trợ / phản hồi gửi trực tiếp tới CTV...';
    pubTa.value = replyDraftText;
    pubTa.addEventListener('input', () => { replyDraftText = pubTa.value; });
    pubWrap.appendChild(pubTa);
    rightCol.appendChild(pubWrap);

    // Bottom action row: [Tạo booking (GIA only)] + [Đánh dấu Đã xong] + [Gửi]
    const foot = el(doc, 'div', 'tt-ctvr-composer-foot');
    const leftActs = el(doc, 'div', 'tt-ctvr-composer-actions');
    const rightActs = el(doc, 'div', 'tt-ctvr-composer-actions');
    const isReplying = replyingReqIds.has(req.requestId);

    if (isGia) {
      const hasCustomInlineLoader = typeof options.loadInlineEditor === 'function';
      const bookingBtn = el(
        doc,
        'button',
        'tt-ctvr-btn tt-ctvr-btn-burgundy',
        req.linkedOrderCode ? `Mở đơn ${req.linkedOrderCode}` : 'Tạo đơn'
      );
      bookingBtn.type = 'button';
      bookingBtn.setAttribute('data-action', 'open-inline-booking');
      bookingBtn.setAttribute('data-request-id', req.requestId);
      if (req.linkedOrderCode) bookingBtn.setAttribute('data-booking-linked', req.linkedOrderCode);
      bookingBtn.addEventListener('click', () => {
        if (!hasCustomInlineLoader && (req.linkedOrderCode || typeof props.onOpenDetailedOrder === 'function' || typeof (doc?.defaultView?.__ttOpenOpsDetailedOrder || globalThis?.window?.__ttOpenOpsDetailedOrder) === 'function')) {
          handleCreateOrderFromRequest(req);
          return;
        }
        handleOpenInlineBooking(req);
      });
      leftActs.appendChild(bookingBtn);
    }

    if (!req.isResolved) {
      const doneBtn = el(doc, 'button', 'tt-ctvr-btn', 'Đánh dấu Đã xong');
      doneBtn.type = 'button';
      doneBtn.disabled = isReplying;
      doneBtn.setAttribute('data-action', 'mark-ctv-request-done');
      doneBtn.setAttribute('data-request-id', req.requestId);
      doneBtn.addEventListener('click', () => handleSendReply(req, { publicReply: '', internalNote: '', markDone: true }));
      leftActs.appendChild(doneBtn);
    }

    const sendBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isReplying ? 'Đang gửi...' : 'Gửi');
    sendBtn.type = 'button';
    sendBtn.disabled = isReplying;
    sendBtn.setAttribute('data-action', 'submit-ctv-reply');
    sendBtn.setAttribute('data-request-id', req.requestId);
    sendBtn.addEventListener('click', () => {
      handleSendReply(req, {
        publicReply: pubTa.value,
        internalNote: intTa.value,
        markDone: false,
        availabilityOutcome: replySelectedOutcome
      });
    });
    rightActs.appendChild(sendBtn);

    foot.append(leftActs, rightActs);
    rightCol.appendChild(foot);
    panel.append(leftCol, rightCol);
    return panel;
  }

  function renderListRows() {
    listBody.innerHTML = '';

    if (props.loading && props.requests.length === 0) {
      listBody.appendChild(el(doc, 'div', 'tt-ctvr-empty', 'Đang tải danh sách Yêu cầu CTV...'));
      footBar.innerHTML = '';
      return;
    }
    if (props.error) {
      const box = el(doc, 'div', 'tt-ctvr-empty');
      box.appendChild(el(doc, 'div', '', props.error));
      const retry = el(doc, 'button', 'tt-ctvr-btn', 'Thử lại');
      retry.type = 'button';
      retry.style.marginTop = '8px';
      retry.addEventListener('click', () => props.onReload?.({}));
      box.appendChild(retry);
      listBody.appendChild(box);
      footBar.innerHTML = '';
      return;
    }

    const filtered = getFilteredRequests();
    if (filtered.length === 0) {
      listBody.appendChild(el(doc, 'div', 'tt-ctvr-empty', 'Chưa có yêu cầu CTV nào khớp bộ lọc hiện tại.'));
      footBar.innerHTML = '';
      footBar.append(el(doc, 'span', '', 'Hiển thị 0 yêu cầu'), el(doc, 'span', '', 'Trang 1 / 1'));
      return;
    }

    for (const req of filtered) {
      const wrap = el(doc, 'div', 'tt-ctvr-item-wrap');
      wrap.setAttribute('data-ctv-request-id', req.requestId);
      wrap.setAttribute('data-ctv-request-code', req.displayCode || req.requestCode);
      wrap.setAttribute('data-ctv-short-prefix', req.shortPrefix);
      wrap.setAttribute('data-ctv-request-type', req.requestType);
      wrap.setAttribute('data-ctv-code-kind', req.codeKind);
      wrap.setAttribute('data-ctv-source-type', req.sourceType);

      const row = el(doc, 'article', 'tt-ctvr-row');
      const isReplyOpen = openReplyRowId === req.requestId;
      const isDetailExpanded = expandedDetailId === req.requestId && !isReplyOpen;
      const isBusy = busyReqIds.has(req.requestId);

      // Col 1: Yêu cầu (Short code + Source Badge CTV/Khách lẻ + Group label — visible on Desktop & Mobile)
      const colReq = el(doc, 'div', 'tt-ctvr-col-req');
      const codeRow = el(doc, 'div', 'tt-ctvr-code-row');
      const codeSpan = el(doc, 'span', 'tt-ctvr-code', req.displayCode);
      codeSpan.setAttribute('data-ctv-display-code', req.displayCode);
      const srcBadge = el(
        doc,
        'span',
        `tt-ctvr-source-badge ${req.sourceType === 'RETAIL' ? 'is-retail' : 'is-ctv'}`,
        req.sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV'
      );
      srcBadge.setAttribute('data-ctv-source-badge', req.sourceType);
      codeRow.append(codeSpan, srcBadge);
      const grpSub = el(doc, 'span', 'tt-ctvr-group-sub', CTV_SHORT_PREFIX_LABELS[req.shortPrefix] || 'Hỏi giá / Booking');
      colReq.append(codeRow, grpSub);

      // Col 2: Nội dung
      const colContent = el(doc, 'div', 'tt-ctvr-col-content');
      const titleTxt = req.shortPrefix === 'GIA'
        ? req.hotelName
        : (req.supportTypeLabel || req.hotelName);
      colContent.appendChild(el(doc, 'h3', 'tt-ctvr-row-title', titleTxt));

      const subParts = [];
      if (req.ctvName) subParts.push(req.ctvName);
      if (req.shortPrefix === 'GIA') {
        const dt = formatCompactDateRange(req.checkIn, req.checkOut);
        if (dt) subParts.push(dt);
        const pax = formatGuestsVi(req);
        if (pax) subParts.push(pax);
        if (req.linkedOrderCode) subParts.push(`Đơn ${req.linkedOrderCode}`);
      } else if (req.note) {
        subParts.push(req.note.slice(0, 90));
      }
      if (subParts.length > 0) {
        colContent.appendChild(el(doc, 'div', 'tt-ctvr-row-sub', subParts.join(' · ')));
      }

      const roVoucherBadge = buildReadOnlyVoucherBadge(req, { showOutsideNote: false });
      if (roVoucherBadge) colContent.appendChild(roVoucherBadge);

      // Col 3: CTV gửi lúc (strictly createdAt)
      const colTime = el(doc, 'div', 'tt-ctvr-col-time');
      colTime.setAttribute('data-ctv-sent-at', req.requestId);
      colTime.append(svgIcon(doc, 'clock', 14), el(doc, 'span', '', formatSentAtVn(req.createdAt) || 'Vừa gửi'));

      // Col 4: Phụ trách
      const ownerLabel = getAssigneeDisplayForActor(req, props.actor);
      const colOwner = el(doc, 'div', `tt-ctvr-col-owner${ownerLabel === 'Bạn phụ trách' ? ' is-self' : ''}`);
      colOwner.setAttribute('data-ctv-row-owner', req.requestId);
      colOwner.append(svgIcon(doc, 'user', 14), el(doc, 'span', '', ownerLabel));

      // Col 5: Trạng thái (+ mobile × close button when Screen 2 open)
      const colStatus = el(doc, 'div', 'tt-ctvr-col-status');
      const stMeta = getStatusBadgeMeta(req);
      const stPill = el(doc, 'span', `tt-ctvr-status-pill ${stMeta.cls}`, stMeta.label);
      stPill.setAttribute('data-ctv-row-status', req.requestId);
      if (stMeta.overdue) stPill.setAttribute('data-ctv-overdue-30m', '1');
      colStatus.appendChild(stPill);
      if (isReplyOpen) {
        const mobileX = el(doc, 'button', 'tt-ctvr-mobile-close', '×');
        mobileX.type = 'button';
        mobileX.setAttribute('aria-label', 'Đóng khung phản hồi');
        mobileX.setAttribute('data-action', 'close-inline-reply-mobile');
        mobileX.addEventListener('click', closeInlineReply);
        colStatus.appendChild(mobileX);
      }

      // Col 6: Thao tác ("Chi tiết" + "Nhận & phản hồi" / "Phản hồi" / "Đóng")
      const colActions = el(doc, 'div', 'tt-ctvr-col-actions');
      if (isReplyOpen) {
        const closeBtn = el(doc, 'button', 'tt-ctvr-btn-ghost', 'Đóng');
        closeBtn.type = 'button';
        closeBtn.setAttribute('data-action', 'close-inline-reply');
        closeBtn.addEventListener('click', closeInlineReply);
        colActions.appendChild(closeBtn);
      } else {
        const detailToggleBtn = el(doc, 'button', 'tt-ctvr-btn-ghost');
        detailToggleBtn.type = 'button';
        detailToggleBtn.setAttribute('data-action', 'toggle-expand-detail');
        detailToggleBtn.setAttribute('data-request-id', req.requestId);
        detailToggleBtn.setAttribute('aria-expanded', isDetailExpanded ? 'true' : 'false');
        detailToggleBtn.append(
          el(doc, 'span', '', 'Chi tiết'),
          svgIcon(doc, isDetailExpanded ? 'chevronUp' : 'chevronDown', 14)
        );
        detailToggleBtn.addEventListener('click', () => {
          // IMPORTANT: Expanding Chi tiết MUST NEVER claim the request!
          expandedDetailId = expandedDetailId === req.requestId ? '' : req.requestId;
          renderListRows();
        });
        colActions.appendChild(detailToggleBtn);

        if (!isReadOnly() && req.shortPrefix === 'GIA') {
          if (req.linkedOrderCode) {
            const openOrdBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-burgundy', `Mở đơn ${req.linkedOrderCode}`);
            openOrdBtn.type = 'button';
            openOrdBtn.setAttribute('data-action', 'open-linked-order');
            openOrdBtn.setAttribute('data-request-id', req.requestId);
            openOrdBtn.setAttribute('data-booking-linked', req.linkedOrderCode);
            openOrdBtn.addEventListener('click', () => handleOpenLinkedOrderDirect(req));
            colActions.appendChild(openOrdBtn);
          } else {
            const createOrdBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-burgundy', 'Tạo đơn');
            createOrdBtn.type = 'button';
            createOrdBtn.setAttribute('data-action', 'create-order-from-request');
            createOrdBtn.setAttribute('data-request-id', req.requestId);
            createOrdBtn.addEventListener('click', () => handleCreateOrderFromRequest(req));
            colActions.appendChild(createOrdBtn);
          }
        }

        if (!isReadOnly() && !req.isResolved) {
          if (!req.isClaimed) {
            const claimBtn = el(
              doc,
              'button',
              'tt-ctvr-btn tt-ctvr-btn-primary',
              isBusy ? 'Đang nhận...' : 'Nhận & phản hồi'
            );
            claimBtn.type = 'button';
            claimBtn.disabled = isBusy;
            claimBtn.setAttribute('data-action', 'claim-ctv-request');
            claimBtn.setAttribute('data-request-id', req.requestId);
            claimBtn.addEventListener('click', () => handleAtomicClaimAndOpenReply(req));
            colActions.appendChild(claimBtn);
          } else {
            const replyBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', 'Phản hồi');
            replyBtn.type = 'button';
            replyBtn.setAttribute('data-action', 'open-inline-reply');
            replyBtn.setAttribute('data-request-id', req.requestId);
            replyBtn.addEventListener('click', () => openInlineReplyFor(req));
            colActions.appendChild(replyBtn);
          }
        }
      }

      row.append(colReq, colContent, colTime, colOwner, colStatus, colActions);
      wrap.appendChild(row);

      if (isDetailExpanded) {
        wrap.appendChild(buildReadOnlyExpandPanel(req));
      }
      if (isReplyOpen) {
        wrap.appendChild(buildInlineReplyPanel(req));
      }

      // M04.2 Inline Booking Editor Slot directly below the request card (same page, zero navigation!)
      if (openBookingRowId === req.requestId && req.shortPrefix === 'GIA' && mountedBookingHostEl && mountedBookingRowId === req.requestId) {
        wrap.appendChild(mountedBookingHostEl);
      }

      listBody.appendChild(wrap);
    }

    footBar.innerHTML = '';
    footBar.append(
      el(doc, 'span', '', `Hiển thị ${filtered.length} yêu cầu`),
      el(doc, 'span', '', 'Trang 1 / 1')
    );
  }

  function renderStandaloneDetailView() {
    detailShell.innerHTML = '';
    const req = props.requests.find((r) => (
      r.requestId === activeDetailId
      || r.shortCode === activeDetailId
      || r.requestCode === activeDetailId
    ));
    if (!req) {
      const bBtn = el(doc, 'button', 'tt-ctvr-btn-link', '‹ Quay lại Yêu cầu CTV');
      bBtn.type = 'button';
      bBtn.setAttribute('data-action', 'back-to-ctv-list');
      bBtn.addEventListener('click', backToList);
      detailShell.append(bBtn, el(doc, 'div', 'tt-ctvr-empty', 'Không tìm thấy chi tiết yêu cầu này.'));
      return;
    }

    const panel = el(doc, 'section', 'tt-ctvr-panel');
    panel.setAttribute('data-ctv-detail-view', req.requestId);
    panel.setAttribute('data-ctv-detail-type', req.requestType);

    const bBtn = el(doc, 'button', 'tt-ctvr-btn-link', '‹ Quay lại Yêu cầu CTV');
    bBtn.type = 'button';
    bBtn.style.alignSelf = 'flex-start';
    bBtn.setAttribute('data-action', 'back-to-ctv-list');
    bBtn.addEventListener('click', backToList);
    panel.appendChild(bBtn);

    panel.appendChild(el(doc, 'h2', 'tt-ctvr-page-title', `${req.displayCode} · ${req.hotelName}`));
    const detailVoucher = buildReadOnlyVoucherBadge(req, { showOutsideNote: true, showEmptyWebNote: true });
    if (detailVoucher) panel.appendChild(detailVoucher);
    panel.appendChild(buildReadOnlyExpandPanel(req));

    // Preserved controls for programmatic openDetail() callers (composer + status/assignee meta updates)
    if (!isReadOnly()) {
      const metaRow = el(doc, 'div', 'tt-ctvr-filter-panel');
      metaRow.hidden = false;

      const statusSel = doc.createElement('select');
      statusSel.className = 'tt-ctvr-select';
      statusSel.setAttribute('data-field', 'detailStatus');
      for (const s of ['Chờ xử lý', 'Đang xử lý', 'Chờ khách chốt', 'Hoàn tất']) {
        const o = doc.createElement('option');
        o.value = s;
        o.textContent = s;
        statusSel.appendChild(o);
      }
      statusSel.value = req.isResolved ? 'Hoàn tất' : (req.isInProgress ? 'Đang xử lý' : 'Chờ xử lý');
      statusSel.addEventListener('change', () => {
        if (props.client && typeof props.client.updateCtvRequestMeta === 'function') {
          props.client.updateCtvRequestMeta({ requestId: req.requestId, status: statusSel.value }).catch(() => {});
        }
      });

      const assigneeSelDet = doc.createElement('select');
      assigneeSelDet.className = 'tt-ctvr-select';
      assigneeSelDet.setAttribute('data-field', 'detailAssignee');
      const curOwnerEmail = String(req.claimedByEmail || req.assignedSalesEmail || '').trim().toLowerCase();
      const seenOwners = new Set();
      const pushOpt = (email, label) => {
        const norm = String(email || '').trim().toLowerCase();
        if (seenOwners.has(norm)) return;
        seenOwners.add(norm);
        const o = doc.createElement('option');
        o.value = norm;
        o.textContent = label || norm || 'Chờ phân công';
        assigneeSelDet.appendChild(o);
      };
      pushOpt(curOwnerEmail, getAssigneeDisplayForActor(req, props.actor));
      if (!isSalesOnlyActor()) {
        pushOpt('', 'Chờ phân công');
        for (const r of props.requests) {
          const em = String(r.claimedByEmail || r.assignedSalesEmail || '').trim().toLowerCase();
          if (em) pushOpt(em, getAssigneeDisplayForActor(r, props.actor));
        }
      }
      assigneeSelDet.value = curOwnerEmail;
      assigneeSelDet.disabled = isSalesOnlyActor();
      assigneeSelDet.addEventListener('change', () => {
        if (isSalesOnlyActor()) return;
        const nextEmail = String(assigneeSelDet.value || '').trim().toLowerCase();
        const selOpt = assigneeSelDet.options[assigneeSelDet.selectedIndex];
        const nextName = selOpt ? String(selOpt.textContent || '').trim() : '';
        if (props.client && typeof props.client.updateCtvRequestMeta === 'function') {
          props.client.updateCtvRequestMeta({
            requestId: req.requestId,
            assignedSalesEmail: nextEmail,
            assignedSalesName: nextEmail ? nextName : 'Chờ phân công'
          }).catch(() => {});
        }
      });

      metaRow.append(statusSel, assigneeSelDet);
      panel.appendChild(metaRow);

      const detPubTa = doc.createElement('textarea');
      detPubTa.className = 'tt-ctvr-textarea';
      detPubTa.setAttribute('data-field', 'detailPublicReply');
      detPubTa.placeholder = 'Nhập phản hồi gửi tới CTV...';
      panel.appendChild(detPubTa);
    }

    detailShell.appendChild(panel);
  }

  function openDetail(requestId) {
    activeDetailId = String(requestId || '').trim();
    viewMode = 'detail';
    renderCurrentMode();
  }

  function backToList() {
    viewMode = 'list';
    activeDetailId = '';
    renderCurrentMode();
  }

  function renderCurrentMode() {
    if (destroyed) return;
    if (viewMode === 'detail' && activeDetailId) {
      listShell.hidden = true;
      detailShell.hidden = false;
      renderStandaloneDetailView();
    } else {
      detailShell.hidden = true;
      listShell.hidden = false;
      renderControls();
      renderListRows();
    }
  }

  renderCurrentMode();

  // M34.01: Real-time auto-refresh when adaptive notif stamp changes or Web Push arrives (zero manual reload)
  let liveReloadInFlight = false;
  let liveReloadQueued = false;
  const handleLiveNotifRefresh = async () => {
    if (destroyed) return;
    if (liveReloadInFlight) {
      liveReloadQueued = true;
      return;
    }
    liveReloadInFlight = true;
    try {
      do {
        liveReloadQueued = false;
        await reloadAfterMutation();
        if (!destroyed) renderCurrentMode();
      } while (liveReloadQueued && !destroyed);
    } catch (_) {
    } finally {
      liveReloadInFlight = false;
    }
  };
  const winRef = doc.defaultView || globalThis.window;
  if (winRef && typeof winRef.addEventListener === 'function') {
    winRef.addEventListener('tt:notif-stamp-changed', handleLiveNotifRefresh);
    winRef.addEventListener('tt:push-arrived', handleLiveNotifRefresh);
  }

  return {
    update(nextOpts = {}) {
      if (destroyed) return;
      if (nextOpts.nowMs !== undefined && Number.isFinite(Number(nextOpts.nowMs))) {
        props.nowMs = Number(nextOpts.nowMs);
      }
      if (Array.isArray(nextOpts.requests)) {
        props.requests = dedupeNormalizedCtvRequests(nextOpts.requests, props.nowMs);
      }
      if (nextOpts.counts !== undefined) props.counts = nextOpts.counts;
      if (nextOpts.loading !== undefined) props.loading = Boolean(nextOpts.loading);
      if (nextOpts.error !== undefined) props.error = String(nextOpts.error || '');
      if (nextOpts.statusFilter !== undefined) props.statusFilter = normalizeStatusTab(nextOpts.statusFilter);
      if (nextOpts.searchQuery !== undefined) props.searchQuery = String(nextOpts.searchQuery || '');
      renderCurrentMode();
    },
    openDetail,
    backToList,
    destroy() {
      destroyed = true;
      if (winRef && typeof winRef.removeEventListener === 'function') {
        winRef.removeEventListener('tt:notif-stamp-changed', handleLiveNotifRefresh);
        winRef.removeEventListener('tt:push-arrived', handleLiveNotifRefresh);
      }
      destroyInlineBookingEditor();
      hostEl.innerHTML = '';
    }
  };
}
