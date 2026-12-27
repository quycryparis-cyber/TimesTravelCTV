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
  LOYALTY_RULES_LINK_LABEL
} from '../FirestoreCatalog.js';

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
  web: 'Gửi trên Web',
  email: 'Gửi Email Sales',
  zalo: 'Gửi qua Zalo'
});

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
  quoteCode = '',
  cartLines = null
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

const NET_LINE_PATTERN =
  /(?:^|[\s\-|*;(])(gi[aá]\s*net|net\s*(?:ncc|nh[aà]\s*cung\s*c[aấ]p|price|cost|rate|total|ph[oò]ng|g[oố]c|đ[oơ]n\s*v[iị])|unitnet|itemnettotal|linenettotal|totalnet|net_price|unit_net|item_net|gi[aá]\s*g[oố]c\s*ncc|gi[aá]\s*nh[aậ]p(?:\s*ncc)?|chi\s*ph[ií]\s*ncc|gi[aá]\s*v[oố]n\s*ncc|l[oợ]i\s*nhu[aậ]n\s*n[oộ]i\s*b[oộ]|\bnet\s*[:=]\s*[\d.,]+)/i;

const INLINE_NET_CLAUSE_PATTERN =
  /\s*[\(\[]\s*(?:gi[aá]\s*net|net(?:\s*ncc|\s*price|\s*cost)?|unitnet|itemnettotal|gi[aá]\s*g[oố]c\s*ncc|gi[aá]\s*nh[aậ]p)\s*[:=]?\s*[^\)\]]*[\)\]]/gi;

const FORBIDDEN_NET_OBJECT_KEY =
  /^(?:unitnet|itemnettotal|linenettotal|totalnet|netprice|netcost|suppliernet|nccnet|net_price|unit_net|item_net|profit|margin|internalnet|basecost|gianet)$/i;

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
  width: min(620px, calc(100vw - 24px));
  max-width: 100%;
  max-height: calc(100dvh - 24px);
  margin: auto;
  padding: 0;
  border: 1px solid #d4e1db;
  border-radius: 16px;
  background: #ffffff;
  color: #162621;
  box-shadow: 0 20px 50px rgba(15, 36, 30, 0.24);
  overflow: hidden;
  font-family: inherit;
}
dialog.tt-sbm-dialog::backdrop {
  background: rgba(15, 36, 30, 0.48);
  backdrop-filter: blur(2px);
}
.tt-sbm-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 24px);
}
.tt-sbm-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 12px;
  background: #f3f8f6;
  border-bottom: 1px solid #dce8e2;
}
.tt-sbm-title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 700;
  color: #12332b;
  line-height: 1.3;
}
.tt-sbm-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.tt-sbm-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 700;
  background: #e2efe9;
  color: #163a32;
}
.tt-sbm-badge--quote {
  background: #fef3c7;
  color: #92400e;
}
.tt-sbm-close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid #cbd9d2;
  background: #ffffff;
  color: #314b43;
  cursor: pointer;
}
.tt-sbm-body {
  padding: 14px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tt-sbm-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
@media (max-width: 600px) {
  .tt-sbm-grid { grid-template-columns: 1fr; }
  dialog.tt-sbm-dialog {
    width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    border-radius: 14px;
  }
}
.tt-sbm-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  font-weight: 600;
  color: #254038;
}
.tt-sbm-field input,
.tt-sbm-field select,
.tt-sbm-field textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #c6d7cf;
  border-radius: 10px;
  padding: 9px 11px;
  font: inherit;
  font-weight: 400;
  font-size: 0.9rem;
  color: #162621;
  background: #ffffff;
}
.tt-sbm-field textarea {
  min-height: 168px;
  resize: vertical;
  line-height: 1.48;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.85rem;
}
.tt-sbm-hint {
  margin: 0;
  font-size: 0.78rem;
  font-weight: 400;
  color: #4f6b62;
}
.tt-sbm-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #92400e;
  font-size: 0.84rem;
  line-height: 1.4;
}
.tt-sbm-warning[hidden] { display: none; }
.tt-sbm-status {
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 0.85rem;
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
  padding: 12px 18px 16px;
  border-top: 1px solid #dce8e2;
  background: #fafcfb;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-sbm-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 600px) {
  .tt-sbm-actions { grid-template-columns: 1fr; }
}
.tt-sbm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 42px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid #c6d7cf;
  background: #ffffff;
  color: #163a32;
  font: inherit;
  font-size: 0.87rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-sbm-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.tt-sbm-btn--web {
  background: #163a32;
  border-color: #163a32;
  color: #ffffff;
}
.tt-sbm-btn--email {
  background: #edf5f1;
  border-color: #9fc2b3;
  color: #12332b;
}
.tt-sbm-btn--zalo {
  background: #0068ff;
  border-color: #0068ff;
  color: #ffffff;
}
.tt-sbm-secondary-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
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
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 8px;
  border-top: 1px dashed #d4e1db;
}
.tt-sbm-hotline-label {
  font-size: 0.8rem;
  color: #3f5c53;
  font-weight: 600;
}
.tt-sbm-hotline-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-sbm-hotline-link,
.tt-sbm-zalo-oa-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 34px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 0.82rem;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}
.tt-sbm-hotline-link {
  background: #163a32;
  border: 1px solid #163a32;
  color: #ffffff;
}
.tt-sbm-zalo-oa-link {
  background: #eff6ff;
  border: 1px solid #0068ff;
  color: #0052cc;
}
.tt-sbm-voucher-box {
  border: 1px solid #d4e1db;
  border-radius: 12px;
  padding: 10px 12px;
  background: #f8fbf9;
  display: flex;
  flex-direction: column;
  gap: 8px;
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
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 1px solid #9fc2b3;
  background: #ffffff;
  color: #12332b;
  font-size: 0.78rem;
  font-weight: 800;
  cursor: pointer;
}
.tt-sbm-help-popover {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #c6d7cf;
  background: #ffffff;
  color: #254038;
  font-size: 0.8rem;
  line-height: 1.45;
}
.tt-sbm-help-popover[hidden] { display: none; }
`;

function ensureModalStyles(doc) {
  if (!doc || !doc.head || doc.getElementById(MODAL_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = MODAL_STYLE_ID;
  st.textContent = MODAL_CSS;
  doc.head.appendChild(st);
}

function makeSvgIcon(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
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
  }
  return svg;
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

  const salesState = normalizeSalesList(
    opts.activeSalesList,
    opts.assignedSalesEmail || '',
    opts.assignedSalesName || ''
  );

  const rawVouchers = Array.isArray(opts.availableVouchers)
    ? opts.availableVouchers
    : (Array.isArray(opts.vouchers) ? opts.vouchers : []);
  const usablePoints = Math.max(0, Math.floor(Number(opts.usablePoints ?? opts.loyaltySummary?.usablePoints ?? 0) || 0));
  const pointDebt = Math.max(0, Math.floor(Number(opts.pointDebt ?? opts.loyaltySummary?.pointDebt ?? 0) || 0));
  const isCtvLoggedIn = Boolean(
    opts.isCtvLoggedIn === true
    || String(opts.ctvUid || '').trim()
    || String(opts.ctvCode || '').trim()
    || String(opts.ctvEmail || '').trim()
    || rawVouchers.length > 0
    || usablePoints > 0
  );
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

  const state = {
    requestId: draft.requestId,
    idempotencyKey: draft.idempotencyKey,
    entryPoint: draft.entryPoint,
    quoteCode: draft.quoteCode,
    guestName: draft.guestName,
    bodyText: draft.bodyText,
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
    lastResponse: null
  };

  const dialog = doc.createElement('dialog');
  dialog.id = MODAL_DOM_ID;
  dialog.className = 'tt-sbm-dialog';
  dialog.dataset.entryPoint = draft.entryPoint;
  dialog.dataset.requestId = state.requestId;
  dialog.setAttribute('aria-label', `Gửi yêu cầu đặt dịch vụ - ${draft.entryPointLabel}`);

  const shell = doc.createElement('div');
  shell.className = 'tt-sbm-shell';

  // Header
  const header = doc.createElement('div');
  header.className = 'tt-sbm-header';
  const headLeft = doc.createElement('div');
  const titleEl = doc.createElement('h3');
  titleEl.className = 'tt-sbm-title';
  titleEl.textContent = `Gửi yêu cầu đặt dịch vụ · ${draft.entryPointLabel}`;
  const badges = doc.createElement('div');
  badges.className = 'tt-sbm-badges';
  const reqBadge = doc.createElement('span');
  reqBadge.className = 'tt-sbm-badge';
  reqBadge.dataset.ttSbm = 'request-id-badge';
  reqBadge.textContent = `Mã YC: ${state.requestId}`;
  badges.appendChild(reqBadge);
  if (draft.quoteCode) {
    const quoteBadge = doc.createElement('span');
    quoteBadge.className = 'tt-sbm-badge tt-sbm-badge--quote';
    quoteBadge.dataset.ttSbm = 'quote-code-badge';
    quoteBadge.textContent = `Báo giá: ${draft.quoteCode}`;
    badges.appendChild(quoteBadge);
  }
  if (Array.isArray(draft.cartLines) && draft.cartLines.length > 0) {
    const cartBadge = doc.createElement('span');
    cartBadge.className = 'tt-sbm-badge';
    cartBadge.dataset.ttSbm = 'cart-count-badge';
    cartBadge.textContent = `${draft.cartLines.length} dịch vụ từ giỏ`;
    badges.appendChild(cartBadge);
  }
  headLeft.append(titleEl, badges);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'tt-sbm-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.appendChild(makeSvgIcon(doc, 'close'));
  header.append(headLeft, closeBtn);

  // Body
  const body = doc.createElement('div');
  body.className = 'tt-sbm-body';

  const topGrid = doc.createElement('div');
  topGrid.className = 'tt-sbm-grid';

  // Sales Selector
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
  const salesHint = doc.createElement('p');
  salesHint.className = 'tt-sbm-hint';
  salesHint.textContent = salesState.hasAssignedActiveSales
    ? 'Mặc định gửi Sales phụ trách của bạn; có thể đổi sang Sales khác.'
    : 'Chưa gán Sales cố định — chọn Sales phụ trách hoặc Hàng chờ Quản trị.';
  salesField.appendChild(salesHint);

  // Optional Guest Name (T21-M16E: exact 3 visible fields)
  const guestField = doc.createElement('label');
  guestField.className = 'tt-sbm-field';
  guestField.textContent = 'Tên khách (tùy chọn)';
  const guestInput = doc.createElement('input');
  guestInput.type = 'text';
  guestInput.maxLength = 120;
  guestInput.value = state.guestName;
  guestInput.placeholder = 'VD: Anh Nguyễn Minh Quân';
  guestInput.dataset.ttSbm = 'guest-name';
  guestField.appendChild(guestInput);
  const guestHint = doc.createElement('p');
  guestHint.className = 'tt-sbm-hint';
  guestHint.textContent = 'Tự động đính kèm vào yêu cầu gửi Sales.';
  guestField.appendChild(guestHint);

  topGrid.append(salesField, guestField);

  // v6.10.7 (T26-M02): Web-only CTV Self-Select Voucher / Direct Point-Redeem (max 1 per order)
  let voucherSelect = null;
  let voucherSelectedNote = null;
  let voucherBox = null;
  if (isCtvLoggedIn) {
    voucherBox = doc.createElement('div');
    voucherBox.className = 'tt-sbm-voucher-box';
    voucherBox.dataset.ttSbm = 'ctv-voucher-box';

    const vHead = doc.createElement('div');
    vHead.className = 'tt-sbm-voucher-head';
    const vTitle = doc.createElement('span');
    vTitle.className = 'tt-sbm-field';
    vTitle.textContent = 'Áp dụng ưu đãi trên Web (1 voucher hoặc 1 mức đổi điểm)';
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
    voucherSelect.dataset.ttSbm = 'voucher-select';
    voucherSelect.style.cssText = 'width:100%;box-sizing:border-box;border:1px solid #c6d7cf;border-radius:10px;padding:8px 10px;font:inherit;font-size:0.88rem;background:#fff;color:#162621';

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

    voucherSelectedNote = doc.createElement('p');
    voucherSelectedNote.className = 'tt-sbm-hint';
    voucherSelectedNote.dataset.ttSbm = 'voucher-selected-note';
    voucherSelectedNote.textContent = 'Chỉ áp dụng khi bấm "Gửi trên Web"; đơn gửi qua Zalo không áp dụng ưu đãi.';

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
          voucherSelectedNote.textContent = `Đã chọn voucher ${found.code} (-${formatVndPrice(found.valueVnd)}) cho đơn Web. Không cộng dồn, không áp khi gửi qua Zalo.`;
          return;
        }
      } else if (val.startsWith('redeem:')) {
        const pts = Number(val.slice('redeem:'.length));
        const tier = DIRECT_REDEEM_TIERS.find((t) => t.points === pts);
        if (tier && pointDebt === 0 && usablePoints >= tier.points) {
          state.directRedeemPoints = tier.points;
          state.directRedeemValueVnd = tier.valueVnd;
          voucherSelectedNote.textContent = `Đã chọn đổi trực tiếp ${tier.points} điểm (-${formatVndPrice(tier.valueVnd)}) cho đơn Web. Không cộng dồn, không áp khi gửi qua Zalo.`;
          return;
        }
      }
      voucherSelectedNote.textContent = 'Chỉ áp dụng khi bấm "Gửi trên Web"; đơn gửi qua Zalo không áp dụng ưu đãi.';
    };
    voucherSelect.addEventListener('change', syncVoucherChoice);

    voucherBox.append(vHead, vHelpPop, voucherSelect, voucherSelectedNote);
  }

  // Editable Mail-Style Textarea
  const textField = doc.createElement('label');
  textField.className = 'tt-sbm-field';
  textField.textContent = 'Nội dung gửi Sales';
  const textarea = doc.createElement('textarea');
  textarea.dataset.ttSbm = 'body-textarea';
  textarea.maxLength = 4000;
  textarea.placeholder = CTV_DIRECT_REQUEST_PLACEHOLDER;
  textarea.value = state.bodyText;
  textField.appendChild(textarea);

  // Manual-Edit Mismatch Warning (non-blocking)
  const warnBox = doc.createElement('div');
  warnBox.className = 'tt-sbm-warning';
  warnBox.dataset.ttSbm = 'mismatch-warning';
  warnBox.setAttribute('role', 'alert');
  warnBox.hidden = true;
  const warnTextEl = doc.createElement('span');
  warnTextEl.textContent = MANUAL_EDIT_MISMATCH_WARNING;
  warnBox.append(makeSvgIcon(doc, 'warn'), warnTextEl);

  // Delivery Status Box
  const statusBox = doc.createElement('div');
  statusBox.className = 'tt-sbm-status';
  statusBox.dataset.ttSbm = 'status-box';
  statusBox.setAttribute('role', 'status');
  statusBox.hidden = true;

  if (voucherBox) {
    body.append(topGrid, voucherBox, textField, warnBox, statusBox);
  } else {
    body.append(topGrid, textField, warnBox, statusBox);
  }

  // Footer with 3 delivery channel buttons
  const footer = doc.createElement('div');
  footer.className = 'tt-sbm-footer';
  const actionsRow = doc.createElement('div');
  actionsRow.className = 'tt-sbm-actions';

  const makeChannelBtn = (channel, label, cls) => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `tt-sbm-btn ${cls}`;
    btn.dataset.ttSbm = `btn-${channel}`;
    btn.dataset.channel = channel;
    const span = doc.createElement('span');
    span.textContent = label;
    btn.append(makeSvgIcon(doc, channel), span);
    return btn;
  };

  const btnWeb = makeChannelBtn('web', CHANNEL_LABELS.web, 'tt-sbm-btn--web');
  const btnEmail = makeChannelBtn('email', CHANNEL_LABELS.email, 'tt-sbm-btn--email');
  const btnZalo = makeChannelBtn('zalo', CHANNEL_LABELS.zalo, 'tt-sbm-btn--zalo');
  actionsRow.append(btnWeb, btnEmail, btnZalo);

  const secondaryRow = doc.createElement('div');
  secondaryRow.className = 'tt-sbm-secondary-row';
  const idHint = doc.createElement('span');
  idHint.className = 'tt-sbm-hint';
  idHint.textContent = 'Cả 3 kênh dùng chung 1 Mã yêu cầu & đều bật chuông thông báo cho Sales.';
  const copyBtn = doc.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'tt-sbm-copy-btn';
  copyBtn.dataset.ttSbm = 'btn-copy';
  copyBtn.textContent = 'Sao chép nội dung';
  secondaryRow.append(idHint, copyBtn);

  const hotlineCfg = getCompanyHotline(opts.directory || null);
  const zaloOaCfg = getCompanyZaloOa(opts.directory || null);
  const hotlineRow = doc.createElement('div');
  hotlineRow.className = 'tt-sbm-hotline-row';
  hotlineRow.dataset.ttSbm = 'hotline-oa-row';
  const hotlineLabel = doc.createElement('span');
  hotlineLabel.className = 'tt-sbm-hotline-label';
  hotlineLabel.textContent = `Hỗ trợ trực tiếp (${hotlineCfg.display}):`;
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

  footer.append(actionsRow, secondaryRow, hotlineRow);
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

  const setButtonsDisabled = (flag) => {
    btnWeb.disabled = flag;
    btnEmail.disabled = flag;
    btnZalo.disabled = flag;
  };

  const getSelectedSalesRecord = () => {
    const val = salesSelect.value;
    if (!val || val === ADMIN_QUEUE_VALUE) {
      return { email: '', name: 'Chờ Quản trị phân công', zaloPhone: '', phone: '', isAdminQueue: true };
    }
    const found = salesState.sales.find((s) => s.email === val);
    return found ? { ...found, isAdminQueue: false } : { email: val, name: val, zaloPhone: '', phone: '', isAdminQueue: false };
  };

  const buildStandardOutgoingText = (rawBody, salesRec, cleanGuest) => {
    return buildCtvRequestStandardText({
      bodyText: rawBody,
      requestId: state.requestId,
      ctvName: normalizeBookingTextNfc(opts.ctvName || opts.name || '').trim(),
      ctvCode: String(opts.ctvCode || '').trim(),
      ctvPhone: String(opts.phone || opts.ctvPhone || '').trim(),
      salesLabel: salesRec?.name || '',
      guestName: cleanGuest,
      quoteCode: draft.quoteCode,
      cartLines: draft.cartLines
    });
  };

  const buildPayloadForChannel = (channel) => {
    const cleanBody = stripNetPriceLinesFromBookingText(textarea.value);
    const salesRec = getSelectedSalesRecord();
    const cleanGuest = stripNetPriceLinesFromBookingText(guestInput.value).replace(/\r?\n/g, ' ').trim();
    const mismatch = draft.directCornerMode
      ? { diverged: false, reasons: [] }
      : detectManualEditMismatch(cleanBody, draft.structuredSnapshot);
    state.manualEditDiverged = mismatch.diverged;
    state.mismatchReasons = mismatch.reasons;
    const standardBodyText = buildStandardOutgoingText(cleanBody, salesRec, cleanGuest);

    const canAttachWebVoucher = channel === 'web' && isCtvLoggedIn;
    const appliedVoucherCode = canAttachWebVoucher ? state.appliedVoucherCode : '';
    const appliedVoucherSourceType = canAttachWebVoucher ? state.appliedVoucherSourceType : '';
    const appliedVoucherValueVnd = canAttachWebVoucher ? state.appliedVoucherValueVnd : 0;
    const directRedeemPoints = canAttachWebVoucher ? state.directRedeemPoints : 0;
    const directRedeemValueVnd = canAttachWebVoucher ? state.directRedeemValueVnd : 0;

    return {
      intent: opts.intent || opts.requestKind || 'CONFIRM_BOOKING',
      requestKind: opts.intent || opts.requestKind || 'CONFIRM_BOOKING',
      entryPoint: draft.entryPoint,
      channel,
      clientRequestId: state.requestId,
      idempotencyKey: state.idempotencyKey,
      quoteCode: draft.quoteCode,
      sourceQuoteCode: draft.sourceQuoteCode || draft.quoteCode,
      quoteVersion: Number(opts.quoteVersion || 1) || 1,
      cartLines: Array.isArray(draft.cartLines) ? draft.cartLines.map((l) => ({ ...l })) : [],
      serviceCount: draft.cartLines?.length || (draft.productTitle ? 1 : 0),
      hotelId: String(opts.hotelId || opts.hotelPublicId || '').trim(),
      hotelPublicId: String(opts.hotelPublicId || opts.hotelId || '').trim(),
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
    if (isEmptyOrGreetingOnlyRequestText(textarea.value)) {
      showStatus('Vui lòng nhập nội dung yêu cầu cụ thể trước khi gửi Sales.', 'error');
      return { ok: false, error: 'EMPTY_REQUEST_BODY' };
    }
    state.submitting = true;
    setButtonsDisabled(true);
    updateMismatchUi();

    const payload = buildPayloadForChannel(channel);
    const salesRec = getSelectedSalesRecord();
    let result = null;

    try {
      if (typeof opts.onSubmit === 'function') {
        const customRes = await opts.onSubmit(payload);
        result = customRes && typeof customRes === 'object'
          ? { ok: customRes.ok !== false, requestId: customRes.requestId || state.requestId, ...customRes }
          : { ok: true, requestId: state.requestId };
        if (result.ok === false) {
          throw new Error(result.message || result.error || 'Chưa lưu được yêu cầu trên máy chủ.');
        }
      } else {
        const transport = typeof opts.transport === 'function' ? opts.transport : globalThis.fetch;
        if (typeof transport !== 'function') {
          throw new Error('Không tìm thấy kết nối mạng để gửi yêu cầu.');
        }
        const headers = { 'Content-Type': 'application/json' };
        if (typeof opts.getAuthToken === 'function') {
          const tok = await opts.getAuthToken().catch(() => '');
          if (tok) headers.Authorization = `Bearer ${tok}`;
        }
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
      }

      if (result.requestId) {
        state.requestId = String(result.requestId);
        state.idempotencyKey = state.requestId;
        dialog.dataset.requestId = state.requestId;
        reqBadge.textContent = `Mã YC: ${state.requestId}`;
      }
      if (!state.channelsDispatched.includes(channel)) {
        state.channelsDispatched.push(channel);
      }
      state.lastResponse = result;

      if (channel === 'web') {
        showStatus(`Đã gửi yêu cầu trên Web & bật chuông Sales · Mã YC: ${state.requestId}`, 'ok');
      } else if (channel === 'email') {
        const emailSent = Boolean(result?.emailDelivery?.sent ?? result?.emailSent);
        const emailReason = String(result?.emailDelivery?.reason || result?.emailReason || '').trim();
        if (emailSent) {
          showStatus(`Đã gửi Email cho Sales & bật chuông thông báo · Mã YC: ${state.requestId}`, 'ok');
        } else {
          showStatus(
            `Đã tạo mã YC ${state.requestId} & bật chuông Sales (Email chưa gửi được${emailReason ? `: ${emailReason}` : ''}).`,
            'warn'
          );
        }
      } else if (channel === 'zalo') {
        const zaloText = buildStandardOutgoingText(payload.bodyText, salesRec, payload.guestName);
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
          `${ZALO_HANDOFF_HONEST_STATUS} (Mã YC: ${state.requestId}${copied ? ', đã sao chép nội dung' : ''})`,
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

  textarea.addEventListener('input', () => {
    state.bodyText = normalizeBookingTextNfc(textarea.value);
    updateMismatchUi();
  });

  btnWeb.addEventListener('click', () => { submitChannel('web'); });
  btnEmail.addEventListener('click', () => { submitChannel('email'); });
  btnZalo.addEventListener('click', () => { submitChannel('zalo'); });

  copyBtn.addEventListener('click', async () => {
    if (isEmptyOrGreetingOnlyRequestText(textarea.value)) {
      showStatus('Vui lòng nhập nội dung yêu cầu trước khi sao chép.', 'warn');
      return;
    }
    const salesRec = getSelectedSalesRecord();
    const cleanGuest = stripNetPriceLinesFromBookingText(guestInput.value).replace(/\r?\n/g, ' ').trim();
    const formatted = buildStandardOutgoingText(textarea.value, salesRec, cleanGuest);
    const ok = await copyTextSafe(formatted);
    showStatus(
      ok
        ? 'Đã sao chép nội dung chuẩn (chưa gửi hệ thống — bấm Gửi trên Web/Email/Zalo để ghi nhận yêu cầu).'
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
