/**
 * Times Travel CTV v6.8.29 — Shared Booking Request Modal (Mục 09 Thẻ 19)
 * Single unified modal across all 8 CTV entry points:
 *   hotel | combo | allotment | commit_voucher | landtour | ticket | flight | ctv_corner
 * Wave 0 Contract Stub (full UI & 3-channel dispatch owned by w2d-booking-modal-api).
 */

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

export function normalizeBookingTextNfc(raw) {
  return String(raw ?? '').normalize('NFC');
}

export function stripNetPriceLinesFromBookingText(raw) {
  return normalizeBookingTextNfc(raw)
    .split(/\r?\n/)
    .filter((line) => !/\b(gia\s*net|giá\s*net|unitnet|itemnettotal|net\s*ncc|net\s*nha\s*cung\s*cap)\b/i.test(line))
    .join('\n')
    .trim();
}

export function buildSharedBookingRequestDraft(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const entryPoint = SHARED_BOOKING_ENTRY_POINTS.includes(src.entryPoint) ? src.entryPoint : 'hotel';
  const quoteCode = String(src.quoteCode || '').trim().toUpperCase();
  const productTitle = normalizeBookingTextNfc(src.productTitle || src.hotelName || src.title || '').trim();
  const guestName = normalizeBookingTextNfc(src.guestName || '').trim();
  const totalVnd = Number(src.totalVnd || 0);
  const priceText = totalVnd > 0
    ? `${Math.round(totalVnd).toLocaleString('vi-VN')}đ`
    : 'Nhờ Sales xác nhận';
  const lines = [];
  if (quoteCode) lines.push(`MÃ BÁO GIÁ: ${quoteCode}`);
  if (productTitle) lines.push(`Sản phẩm: ${productTitle}`);
  if (src.stayDates || src.useDate) lines.push(`Thời gian: ${normalizeBookingTextNfc(src.stayDates || src.useDate)}`);
  if (src.paxSummary) lines.push(`Số lượng: ${normalizeBookingTextNfc(src.paxSummary)}`);
  if (guestName) lines.push(`Tên khách: ${guestName}`);
  lines.push(`Tổng tiền dự kiến: ${priceText}`);
  if (src.extraBody) lines.push(stripNetPriceLinesFromBookingText(src.extraBody));
  const bodyText = stripNetPriceLinesFromBookingText(lines.join('\n'));
  return {
    entryPoint,
    quoteCode,
    productTitle,
    guestName,
    totalVnd: totalVnd > 0 ? Math.round(totalVnd) : null,
    priceText,
    bodyText
  };
}

export function openSharedBookingRequestModal(options = {}) {
  const draft = buildSharedBookingRequestDraft(options);
  if (typeof options.onFallback === 'function') {
    return options.onFallback(draft);
  }
  return draft;
}
