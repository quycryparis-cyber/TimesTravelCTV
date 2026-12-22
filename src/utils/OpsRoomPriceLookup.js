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

function normProgramKey(title) {
  return String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().trim();
}

function buildStayMetrics(stay, rooms) {
  const stayNights = Array.isArray(stay?.nights) ? stay.nights : [];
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
      && n?.conflict !== true
      && n?.specialCondition !== true
      && n?.stayNightsUnspecified !== true;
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
  const hasAllPrices = missingDates.length === 0 && nightsCount > 0 && stay?.status === 'EXACT';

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
    return {
      hasAllPrices: false,
      nights,
      missingDates,
      nightsCount,
      segments,
      isUniformRate: false,
      unitSellPerNight: null,
      totalPerRoom: null,
      totalForRooms: null,
      summaryText: ''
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
    hasAllPrices: true,
    nights,
    missingDates: [],
    nightsCount,
    segments,
    isUniformRate,
    unitSellPerNight,
    totalPerRoom,
    totalForRooms,
    summaryText
  };
}

function makeProgramKey(programId, title) {
  const id = String(programId || '').trim();
  if (id) return id;
  return normProgramKey(title);
}

function findMatchingEligibleProgram(eligiblePrograms, preferredKeyOrTitle) {
  const raw = String(preferredKeyOrTitle || '').trim();
  if (!raw || !Array.isArray(eligiblePrograms) || !eligiblePrograms.length) return null;
  const rawLower = raw.toLowerCase();
  const rawNorm = normProgramKey(raw);
  return eligiblePrograms.find((p) => (
    String(p.key || '').trim().toLowerCase() === rawLower
    || (p.programId && String(p.programId).trim().toLowerCase() === rawLower)
    || normProgramKey(p.programTitle || p.title) === rawNorm
  )) || null;
}

function formatProgramBadgeText(programTitle, isLowest) {
  const title = String(programTitle || '').trim();
  if (!title) return 'Giá CTV tự lấy từ bảng giá web';
  return isLowest
    ? `Đang áp dụng · Chương trình: ${title} (Thấp nhất)`
    : `Đang áp dụng · Chương trình: ${title}`;
}

function buildEligibleProgramsList(rawEligible, rooms, selectedKeyOrTitle, fallbackRoomName) {
  const list = Array.isArray(rawEligible) ? rawEligible : [];
  const built = [];

  for (const cand of list) {
    const m = buildStayMetrics(cand?.stay, rooms);
    if (!m.hasAllPrices || !Number.isSafeInteger(m.totalForRooms) || m.totalForRooms <= 0) continue;
    const pTitle = String(cand?.programTitle || cand?.program?.title || '').trim();
    const pId = String(cand?.program?.id || '').trim();
    const key = makeProgramKey(pId, pTitle);
    built.push({
      key,
      title: pTitle,
      programId: pId,
      programTitle: pTitle,
      programKind: String(cand?.program?.kind || ''),
      roomName: cand?.roomName || fallbackRoomName,
      rooms,
      nightsCount: m.nightsCount,
      isUniformRate: m.isUniformRate,
      unitSell: m.unitSellPerNight,
      unitSellPerNight: m.unitSellPerNight,
      nightlySell: m.nights,
      totalPerRoom: m.totalPerRoom,
      totalSell: m.totalForRooms,
      totalForRooms: m.totalForRooms,
      segments: m.segments,
      nights: m.nights,
      needsSalesAllotmentCheck: Boolean(cand?.stay?.needsSalesAllotmentCheck),
      allotmentLabel: String(cand?.stay?.allotmentLabel || ''),
      summaryText: m.summaryText
    });
  }

  built.sort((a, b) => a.totalForRooms - b.totalForRooms || a.programTitle.localeCompare(b.programTitle, 'vi'));
  const matched = findMatchingEligibleProgram(built, selectedKeyOrTitle);
  const matchedKey = matched ? matched.key : '';
  return built.map((item, idx) => ({
    ...item,
    isLowest: idx === 0,
    selected: Boolean(matchedKey && item.key === matchedKey)
  }));
}

/**
 * Pure helper (Contract L4): switch an existing lookup result to another eligible program
 * without re-fetching hotel detail. Falls back to lookupResult if key is not found.
 */
export function selectEligibleProgram(lookupResult, preferredProgramKey) {
  if (!lookupResult || !Array.isArray(lookupResult.eligiblePrograms) || !lookupResult.eligiblePrograms.length) {
    return lookupResult;
  }
  const chosen = findMatchingEligibleProgram(lookupResult.eligiblePrograms, preferredProgramKey)
    || lookupResult.eligiblePrograms[0];
  if (!chosen) return lookupResult;
  const nextEligible = lookupResult.eligiblePrograms.map((p) => ({
    ...p,
    selected: p.key === chosen.key
  }));
  return {
    ...lookupResult,
    ok: true,
    status: 'EXACT',
    sellSource: 'web',
    programTitle: chosen.programTitle,
    selectedProgramKey: chosen.key,
    selectedProgramTitle: chosen.programTitle,
    isLowestProgram: Boolean(chosen.isLowest),
    roomName: chosen.roomName || lookupResult.roomName,
    rooms: chosen.rooms,
    nightsCount: chosen.nightsCount,
    isUniformRate: chosen.isUniformRate,
    unitSellPerNight: chosen.unitSellPerNight,
    totalPerRoom: chosen.totalPerRoom,
    totalForRooms: chosen.totalForRooms,
    segments: chosen.segments,
    nights: chosen.nights,
    missingDates: [],
    eligiblePrograms: nextEligible,
    summaryText: chosen.summaryText,
    programBadgeText: formatProgramBadgeText(chosen.programTitle, chosen.isLowest)
  };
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
 * @param {{ roomName?: string, checkIn?: string, checkOut?: string, rooms?: number, bookingDate?: string, preferredProgramTitle?: string, market?: string }} [opts]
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
  const preferredProgramKey = String(opts?.preferredProgramKey || '').trim();
  const market = String(opts?.market || '').trim();

  const emptyResult = (status, message) => ({
    ok: false,
    status,
    sellSource: 'missing',
    programTitle: '',
    selectedProgramKey: '',
    selectedProgramTitle: '',
    isLowestProgram: false,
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
    eligiblePrograms: [],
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
    bookingDateIso,
    market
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

  const metrics = buildStayMetrics(stay, rooms);
  const rawEligibleList = buildEligibleProgramsList(
    hit.eligiblePrograms,
    rooms,
    preferredProgramKey || preferredProgramTitle || (metrics.hasAllPrices ? programTitle : ''),
    hit.roomName || roomName
  );

  // Contract L4:
  // - If caller explicitly requested preferredProgramKey that exists in eligiblePrograms, return that exact eligible program.
  // - Else if hit.stay has full prices and eligiblePrograms is non-empty, return matched or lowest totalSell (eligiblePrograms[0]).
  // - Else (e.g. explicitly requested a program that has STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY or missing nights), preserve !ok while still exposing eligiblePrograms[].
  const explicitPreferredMatch = preferredProgramKey
    ? findMatchingEligibleProgram(rawEligibleList, preferredProgramKey)
    : null;
  if (explicitPreferredMatch || (metrics.hasAllPrices && rawEligibleList.length > 0)) {
    const chosen = explicitPreferredMatch
      || findMatchingEligibleProgram(rawEligibleList, preferredProgramTitle)
      || rawEligibleList[0];
    const eligiblePrograms = rawEligibleList.map((p) => ({
      ...p,
      selected: p.key === chosen.key
    }));
    return {
      ok: true,
      status: 'EXACT',
      sellSource: 'web',
      programTitle: chosen.programTitle,
      selectedProgramKey: chosen.key,
      selectedProgramTitle: chosen.programTitle,
      isLowestProgram: Boolean(chosen.isLowest),
      rebound: Boolean(hit.rebound),
      roomName: chosen.roomName || hit.roomName || roomName,
      rooms,
      nightsCount: chosen.nightsCount,
      isUniformRate: chosen.isUniformRate,
      unitSellPerNight: chosen.unitSellPerNight,
      totalPerRoom: chosen.totalPerRoom,
      totalForRooms: chosen.totalForRooms,
      segments: chosen.segments,
      nights: chosen.nights,
      missingDates: [],
      eligiblePrograms,
      summaryText: chosen.summaryText,
      programBadgeText: formatProgramBadgeText(chosen.programTitle, chosen.isLowest)
    };
  }

  if (!metrics.hasAllPrices) {
    const statusMap = {
      BLACKOUT_DATES: 'BLACKOUT',
      CONFLICT: 'CONFLICT',
      PARTIAL: 'PARTIAL',
      STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY: 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY'
    };
    const normStatus = statusMap[stay.status] || (metrics.missingDates.length < metrics.nightsCount ? 'PARTIAL' : 'MISSING');
    const missingLabel = metrics.missingDates.length
      ? `Chưa có giá (${metrics.missingDates.map(formatDdMm).join(', ')})`
      : 'Chưa có giá';
    const summaryText = normStatus === 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY'
      ? (stay.statusNote || 'Chưa có quy định giá cho kỳ lưu trú dài đêm này — vui lòng liên hệ Product xác minh (không tự suy giá).')
      : `${missingLabel} — vui lòng nhập giá bán thủ công (không tự điền 0đ).`;
    return {
      ok: false,
      status: normStatus,
      sellSource: 'missing',
      ...(normStatus === 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY' && stay.maxSpecifiedStayNights != null
        ? { maxSpecifiedStayNights: stay.maxSpecifiedStayNights }
        : {}),
      programTitle,
      selectedProgramKey: '',
      selectedProgramTitle: '',
      isLowestProgram: false,
      rebound: Boolean(hit.rebound),
      roomName: hit.roomName || roomName,
      rooms,
      nightsCount: metrics.nightsCount,
      isUniformRate: false,
      unitSellPerNight: null,
      totalPerRoom: null,
      totalForRooms: null,
      segments: metrics.segments,
      nights: metrics.nights,
      missingDates: metrics.missingDates,
      eligiblePrograms: rawEligibleList,
      summaryText,
      programBadgeText: programTitle ? `Chương trình: ${programTitle}` : ''
    };
  }

  const fallbackKey = makeProgramKey(hit.program?.id, programTitle);
  const singleEligible = [{
    key: fallbackKey,
    title: programTitle,
    programId: String(hit.program?.id || '').trim(),
    programTitle,
    programKind: String(hit.program?.kind || ''),
    roomName: hit.roomName || roomName,
    rooms,
    nightsCount: metrics.nightsCount,
    isUniformRate: metrics.isUniformRate,
    unitSell: metrics.unitSellPerNight,
    unitSellPerNight: metrics.unitSellPerNight,
    nightlySell: metrics.nights,
    totalPerRoom: metrics.totalPerRoom,
    totalSell: metrics.totalForRooms,
    totalForRooms: metrics.totalForRooms,
    segments: metrics.segments,
    nights: metrics.nights,
    needsSalesAllotmentCheck: Boolean(stay?.needsSalesAllotmentCheck),
    allotmentLabel: String(stay?.allotmentLabel || ''),
    summaryText: metrics.summaryText,
    isLowest: true,
    selected: true
  }];

  return {
    ok: true,
    status: 'EXACT',
    sellSource: 'web',
    programTitle,
    selectedProgramKey: fallbackKey,
    selectedProgramTitle: programTitle,
    isLowestProgram: true,
    rebound: Boolean(hit.rebound),
    roomName: hit.roomName || roomName,
    rooms,
    nightsCount: metrics.nightsCount,
    isUniformRate: metrics.isUniformRate,
    unitSellPerNight: metrics.unitSellPerNight,
    totalPerRoom: metrics.totalPerRoom,
    totalForRooms: metrics.totalForRooms,
    segments: metrics.segments,
    nights: metrics.nights,
    missingDates: [],
    eligiblePrograms: singleEligible,
    summaryText: metrics.summaryText,
    programBadgeText: formatProgramBadgeText(programTitle, true)
  };
}
