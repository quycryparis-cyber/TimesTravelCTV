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

function buildCheckInOutTimeSummary(item = {}) {
  const ciTime = scrubCustomerEmailForbiddenContent(item.checkInTime || '');
  const coTime = scrubCustomerEmailForbiddenContent(item.checkOutTime || '');
  if (ciTime && coTime) return `Nhận ${ciTime} · Trả ${coTime}`;
  if (ciTime) return `Nhận ${ciTime}`;
  if (coTime) return `Trả ${coTime}`;
  return '';
}

function buildSpecialRequestText(item = {}, order = {}) {
  const raw = item.verifiedSpecialRequest
    ?? item.specialRequest
    ?? item.specialRequests
    ?? order.verifiedSpecialRequest
    ?? order.specialRequest
    ?? '';
  return scrubCustomerEmailForbiddenContent(String(raw || ''), { accountingNote: order?.accountingNote || '' });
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
  displayOverrides = null
} = {}) {
  const activeItem = targetItem
    || (Array.isArray(items) && items.find((it) => it && it.itemStatus !== 'cancelled'))
    || (Array.isArray(items) && items[0])
    || {};

  const ov = displayOverrides && typeof displayOverrides === 'object' ? displayOverrides : {};
  const scrubOpts = { accountingNote: order?.accountingNote || '' };

  const orderCode = String(order.orderCode || activeItem.orderCode || '').trim().toUpperCase();
  const rawOverrideCode = ov.code !== undefined ? String(ov.code ?? '').trim() : null;
  const resolvedRawCode = rawOverrideCode !== null
    ? scrubCustomerEmailForbiddenContent(rawOverrideCode, scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : resolveTemplateSupplierCode(activeItem, order);
  const supplierCodeRef = String(resolvedRawCode || '').trim().toUpperCase();
  const hasConfirmedCode = Boolean(supplierCodeRef);

  const rawGuestSource = ov.guestRepName !== undefined && String(ov.guestRepName).trim() !== ''
    ? ov.guestRepName
    : (order.guestRepName || activeItem.guestRepName || '');
  const guestName = scrubGuestNameForCustomerEmail(rawGuestSource);

  const rawSupplierSource = ov.supplierName !== undefined && String(ov.supplierName).trim() !== ''
    ? ov.supplierName
    : (activeItem.supplierName || activeItem.title || order.primaryServiceName || 'Dịch vụ Times Travel');
  const supplierName = scrubCustomerEmailForbiddenContent(rawSupplierSource, scrubOpts) || 'Dịch vụ Times Travel';

  const checkInInfo = parseIsoDateInfo(activeItem.checkIn || order.checkIn || '');
  const checkOutInfo = parseIsoDateInfo(activeItem.checkOut || order.checkOut || '');
  const nights = computeNightsCount(checkInInfo, checkOutInfo, activeItem);

  const customStayDatesText = ov.stayDatesText !== undefined && String(ov.stayDatesText).trim() !== ''
    ? scrubCustomerEmailForbiddenContent(String(ov.stayDatesText), scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : '';
  const customRoomInfoText = ov.roomInfoText !== undefined && String(ov.roomInfoText).trim() !== ''
    ? scrubCustomerEmailForbiddenContent(String(ov.roomInfoText), scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : '';

  const roomSummary = customRoomInfoText || buildRoomSummary(activeItem);
  const bedSummary = customRoomInfoText ? '' : buildBedSummary(activeItem);
  const guestCountSummary = ov.guestCountText !== undefined && String(ov.guestCountText).trim() !== ''
    ? scrubCustomerEmailForbiddenContent(String(ov.guestCountText), scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : buildGuestCountSummary(activeItem);
  const entitlementsSummary = ov.entitlementsText !== undefined
    ? scrubCustomerEmailForbiddenContent(String(ov.entitlementsText), scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : buildEntitlementsSummary(activeItem);
  const checkInOutTime = buildCheckInOutTimeSummary(activeItem);
  const specialRequest = ov.specialRequestText !== undefined
    ? scrubCustomerEmailForbiddenContent(String(ov.specialRequestText), scrubOpts)
    : buildSpecialRequestText(activeItem, order);

  const rawPaymentAmount = ov.paymentAmountVnd !== undefined && ov.paymentAmountVnd !== null && String(ov.paymentAmountVnd).trim() !== ''
    ? Number(ov.paymentAmountVnd)
    : Number(requestedAmount);
  const paymentAmount = Math.max(0, Math.round(rawPaymentAmount || 0));
  const showPaymentBlock = Boolean(includePayment && paymentAmount > 0);
  const showInlineQr = Boolean(showPaymentBlock && includeQr === true && qrVerified === true && String(qrCid || '').trim());

  const cleanTransferContent = ov.transferContent !== undefined && String(ov.transferContent).trim() !== ''
    ? scrubCustomerEmailForbiddenContent(String(ov.transferContent), scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : '';
  const transferContent = cleanTransferContent || orderCode;

  const cleanIntro = scrubCustomerEmailForbiddenContent(
    ov.editableIntro ?? ov.customIntro ?? editableIntro ?? '',
    scrubOpts
  );
  const cleanCustomNote = scrubCustomerEmailForbiddenContent(
    ov.footerNote !== undefined ? ov.footerNote : (customNote || ''),
    scrubOpts
  );

  const defaultIntro = hasConfirmedCode
    ? 'Times Travel xin xác nhận thông tin đặt phòng của anh/chị.'
    : 'Times Travel xin gửi thông tin đặt phòng dự kiến của anh/chị. Mã xác nhận phòng sẽ được cập nhật ngay sau khi khách sạn phản hồi.';
  const introText = cleanIntro || defaultIntro;

  const headline = hasConfirmedCode
    ? 'Xác nhận đặt phòng'
    : 'Thông tin đặt phòng';

  const cleanCustomGreeting = ov.greeting !== undefined && String(ov.greeting).trim() !== ''
    ? scrubCustomerEmailForbiddenContent(String(ov.greeting), scrubOpts).replace(/[\r\n]+/g, ' ').trim()
    : '';
  const greetingLine = cleanCustomGreeting || (guestName
    ? `Kính gửi anh/chị ${guestName},`
    : 'Kính gửi anh/chị,');

  const cleanDestination = scrubCustomerEmailForbiddenContent(destination || activeItem.destination || order.destination || '');
  const closingWish = cleanDestination
    ? `Chúc anh/chị có một kỳ nghỉ trọn vẹn tại ${cleanDestination}!`
    : 'Chúc anh/chị có một kỳ nghỉ trọn vẹn!';

  const bankDisplayName = 'MB Bank · Chi nhánh Việt Trì';
  const accountNo = OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNo || OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber || '9991995119999';
  const accountName = OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountName || 'CTY TNHH TIMES TRAVEL VIET NAM';

  // Detail rows
  const detailRows = [];
  if (guestName) detailRows.push({ label: 'Khách nhận phòng', value: guestName });
  if (roomSummary) detailRows.push({ label: 'Hạng phòng', value: roomSummary });
  if (bedSummary) detailRows.push({ label: 'Loại giường', value: bedSummary });
  if (guestCountSummary) detailRows.push({ label: 'Số khách', value: guestCountSummary });
  if (entitlementsSummary) detailRows.push({ label: 'Đã bao gồm', value: entitlementsSummary });
  if (checkInOutTime) detailRows.push({ label: 'Giờ nhận / trả phòng', value: checkInOutTime });

  const detailRowsHtml = detailRows.length > 0
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:10px;">${detailRows
      .map((r, idx) => renderDetailRowHtml(r.label, r.value, { isLast: idx === detailRows.length - 1 }))
      .join('')}</table>`
    : '';

  // Confirmation card (Top dark banner + Bottom #EEF6F2 3-col date strip)
  const cardTopBg = hasConfirmedCode ? '#174A3B' : '#475569';
  const cardTopLabel = hasConfirmedCode ? 'Mã xác nhận phòng' : 'Mã đơn tham chiếu';
  const cardTopCode = hasConfirmedCode ? supplierCodeRef : (orderCode || 'Đang chờ xác nhận');
  const cardTopBadge = hasConfirmedCode ? '✓ Đã xác nhận' : 'Đang chờ xác nhận';
  const cardTopBadgeColor = hasConfirmedCode ? '#D1FAE5' : '#E2E8F0';
  const cardTopSubColor = hasConfirmedCode ? '#B7DCD0' : '#CBD5E1';

  const hasDateStrip = Boolean(customStayDatesText || checkInInfo.ddmmyyyy || checkOutInfo.ddmmyyyy);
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
        `<div style="font-size:15px;line-height:1.35;font-weight:700;color:#134E3A;margin-top:2px;">${escapeHtml(checkInInfo.ddmmyyyy || '—')}</div>`,
        `<div style="font-size:11px;line-height:1.4;color:#6B7280;margin-top:2px;">${escapeHtml(checkInInfo.weekdayVi)}</div>`,
        '</td>',
        '<td valign="middle" align="center" style="width:24%;text-align:center;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
        `<div style="font-size:11px;line-height:1.3;color:#4B5563;">${nights > 0 ? `${nights} đêm` : ''}</div>`,
        '<div style="font-size:16px;line-height:1.2;color:#4B5563;margin-top:2px;">⟶</div>',
        '</td>',
        '<td valign="top" align="right" style="width:38%;text-align:right;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">',
        '<div style="font-size:11px;line-height:1.4;color:#6B7280;">Trả phòng</div>',
        `<div style="font-size:15px;line-height:1.35;font-weight:700;color:#134E3A;margin-top:2px;">${escapeHtml(checkOutInfo.ddmmyyyy || '—')}</div>`,
        `<div style="font-size:11px;line-height:1.4;color:#6B7280;margin-top:2px;">${escapeHtml(checkOutInfo.weekdayVi)}</div>`,
        '</td>',
        '</tr>',
        '</table>',
        '</td>',
        '</tr>'
      ].join('')
      : '');

  const confirmationCardHtml = [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;border-radius:10px;overflow:hidden;margin-top:12px;">',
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

  // Optional amber callout box for verified special requests
  const specialRequestHtml = specialRequest
    ? [
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin-top:14px;">',
      '<tr>',
      '<td style="background:#FEF9EC;border-left:3px solid #D97706;border-radius:4px;padding:11px 14px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.5;color:#92400E;">',
      escapeHtml(specialRequest),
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
    // Hotel / Supplier title
    `<div style="margin:0 0 4px 0;font-size:18px;line-height:1.35;font-weight:700;color:#134E3A;">${escapeHtml(supplierName)}</div>`,
    // Confirmation Card
    confirmationCardHtml,
    // Detail rows
    detailRowsHtml,
    // Optional amber callout
    specialRequestHtml,
    // Optional custom note
    customNoteHtml,
    // Optional payment block (17-CHOT)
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

  // Plain-text mirror (100% consistent & scrubbed)
  const plainLines = [
    'TIMES TRAVEL · timestravel.vn',
    '',
    headline.toUpperCase(),
    greetingLine,
    introText,
    '',
    supplierName
  ];
  if (hasConfirmedCode) {
    plainLines.push(`- Mã xác nhận phòng: ${supplierCodeRef} (Đã xác nhận)`);
  } else {
    plainLines.push(`- Mã đơn tham chiếu: ${orderCode || 'Đang chờ xác nhận'} (Đang chờ khách sạn xác nhận mã phòng)`);
  }
  if (customStayDatesText) {
    plainLines.push(`- Thời gian lưu trú: ${customStayDatesText}`);
  } else if (checkInInfo.ddmmyyyy && checkOutInfo.ddmmyyyy) {
    plainLines.push(`- Nhận phòng: ${checkInInfo.ddmmyyyy} (${checkInInfo.weekdayVi}) -> Trả phòng: ${checkOutInfo.ddmmyyyy} (${checkOutInfo.weekdayVi})${nights > 0 ? ` (${nights} đêm)` : ''}`);
  } else if (checkInInfo.ddmmyyyy) {
    plainLines.push(`- Ngày sử dụng: ${checkInInfo.ddmmyyyy} (${checkInInfo.weekdayVi})`);
  }
  for (const r of detailRows) {
    plainLines.push(`- ${r.label}: ${r.value}`);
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
    bodyText: scrubCustomerEmailForbiddenContent(plainLines.join('\n'), { accountingNote: order.accountingNote }),
    templateType: hasConfirmedCode
      ? (showPaymentBlock ? '17-CHOT' : '16-CHOT')
      : (showPaymentBlock ? 'initial-payment' : 'initial-unconfirmed'),
    hasConfirmedCode,
    supplierCodeRef,
    transferContent,
    paymentIncluded: showPaymentBlock,
    paymentAmount: showPaymentBlock ? paymentAmount : 0,
    qrIncluded: showInlineQr
  };
}
