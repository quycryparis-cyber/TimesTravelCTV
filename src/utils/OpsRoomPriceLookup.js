/**
 * Times Travel CTV v6.8.21 (#2) — Ops-Only Lazy Room Nightly Sell Price Lookup
 * - NEVER statically imported by CTV public bundles (0 KB CTV isolation).
 * - Uses resolveBestRoomProgramForStay from ../PricingEngine.js (exact same program selection as "Tra kỳ nghỉ").
 * - Pure CTV room-only nightly rate: NEVER uses list-card "từ..." price, NEVER uses NET, NEVER folds child surcharges.
 * - Missing nights report "Chưa có giá" (NEVER auto-fills 0đ or shows partial sum as complete total).
 * - Includes race-condition guard createLookupSequencer() to discard stale async fetches.
 */
import { resolveBestRoomProgramForStay, getVietnamTodayIso } from '../PricingEngine.js';

function formatVndSimple(n) {
  const num = Math.round(Number(n) || 0);
  return `${num.toLocaleString('vi-VN')}đ`;
}

function formatDdMm(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}` : String(iso || '');
}

export function createLookupSequencer() {
  let seq = 0;
  return {
    next() {
      seq += 1;
      return seq;
    },
    current() {
      return seq;
    },
    isCurrent(token) {
      return token === seq;
    },
    invalidate() {
      seq += 1;
      return seq;
    }
  };
}

/**
 * Look up pure CTV nightly room rate for an Ops order item (Quick Order / Detailed Order).
 * @param {object|null} hotelDetail - Full hotel catalog object (with programs/prices/rows)
 * @param {{ roomName?: string, checkIn?: string, checkOut?: string, rooms?: number, bookingDate?: string, preferredProgramTitle?: string }} [opts]
 */
export function lookupOpsRoomNightlySellPrice(hotelDetail, opts = {}) {
  const roomName = String(opts?.roomName || '').trim();
  const checkIn = String(opts?.checkIn || '').trim();
  const checkOut = String(opts?.checkOut || '').trim();
  const rooms = Math.max(1, Math.floor(Number(opts?.rooms) || 1));
  const bookingDateIso = /^\d{4}-\d{2}-\d{2}$/.test(String(opts?.bookingDate || '').trim())
    ? String(opts.bookingDate).trim()
    : getVietnamTodayIso();
  const preferredProgramTitle = String(opts?.preferredProgramTitle || '').trim();

  const emptyResult = (status, message) => ({
    ok: false,
    status,
    programTitle: '',
    rebound: false,
    roomName,
    rooms,
    nightsCount: 0,
    isUniformRate: false,
    unitSellPerNight: null,
    totalPerRoom: null,
    totalForRooms: null,
    segments: [],
    nights: [],
    missingDates: [],
    summaryText: message,
    programBadgeText: ''
  });

  if (!hotelDetail || typeof hotelDetail !== 'object' || !roomName || !checkIn || !checkOut) {
    return emptyResult('NO_DATA', 'Chọn đủ Khách sạn, Hạng phòng và Ngày nhận–trả để tự tra giá bán CTV.');
  }

  const hit = resolveBestRoomProgramForStay(hotelDetail, {
    roomName,
    preferredProgramTitle,
    fromDate: checkIn,
    toDate: checkOut,
    rooms,
    bookingDateIso
  });

  if (!hit || !hit.stay) {
    return emptyResult('MISSING', 'Chưa có giá trên bảng giá CTV cho hạng phòng này — vui lòng nhập giá bán thủ công.');
  }

  const stay = hit.stay;
  const programTitle = String(hit.programTitle || hit.program?.title || '').trim();
  const stayNights = Array.isArray(stay.nights) ? stay.nights : [];

  if (stay.status === 'INVALID_DATES' || !stayNights.length) {
    return emptyResult('INVALID_DATES', 'Ngày nhận–trả phòng chưa hợp lệ.');
  }

  const nights = [];
  const missingDates = [];
  let sumPerRoom = 0;

  for (const n of stayNights) {
    const date = String(n?.date || '').trim();
    const rawAmt = n?.amount;
    const isValidPrice = Number.isSafeInteger(rawAmt) && rawAmt > 0
      && n?.missing !== true
      && n?.blackout !== true
      && n?.stopSell !== true
      && n?.conflict !== true;
    if (isValidPrice) {
      sumPerRoom += rawAmt;
      nights.push({
        date,
        amount: rawAmt,
        missing: false,
        label: `${formatDdMm(date)}: ${formatVndSimple(rawAmt)}`
      });
    } else {
      missingDates.push(date);
      nights.push({
        date,
        amount: null,
        missing: true,
        label: `${formatDdMm(date)}: Chưa có giá`
      });
    }
  }

  const nightsCount = nights.length;
  const hasAllPrices = missingDates.length === 0 && nightsCount > 0 && stay.status === 'EXACT';

  // Group consecutive nights with identical valid rate (only differing segments shown for variable rates)
  const segments = [];
  for (const n of nights) {
    const prev = segments[segments.length - 1];
    if (prev && prev.amount === n.amount && prev.missing === n.missing) {
      prev.to = n.date;
      prev.nights += 1;
      prev.dates.push(n.date);
    } else {
      segments.push({
        from: n.date,
        to: n.date,
        nights: 1,
        amount: n.amount,
        missing: n.missing,
        dates: [n.date]
      });
    }
  }

  for (const seg of segments) {
    const rangeLabel = seg.nights === 1
      ? `Đêm ${formatDdMm(seg.from)}`
      : `${formatDdMm(seg.from)}–${formatDdMm(seg.to)} (${seg.nights} đêm)`;
    seg.label = seg.missing
      ? `${rangeLabel}: Chưa có giá`
      : `${rangeLabel}: ${formatVndSimple(seg.amount)}/đêm`;
  }

  if (!hasAllPrices) {
    const statusMap = {
      BLACKOUT_DATES: 'BLACKOUT',
      CONFLICT: 'CONFLICT',
      PARTIAL: 'PARTIAL'
    };
    const normStatus = statusMap[stay.status] || (missingDates.length < nightsCount ? 'PARTIAL' : 'MISSING');
    const missingLabel = missingDates.length
      ? `Chưa có giá (${missingDates.map(formatDdMm).join(', ')})`
      : 'Chưa có giá';
    return {
      ok: false,
      status: normStatus,
      programTitle,
      rebound: Boolean(hit.rebound),
      roomName: hit.roomName || roomName,
      rooms,
      nightsCount,
      isUniformRate: false,
      unitSellPerNight: null,
      totalPerRoom: null,
      totalForRooms: null,
      segments,
      nights,
      missingDates,
      summaryText: `${missingLabel} — vui lòng nhập giá bán thủ công (không tự điền 0đ).`,
      programBadgeText: programTitle ? `Chương trình: ${programTitle}` : ''
    };
  }

  const firstAmt = nights[0].amount;
  const isUniformRate = nights.every((n) => n.amount === firstAmt);
  const totalPerRoom = sumPerRoom;
  const totalForRooms = totalPerRoom * rooms;
  const unitSellPerNight = isUniformRate ? firstAmt : Math.round(totalPerRoom / nightsCount);

  const summaryText = isUniformRate
    ? `${formatVndSimple(firstAmt)}/đêm × ${rooms} phòng × ${nightsCount} đêm = ${formatVndSimple(totalForRooms)}`
    : `${segments.map((s) => s.label).join(' · ')} × ${rooms} phòng = ${formatVndSimple(totalForRooms)}`;

  return {
    ok: true,
    status: 'EXACT',
    programTitle,
    rebound: Boolean(hit.rebound),
    roomName: hit.roomName || roomName,
    rooms,
    nightsCount,
    isUniformRate,
    unitSellPerNight,
    totalPerRoom,
    totalForRooms,
    segments,
    nights,
    missingDates: [],
    summaryText,
    programBadgeText: programTitle ? `Giá CTV tự lấy · Chương trình: ${programTitle}` : 'Giá CTV tự lấy từ bảng giá web'
  };
}
