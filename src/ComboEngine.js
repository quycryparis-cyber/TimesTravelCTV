/* Times Travel CTV v6.8.0 — Pure JS Combo Pricing, Per-Person Allocation & Profit Isolation Engine (Mục 6, 9)
 * Zero-DOM, Zero-Emoji, Zero-CDN, 0-KB CTV bundle safe.
 *
 * Locked Architecture Rules:
 * 1. Exact-First Package Division: if T % N === 0 -> single exact integer quotient u = T / N.
 *    If T % N !== 0 -> Euclidean split with step S = (T % 1000 === 0 ? 1000 : 1) so sum(count * unitPrice) === T.
 * 2. Default bearer for Transfer & Package Services: 'adults' (with 1-tap toggle to 'adults_children').
 * 3. Blank manual price on active flight/transfer/service -> MISSING_REQUIRED_INPUT ('Chưa nhập', NEVER coerced to 0đ).
 * 4. Flight itinerary & local times (+1 ngày) are optional: priced flight without schedule allows copy with "Tạm tính – chưa chốt chuyến bay".
 * 5. Single-room supplement is strictly manual (NEVER auto-added for odd guests / 1 adult).
 * 6. Infant (<2y) shows 'Miễn phí' ONLY when final selling price (after infant profit) === 0.
 * 7. Sanitized Client Payload strips all base CTV costs and profit figures (0 profit/NET leakage).
 */

import { formatVndDot } from './utils/CurrencyMarkupInput.js';

export const COMBO_QUOTE_STATUS = Object.freeze({
  READY_CLIENT_QUOTE: 'READY_CLIENT_QUOTE',
  NEEDS_ADULT_PROFIT: 'NEEDS_ADULT_PROFIT',
  MISSING_REQUIRED_INPUT: 'MISSING_REQUIRED_INPUT',
  STALE_MANUAL_INPUT_REVIEW: 'STALE_MANUAL_INPUT_REVIEW',
  AGE_BRACKET_CROSSOVER_NEEDS_SALES: 'AGE_BRACKET_CROSSOVER_NEEDS_SALES',
  ROOM_PRICE_INCOMPLETE: 'ROOM_PRICE_INCOMPLETE',
  INVALID_PAX_STRUCTURE: 'INVALID_PAX_STRUCTURE'
});

/**
 * Strictly parses VND integer strings such as "3.400.000", "3,400,000", "3 400 000 đ", 3400000.
 * NEVER truncates trailing zeros! Empty / whitespace -> null (missing, NOT 0).
 */
export function parseVndInteger(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return Math.round(raw);
  }
  const str = String(raw).trim();
  if (!str) return null;
  // Reject negative values
  if (/^-/.test(str)) return null;
  const cleaned = str
    .replace(/(?:vnđ|vnd|đ|dong|đồng)\s*$/i, '')
    .trim();
  if (!cleaned) return null;
  // Allow digits separated by thousand separators (., or space)
  if (!/^\d[\d.,\s]*$/.test(cleaned)) return null;
  const digitsOnly = cleaned.replace(/[.,\s]/g, '');
  if (!/^\d+$/.test(digitsOnly)) return null;
  const val = Number(digitsOnly);
  if (!Number.isSafeInteger(val) || val < 0) return null;
  return val;
}

export function formatVndDisplay(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  return formatVndDot(Math.round(n));
}

/**
 * T28-M03: Groups actual nightly room rates so multi-night stays with differing rates
 * are summed and displayed honestly per actual rate tier (NEVER averaged or using min rate).
 */
export function summarizeNightlyRateGroups(nightlyRates = [], roomsCount = 1) {
  const safeRooms = Math.max(1, Math.floor(Number(roomsCount || 1)));
  const rawList = Array.isArray(nightlyRates) ? nightlyRates : [];
  const parsedNights = [];
  for (const item of rawList) {
    if (item === null || item === undefined) continue;
    const rawRate = (typeof item === 'object')
      ? (item.rate ?? item.amount ?? item.baseAmount ?? item.price ?? item.unitPrice)
      : item;
    const rate = parseVndInteger(rawRate);
    if (rate === null || rate <= 0) continue;
    parsedNights.push({
      date: (typeof item === 'object' && item.date) ? String(item.date) : '',
      rate
    });
  }
  if (!parsedNights.length) {
    return {
      hasRates: false,
      isUniform: false,
      roomsCount: safeRooms,
      totalNights: 0,
      uniformRate: null,
      perRoomTotal: 0,
      grandTotal: 0,
      groups: [],
      formulaLeft: '',
      formulaFull: ''
    };
  }
  const groupMap = new Map();
  for (const n of parsedNights) {
    if (!groupMap.has(n.rate)) {
      groupMap.set(n.rate, { rate: n.rate, nights: 0, dates: [] });
    }
    const g = groupMap.get(n.rate);
    g.nights += 1;
    if (n.date) g.dates.push(n.date);
  }
  const groups = Array.from(groupMap.values()).map((g) => ({
    ...g,
    perRoomSubtotal: g.rate * g.nights,
    subtotal: g.rate * g.nights * safeRooms
  }));
  const totalNights = parsedNights.length;
  const perRoomTotal = parsedNights.reduce((s, n) => s + n.rate, 0);
  const grandTotal = perRoomTotal * safeRooms;
  const isUniform = groups.length === 1;
  const uniformRate = isUniform ? groups[0].rate : null;

  let formulaLeft = '';
  let formulaFull = '';
  if (isUniform) {
    formulaLeft = `× ${safeRooms} phòng × ${totalNights} đêm =`;
    formulaFull = `${formatVndDisplay(uniformRate)} × ${safeRooms} phòng × ${totalNights} đêm = ${formatVndDisplay(grandTotal)}`;
  } else {
    const tierExpr = groups.map((g) => `${formatVndDisplay(g.rate)} × ${g.nights} đêm`).join(' + ');
    formulaLeft = safeRooms > 1
      ? `(${tierExpr}) × ${safeRooms} phòng =`
      : `${tierExpr} =`;
    formulaFull = `${formulaLeft} ${formatVndDisplay(grandTotal)}`;
  }

  return {
    hasRates: true,
    isUniform,
    roomsCount: safeRooms,
    totalNights,
    uniformRate,
    perRoomTotal,
    grandTotal,
    groups,
    formulaLeft,
    formulaFull
  };
}

/**
 * T28-M03 [3.1]: Formats a single concise profit calculation line (e.g. "50.000đ × 4 NL =" | "200.000đ")
 * strictly in VND (zero % mode) without duplicating totals.
 */
export function formatProfitCalculationLine(groupSummary = null) {
  const gs = groupSummary && typeof groupSummary === 'object' ? groupSummary : {};
  const specs = [
    { key: 'adult', short: 'NL' },
    { key: 'child', short: 'TE' },
    { key: 'infant', short: 'EB' }
  ];
  const nonZeroParts = [];
  const activeCountParts = [];
  let total = 0;

  for (const s of specs) {
    const info = gs[s.key] || {};
    const cnt = Math.max(0, Math.floor(Number(info.count || 0)));
    const per = Math.max(0, Math.round(Number(info.profitPerPax || 0)));
    const sub = Number.isFinite(Number(info.profitTotal)) ? Math.round(Number(info.profitTotal)) : (cnt * per);
    if (cnt > 0) {
      total += sub;
      activeCountParts.push({ short: s.short, cnt, per });
      if (per > 0) {
        nonZeroParts.push(`${formatVndDisplay(per)} × ${cnt} ${s.short}`);
      }
    }
  }

  let formulaLeft = '';
  if (nonZeroParts.length > 0) {
    formulaLeft = `${nonZeroParts.join(' + ')} =`;
  } else if (activeCountParts.length > 0) {
    const first = activeCountParts[0];
    formulaLeft = `0đ × ${first.cnt} ${first.short} =`;
  } else {
    formulaLeft = '0đ =';
  }

  return {
    formulaLeft,
    total,
    displayTotal: formatVndDisplay(total),
    fullLine: `${formulaLeft} ${formatVndDisplay(total)}`
  };
}

export function hasConfirmedFlightSchedule(flight) {
  if (!flight || !flight.enabled) return true;
  if (flight.scheduleConfirmed === true) return true;
  const outDep = String(flight.outboundDepTime || '').trim();
  const isOneWay = flight.tripType === 'oneway';
  const retDep = String(flight.returnDepTime || '').trim();
  if (!outDep) return false;
  if (!isOneWay && !retDep) return false;
  return true;
}

export function formatComboDateDdMm(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (iso) {
    return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}`;
  }
  const dm = /^(\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (dm) {
    return `${dm[1].padStart(2, '0')}/${dm[2].padStart(2, '0')}`;
  }
  return s;
}

export function formatComboHeaderDateRange(fromDate, toDate) {
  const fromShort = formatComboDateDdMm(fromDate);
  const toShort = formatComboDateDdMm(toDate);
  if (!fromShort && !toShort) return '';
  if (fromShort && !toShort) return fromShort;
  if (!fromShort && toShort) return toShort;
  const fParts = fromShort.split('/');
  const tParts = toShort.split('/');
  if (fParts.length === 2 && tParts.length === 2 && fParts[1] === tParts[1]) {
    return `${fParts[0]}–${tParts[0]}/${tParts[1]}`;
  }
  return `${fromShort}–${toShort}`;
}

export function formatComboTimeHhMm(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/.exec(s);
  if (m) {
    return `${m[1].padStart(2, '0')}:${m[2].padStart(2, '0')}`;
  }
  return s;
}

export function formatFlightItineraryLines(flight, fromDate = '', toDate = '') {
  if (!flight || !flight.enabled) return [];
  const lines = [];
  const isOneWay = flight.tripType === 'oneway';
  const route = String(flight.route || '').trim();
  const airline = String(flight.airline || '').trim();
  const outDate = formatComboDateDdMm(flight.outboundDate || fromDate || '');
  const retDate = formatComboDateDdMm(flight.returnDate || toDate || '');
  const outDep = formatComboTimeHhMm(flight.outboundDepTime || '');
  const outArr = formatComboTimeHhMm(flight.outboundArrTime || '');
  const retDep = formatComboTimeHhMm(flight.returnDepTime || '');
  const retArr = formatComboTimeHhMm(flight.returnArrTime || '');

  if (route || airline) {
    const headerParts = [
      `Vé máy bay (${isOneWay ? 'Một chiều' : 'Khứ hồi'})`,
      airline,
      route
    ].filter(Boolean);
    lines.push(headerParts.join(' · '));
  }
  if (outDep || outArr) {
    const arrSuffix = flight.outboundNextDay ? ' (+1 ngày)' : '';
    const timeStr = outDep && outArr ? `${outDep} → ${outArr}${arrSuffix}` : (outDep || `${outArr}${arrSuffix}`);
    lines.push(`Chiều đi${outDate ? ` (${outDate})` : ''}: ${timeStr}`);
  }
  if (!isOneWay && (retDep || retArr)) {
    const arrSuffix = flight.returnNextDay ? ' (+1 ngày)' : '';
    const timeStr = retDep && retArr ? `${retDep} → ${retArr}${arrSuffix}` : (retDep || `${retArr}${arrSuffix}`);
    lines.push(`Chiều về${retDate ? ` (${retDate})` : ''}: ${timeStr}`);
  }
  return lines;
}

/**
 * Computes exact age in whole years on a given ISO date (YYYY-MM-DD),
 * classifying into 'adult' (>=12), 'child' (2 to <12), or 'infant' (<2).
 */
export function computeAgeOnIsoDate(dobIso, refIso) {
  const mDob = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dobIso || '').trim());
  const mRef = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(refIso || '').trim());
  if (!mDob || !mRef) return null;
  const dy = Number(mDob[1]), dm = Number(mDob[2]), dd = Number(mDob[3]);
  const ry = Number(mRef[1]), rm = Number(mRef[2]), rd = Number(mRef[3]);
  let age = ry - dy;
  if (rm < dm || (rm === dm && rd < dd)) age -= 1;
  if (age < 0) return null;
  return age;
}

export function classifyFlightAgeBand(ageYears) {
  if (!Number.isFinite(ageYears) || ageYears < 0) return null;
  if (ageYears < 2) return 'infant';
  if (ageYears < 12) return 'child';
  return 'adult';
}

/**
 * Checks whether any passenger with a DOB crosses the 2-year or 12-year bracket
 * between outboundDate and returnDate.
 */
export function detectFlightAgeBracketCrossovers(passengerDobs = [], outboundDate = '', returnDate = '') {
  const warnings = [];
  if (!outboundDate || !returnDate || !Array.isArray(passengerDobs)) return warnings;
  passengerDobs.forEach((entry, idx) => {
    const dob = typeof entry === 'string' ? entry : entry?.dob;
    const label = (typeof entry === 'object' && entry?.label) ? entry.label : `Hành khách #${idx + 1}`;
    const outAge = computeAgeOnIsoDate(dob, outboundDate);
    const retAge = computeAgeOnIsoDate(dob, returnDate);
    if (outAge === null || retAge === null) return;
    const outBand = classifyFlightAgeBand(outAge);
    const retBand = classifyFlightAgeBand(retAge);
    if (outBand !== retBand) {
      warnings.push({
        index: idx,
        label,
        dob,
        outboundAge: outAge,
        returnAge: retAge,
        outboundBand: outBand,
        returnBand: retBand,
        message: `${label} (${dob}) chuyển nhóm tuổi giữa chiều đi (${outAge} tuổi) và chiều về (${retAge} tuổi) — cần Sales xác minh quy định hãng bay trước khi chốt.`
      });
    }
  });
  return warnings;
}

function buildStayPaxSigPart({ hotelId = '', fromDate = '', toDate = '', rooms = [] } = {}) {
  const roomSig = (Array.isArray(rooms) ? rooms : []).map((r) => {
    const childPart = Array.isArray(r?.children)
      ? r.children.map((c) => `${c?.age ?? ''}:${c?.dob ?? ''}`).join(',')
      : (Number(r?.childCount || 0) > 0 ? String(Number(r.childCount)) : '');
    return [
      String(r?.roomName || r?.roomId || ''),
      Number(r?.adults || 0),
      childPart,
      Number(r?.infants || 0)
    ].join('|');
  }).join(';');
  return `${hotelId}::${fromDate}..${toDate}::[${roomSig}]`;
}

/**
 * Service-isolated signature for Flight (M19B): adding or editing Transfer / Extra Services
 * NEVER changes the flight signature or triggers false flight_stale warnings!
 */
export function createFlightInputSignature({
  hotelId = '',
  fromDate = '',
  toDate = '',
  rooms = [],
  flight = null
} = {}) {
  const stayPart = buildStayPaxSigPart({ hotelId, fromDate, toDate, rooms });
  const flightSig = flight?.enabled
    ? [
      String(flight.route || ''),
      String(flight.outboundDate || fromDate || ''),
      String(flight.returnDate || toDate || ''),
      String(flight.tripType || 'roundtrip')
    ].join('|')
    : 'no-flight';
  return `${stayPart}::(${flightSig})`;
}

/**
 * Service-isolated signature for Transfer (M19B): adding or editing Flight / Extra Services
 * NEVER changes the transfer signature or triggers false transfer_stale warnings!
 */
export function createTransferInputSignature({
  hotelId = '',
  fromDate = '',
  toDate = '',
  rooms = [],
  transfer = null
} = {}) {
  const stayPart = buildStayPaxSigPart({ hotelId, fromDate, toDate, rooms });
  const transferSig = transfer?.enabled
    ? [String(transfer.direction || 'roundtrip'), String(transfer.route || '')].join('|')
    : 'no-transfer';
  return `${stayPart}::(${transferSig})`;
}

/**
 * Builds a deterministic signature of stay/flight/pax structural parameters
 * so the UI/Engine can detect when manual flight/transfer quotes become stale.
 */
export function createComboInputSignature({
  hotelId = '',
  fromDate = '',
  toDate = '',
  rooms = [],
  flight = null,
  transfer = null
} = {}) {
  const stayPart = buildStayPaxSigPart({ hotelId, fromDate, toDate, rooms });
  const flightSig = flight?.enabled
    ? [
      String(flight.route || ''),
      String(flight.outboundDate || fromDate || ''),
      String(flight.returnDate || toDate || ''),
      String(flight.tripType || 'roundtrip')
    ].join('|')
    : 'no-flight';
  const transferSig = transfer?.enabled
    ? [String(transfer.direction || 'roundtrip'), String(transfer.route || '')].join('|')
    : 'no-transfer';
  return `${stayPart}::(${flightSig})::(${transferSig})`;
}

/**
 * Exact-First + Euclidean Step Allocation across N individual bearers.
 * Returns an array of length N with exact integer shares whose sum === totalAmount.
 * - When totalAmount % N === 0: every bearer receives exact integer totalAmount / N.
 * - When totalAmount % N !== 0: step S = (totalAmount % 1000 === 0 ? 1000 : 1);
 *   first (N - rem) bearers receive base * S, last rem bearers receive (base + 1) * S.
 */
export function splitPackageExactShares(totalAmount, count) {
  const T = Math.round(Number(totalAmount || 0));
  const N = Math.floor(Number(count || 0));
  if (N <= 0) return [];
  if (T === 0) return new Array(N).fill(0);
  if (T % N === 0) {
    return new Array(N).fill(T / N);
  }
  const step = T % 1000 === 0 ? 1000 : 1;
  const units = Math.round(T / step);
  const baseUnits = Math.floor(units / N);
  const rem = units % N;
  const shares = [];
  for (let i = 0; i < N - rem; i++) shares.push(baseUnits * step);
  for (let i = 0; i < rem; i++) shares.push((baseUnits + 1) * step);
  return shares;
}

/**
 * Normalizes room list into individual passenger slots (`adult`, `child`, `infant`)
 * while respecting per-room base costs and individual child surcharges.
 *
 * Each room object supports:
 *   {
 *     id, roomName,
 *     adults: number,               // NOT defaulted to 2 if explicitly provided (e.g. 1 or 3)
 *     roomCost: number|string,      // total CTV room cost for this room across stay
 *     roomStatus: 'READY'|'MISSING',
 *     children: [{ age, dob, roomSurcharge, chargedAsAdult }] (or childCount + childRoomSurchargeTotal),
 *     infants: number | [{ dob, roomSurcharge }]
 *   }
 */
function buildPassengerSlots(roomsInput = []) {
  const rooms = Array.isArray(roomsInput) ? roomsInput : [];
  const pax = [];
  const missingFields = [];
  let roomIncomplete = false;

  rooms.forEach((rm, rIdx) => {
    const roomIndex = rIdx + 1;
    const roomLabel = String(rm?.roomName || `Phòng ${roomIndex}`).trim();
    const adultsCount = Math.max(0, Math.floor(Number(rm?.adults ?? 0)));

    // Normalize children list
    let childEntries = [];
    if (Array.isArray(rm?.children)) {
      childEntries = rm.children.map((c, cIdx) => ({
        label: c?.label || `Trẻ em ${cIdx + 1} (${roomLabel})`,
        age: c?.age !== undefined && c?.age !== '' && c?.age !== null ? Number(c.age) : null,
        dob: String(c?.dob || ''),
        roomSurcharge: parseVndInteger(c?.roomSurcharge ?? 0),
        surchargeUnconfirmed: Boolean(c?.surchargeUnconfirmed),
        chargedAsAdult: Boolean(c?.chargedAsAdult)
      }));
    } else {
      const cCount = Math.max(0, Math.floor(Number(rm?.childCount ?? 0)));
      const totalChildSur = parseVndInteger(rm?.childRoomSurcharge ?? 0) ?? 0;
      const perChildShares = cCount > 0 ? splitPackageExactShares(totalChildSur, cCount) : [];
      for (let i = 0; i < cCount; i++) {
        childEntries.push({
          label: `Trẻ em ${i + 1} (${roomLabel})`,
          age: 6,
          dob: '',
          roomSurcharge: perChildShares[i] || 0,
          surchargeUnconfirmed: Boolean(rm?.childSurchargeUnconfirmed),
          chargedAsAdult: false
        });
      }
    }

    // Normalize infants list
    let infantEntries = [];
    if (Array.isArray(rm?.infants)) {
      infantEntries = rm.infants.map((inf, iIdx) => ({
        label: inf?.label || `Em bé ${iIdx + 1} (${roomLabel})`,
        dob: String(inf?.dob || ''),
        roomSurcharge: parseVndInteger(inf?.roomSurcharge ?? 0) ?? 0
      }));
    } else {
      const iCount = Math.max(0, Math.floor(Number(rm?.infants ?? rm?.infantCount ?? 0)));
      const infSurTotal = parseVndInteger(rm?.infantRoomSurcharge ?? 0) ?? 0;
      const infShares = iCount > 0 ? splitPackageExactShares(infSurTotal, iCount) : [];
      for (let i = 0; i < iCount; i++) {
        infantEntries.push({
          label: `Em bé ${i + 1} (${roomLabel})`,
          dob: '',
          roomSurcharge: infShares[i] || 0
        });
      }
    }

    const hasRoom = Boolean(rm?.enabled !== false && (rm?.hasRoom !== false));
    let parsedRoomCost = 0;
    if (hasRoom) {
      const explicitNonReady = Boolean(
        rm?.roomStatus && !['READY', 'EXACT', 'FULL_PACKAGE_READY'].includes(rm.roomStatus)
      );
      if (explicitNonReady) {
        roomIncomplete = true;
      }
      const nightlySummary = Array.isArray(rm?.nightlyRates) && rm.nightlyRates.length > 0
        ? summarizeNightlyRateGroups(rm.nightlyRates, rm.roomsCount || 1)
        : null;
      const rc = parseVndInteger(rm?.roomCost) ?? (nightlySummary?.hasRates ? nightlySummary.grandTotal : null);
      if (rc === null) {
        roomIncomplete = true;
        const statusMsg = rm?.roomStatus === 'STOP_SALE'
          ? `${roomLabel}: Hạng phòng đang Dừng bán (Stop Sale) trong giai đoạn chọn — chỉ hỗ trợ Hỏi Sales.`
          : rm?.roomStatus === 'FIT_LIMIT_EXCEEDED'
            ? `${roomLabel}: Số phòng vượt giới hạn chương trình FIT (từ 9 phòng trở lên thuộc nhóm đoàn GIT) — vui lòng liên hệ Sales.`
            : rm?.roomStatus === 'BLACKOUT_DATES'
              ? `${roomLabel}: Kỳ lưu trú có đêm nằm trong giai đoạn loại trừ (blackout) của chương trình.`
              : rm?.roomStatus === 'CAPACITY_EXCEEDED'
                ? `${roomLabel}: Vượt quá định mức sức chứa của hạng phòng.`
                : rm?.roomStatus === 'UNCONFIRMED_MANDATORY'
                  ? `${roomLabel}: Còn khoản phụ thu Lễ/Tết bắt buộc cần Sales xác nhận.`
                  : rm?.roomStatus === 'ROOM_NOT_FOUND'
                    ? `${roomLabel}: Hạng phòng không còn khả dụng — vui lòng chọn lại hạng phòng.`
                    : `${roomLabel}: Chưa có giá phòng hợp lệ cho toàn kỳ lưu trú.`;
        missingFields.push({
          code: `room_${roomIndex}_cost`,
          fieldStatus: 'Chưa nhập',
          isRoomStatusBlock: explicitNonReady,
          message: statusMsg
        });
      } else {
        parsedRoomCost = rc;
      }
      // Mục 6: Optional Single-Room Supplement (strictly manual, NEVER auto-added for 1 adult / odd pax)
      if (rm?.singleSupplementEnabled === true) {
        const supVal = parseVndInteger(rm?.singleSupplement);
        if (supVal === null) {
          missingFields.push({
            code: `room_${roomIndex}_single_supplement`,
            fieldStatus: 'Chưa nhập',
            message: `${roomLabel}: Chưa nhập phụ thu phòng đơn.`
          });
        } else {
          parsedRoomCost += supVal;
        }
      }
      // T28-M03: Optional manual room surcharges (+ Phụ thu)
      if (Array.isArray(rm?.surcharges) && rm.surcharges.length > 0) {
        rm.surcharges.forEach((sc, scIdx) => {
          if (!sc || sc.enabled === false) return;
          const scAmt = parseVndInteger(sc.amount);
          const scQty = Math.max(1, Math.floor(Number(sc.qty || 1)));
          if (scAmt === null) {
            missingFields.push({
              code: `room_${roomIndex}_surcharge_${scIdx}`,
              fieldStatus: 'Chưa nhập',
              message: `${roomLabel}: Chưa nhập số tiền cho phụ thu "${sc.name || `#${scIdx + 1}`}".`
            });
          } else {
            parsedRoomCost += scAmt * scQty;
          }
        });
      }
    }

    // Bearers of this room's base roomCost: adults + any child explicitly chargedAsAdult (or children occupying a child-only room)
    const adultRoomBearers = adultsCount + childEntries.filter((c) => c.chargedAsAdult).length;
    const effectiveBearers = adultRoomBearers > 0 ? adultRoomBearers : childEntries.length;
    if (hasRoom && parsedRoomCost > 0 && effectiveBearers === 0) {
      missingFields.push({ code: `room_${roomIndex}_bearers`, message: `${roomLabel}: Cần có khách chịu chi phí phòng.` });
    }
    const roomShares = effectiveBearers > 0 ? splitPackageExactShares(parsedRoomCost, effectiveBearers) : [];
    let shareCursor = 0;

    for (let a = 0; a < adultsCount; a++) {
      const share = roomShares[shareCursor++] || 0;
      const adjusted = roomShares.length > 1 && share !== roomShares[0];
      pax.push({
        group: 'adult',
        roomIndex,
        roomLabel,
        dob: '',
        baseCost: share,
        hasPackageAdjustment: adjusted
      });
    }

    for (const ch of childEntries) {
      if (ch.surchargeUnconfirmed || ch.roomSurcharge === null) {
        roomIncomplete = true;
        missingFields.push({ code: `room_${roomIndex}_child_surcharge`, message: `${roomLabel}: Chưa xác định phụ thu phòng của trẻ em.` });
      }
      let base = ch.roomSurcharge || 0;
      let adjusted = false;
      if (ch.chargedAsAdult || adultRoomBearers === 0) {
        const sh = roomShares[shareCursor++] || 0;
        base += sh;
        adjusted = roomShares.length > 1 && sh !== roomShares[0];
      }
      pax.push({
        group: 'child',
        roomIndex,
        roomLabel,
        age: ch.age,
        dob: ch.dob,
        baseCost: base,
        hasPackageAdjustment: adjusted
      });
    }

    for (const inf of infantEntries) {
      pax.push({
        group: 'infant',
        roomIndex,
        roomLabel,
        age: 1,
        dob: inf.dob,
        baseCost: inf.roomSurcharge || 0,
        hasPackageAdjustment: false
      });
    }
  });

  return { pax, missingFields, roomIncomplete };
}

/**
 * Main Combo Calculation Entry Point.
 */
export function computeComboQuote(input = {}) {
  const rooms = Array.isArray(input.rooms) ? input.rooms : [];
  const { pax, missingFields, roomIncomplete } = buildPassengerSlots(rooms);

  const adults = pax.filter((p) => p.group === 'adult');
  const children = pax.filter((p) => p.group === 'child');
  const infants = pax.filter((p) => p.group === 'infant');

  if (pax.length === 0) {
    return {
      status: COMBO_QUOTE_STATUS.INVALID_PAX_STRUCTURE,
      isCombo: false,
      canFinalizeClientQuote: false,
      counts: { adults: 0, children: 0, infants: 0, totalPax: 0 },
      missingFields: [{ code: 'no_passengers', message: 'Vui lòng nhập ít nhất 1 hành khách.' }],
      staleFields: [],
      ageWarnings: [],
      componentTotals: { room: 0, transfer: 0, flight: 0, services: 0, baseTotal: 0, profitTotal: 0 },
      perPersonLines: [],
      grandTotal: null,
      provisionalHoldNotice: false
    };
  }

  let activeAddonCount = 0;
  const staleFields = [];
  let hasUnverifiedManualInput = false;

  // M19B: Isolate stale price checks per service (adding Transfer NEVER marks Flight stale and vice versa!)
  const currentSignature = createComboInputSignature(input);
  const currentFlightSignature = createFlightInputSignature(input);
  const currentTransferSignature = createTransferInputSignature(input);
  const extractLegacyFlightSig = (fullSig) => {
    const parts = String(fullSig || '').split('::');
    return parts.length >= 4 ? parts.slice(0, 4).join('::') : String(fullSig || '');
  };
  const extractLegacyTransferSig = (fullSig) => {
    const parts = String(fullSig || '').split('::');
    return parts.length >= 5 ? `${parts.slice(0, 3).join('::')}::${parts[4]}` : String(fullSig || '');
  };

  if (input.transfer?.enabled && !input.transfer?.includedInRoom && !input.transfer?.staleAcknowledged) {
    const confirmedTrSig = input.transfer.lastConfirmedSignature
      || (input.lastConfirmedSignature ? extractLegacyTransferSig(input.lastConfirmedSignature) : '');
    if (confirmedTrSig && confirmedTrSig !== currentTransferSignature) {
      staleFields.push({ code: 'transfer_stale', message: 'Thông số lưu trú/khách vừa thay đổi — vui lòng kiểm tra lại tổng tiền Xe đưa đón.' });
    }
  }
  if (input.flight?.enabled && !input.flight?.staleAcknowledged) {
    const confirmedFlSig = input.flight.lastConfirmedSignature
      || (input.lastConfirmedSignature ? extractLegacyFlightSig(input.lastConfirmedSignature) : '');
    if (confirmedFlSig && confirmedFlSig !== currentFlightSignature) {
      staleFields.push({ code: 'flight_stale', message: 'Ngày đi/về, chặng bay hoặc cơ cấu khách vừa thay đổi — vui lòng kiểm tra lại giá Vé máy bay.' });
    }
  }

  const roomBaseSum = pax.reduce((s, p) => s + p.baseCost, 0);

  // 1. TRANSFER (Xe đưa đón: entered as 1 group total for selected direction, default bearer = 'adults')
  let transferTotal = 0;
  const transfer = input.transfer || null;
  const includedItems = [];
  if (transfer && transfer.enabled) {
    activeAddonCount += 1;
    if (transfer.stale && !transfer.staleAcknowledged) {
      staleFields.push({ code: 'transfer_stale', message: 'Giá Xe đưa đón cần xác nhận lại sau khi đổi thông số.' });
    }
    if (transfer.includedInRoom || transfer.freeConfirmed) {
      includedItems.push({
        kind: 'transfer',
        name: transfer.name || 'Xe đưa đón',
        note: transfer.includedInRoom ? 'Đã bao gồm trong gói phòng' : 'Miễn phí'
      });
    } else {
      hasUnverifiedManualInput = !transfer.salesVerified;
      const tVal = parseVndInteger(transfer.totalAmount ?? transfer.amount);
      if (tVal === null) {
        missingFields.push({ code: 'transfer_amount', fieldStatus: 'Chưa nhập', message: 'Xe đưa đón: Chưa nhập tổng chi phí xe (hoặc đánh dấu Đã bao gồm).' });
      } else {
        transferTotal = tVal;
        const bearerMode = transfer.bearerMode === 'adults_children' ? 'adults_children' : 'adults';
        const targets = bearerMode === 'adults_children'
          ? pax.filter((p) => p.group === 'adult' || p.group === 'child')
          : (adults.length > 0 ? adults : children);
        if (targets.length === 0 && tVal > 0) {
          missingFields.push({ code: 'transfer_bearers', message: 'Xe đưa đón: Không có hành khách thuộc nhóm chịu phí.' });
        } else {
          const shares = splitPackageExactShares(tVal, targets.length);
          targets.forEach((p, idx) => {
            p.baseCost += shares[idx];
            if (shares.length > 1 && shares[idx] !== shares[0]) p.hasPackageAdjustment = true;
          });
        }
      }
    }
  }

  // 2. FLIGHT (Vé máy bay: per-person for full journey across 3 age bands; blank on active band -> MISSING!)
  let flightTotal = 0;
  const flight = input.flight || null;
  let ageWarnings = [];
  if (flight && flight.enabled) {
    activeAddonCount += 1;
    hasUnverifiedManualInput = hasUnverifiedManualInput || !flight.salesVerified;
    if (flight.stale && !flight.staleAcknowledged) {
      staleFields.push({ code: 'flight_stale', message: 'Giá Vé máy bay cần kiểm tra lại sau khi đổi thông số.' });
    }
    const dobsFromPax = pax.filter((p) => p.dob).map((p, idx) => ({ dob: p.dob, label: `Khách #${idx + 1}` }));
    const allDobs = Array.isArray(flight.passengerDobs) && flight.passengerDobs.length ? flight.passengerDobs : dobsFromPax;
    ageWarnings = detectFlightAgeBracketCrossovers(
      allDobs,
      flight.outboundDate || input.fromDate || '',
      flight.returnDate || input.toDate || ''
    );

    const checkBand = (groupList, rawFare, freeFlag, code, label) => {
      if (!groupList.length) return 0;
      if (freeFlag === true) return 0;
      const fare = parseVndInteger(rawFare);
      if (fare === null) {
        missingFields.push({ code, fieldStatus: 'Chưa nhập', message: `Vé máy bay (${label}): Chưa nhập đơn giá/người (ô trống không được tính là 0đ).` });
        return 0;
      }
      if (fare === 0 && !flight.allowZeroFareConfirmed && !freeFlag) {
        // Explicit "0" typed by user is only accepted if confirmed free/included or explicit 0 allowed; Wait:
        // Spec Part 2: "Bỏ trống là chưa có giá, không phải 0. Chỉ cho giá 0 khi xác nhận miễn phí hoặc đã bao gồm."
        if (String(rawFare).trim() === '0' && !flight.zeroConfirmed) {
          missingFields.push({ code: `${code}_zero_unconfirmed`, message: `Vé máy bay (${label}): Giá 0đ cần xác nhận Miễn phí / Đã bao gồm.` });
          return 0;
        }
      }
      groupList.forEach((p) => { p.baseCost += fare; });
      return fare * groupList.length;
    };

    flightTotal += checkBand(adults, flight.adultFare, flight.adultFree, 'flight_adult', 'Người lớn >= 12 tuổi');
    flightTotal += checkBand(children, flight.childFare, flight.childFree, 'flight_child', 'Trẻ em 2 - < 12 tuổi');
    flightTotal += checkBand(infants, flight.infantFare, flight.infantFree, 'flight_infant', 'Em bé < 2 tuổi');
  }

  // 3. EXTRA SERVICES (+ Thêm dịch vụ: unlimited rows, toggleable enabled keeping draft numbers, package vs per_person)
  let servicesTotal = 0;
  const services = Array.isArray(input.services) ? input.services : [];
  const activeServicesSummary = [];

  services.forEach((srv, sIdx) => {
    if (!srv || srv.enabled === false) return;
    activeAddonCount += 1;
    const sName = String(srv.name || `Dịch vụ #${sIdx + 1}`).trim();
    if (srv.stale && !srv.staleAcknowledged) {
      staleFields.push({ code: `service_${sIdx}_stale`, message: `${sName}: Cần kiểm tra lại giá sau khi đổi thông số.` });
    }
    if (srv.included || srv.includedInRoom) {
      includedItems.push({ kind: 'service', name: sName, note: srv.note || 'Đã bao gồm' });
      activeServicesSummary.push({ name: sName, mode: 'included', total: 0, note: srv.note || 'Đã bao gồm' });
      return;
    }

    const mode = srv.pricingMode === 'package' ? 'package' : 'per_person';
    const qty = Math.max(1, Math.floor(Number(srv.quantity || 1)));

    if (mode === 'package') {
      const pkgPrice = parseVndInteger(srv.packageAmount ?? srv.amount);
      if (pkgPrice === null) {
        missingFields.push({ code: `service_${sIdx}_amount`, fieldStatus: 'Chưa nhập', message: `${sName}: Chưa nhập giá gói dịch vụ.` });
        return;
      }
      const lineSum = pkgPrice * qty; // Never multiply by pax count!
      const bearerMode = srv.bearerMode === 'adults_children' ? 'adults_children' : 'adults';
      const targets = bearerMode === 'adults_children'
        ? pax.filter((p) => p.group === 'adult' || p.group === 'child')
        : (adults.length > 0 ? adults : children);
      if (targets.length === 0 && lineSum > 0) {
        missingFields.push({ code: `service_${sIdx}_bearers`, message: `${sName}: Không có khách thuộc nhóm chịu phí gói.` });
        return;
      }
      const shares = splitPackageExactShares(lineSum, targets.length);
      targets.forEach((p, idx) => {
        p.baseCost += shares[idx];
        if (shares.length > 1 && shares[idx] !== shares[0]) p.hasPackageAdjustment = true;
      });
      servicesTotal += lineSum;
      activeServicesSummary.push({ name: sName, mode: 'package', total: lineSum, note: srv.note || '' });
    } else {
      // Per-person service: supports separate adultPrice / childPrice / infantPrice OR a shared unitPrice with group flags
      const useAdult = srv.applyAdults !== false && adults.length > 0;
      const useChild = Boolean(srv.applyChildren) && children.length > 0;
      const useInfant = Boolean(srv.applyInfants) && infants.length > 0;
      let srvSum = 0;

      if (useAdult) {
        if (!srv.adultFree) {
          const ap = parseVndInteger(srv.adultPrice ?? srv.amount);
          if (ap === null) {
            missingFields.push({ code: `service_${sIdx}_adult`, fieldStatus: 'Chưa nhập', message: `${sName}: Chưa nhập đơn giá Người lớn.` });
          } else {
            const perPax = ap * qty;
            adults.forEach((p) => { p.baseCost += perPax; });
            srvSum += perPax * adults.length;
          }
        }
      }
      if (useChild) {
        if (!srv.childFree) {
          const cp = parseVndInteger(srv.childPrice ?? srv.amount);
          if (cp === null) {
            missingFields.push({ code: `service_${sIdx}_child`, fieldStatus: 'Chưa nhập', message: `${sName}: Chưa nhập đơn giá Trẻ em.` });
          } else {
            const perPax = cp * qty;
            children.forEach((p) => { p.baseCost += perPax; });
            srvSum += perPax * children.length;
          }
        }
      }
      if (useInfant) {
        if (!srv.infantFree) {
          const ip = parseVndInteger(srv.infantPrice ?? srv.amount);
          if (ip === null) {
            missingFields.push({ code: `service_${sIdx}_infant`, fieldStatus: 'Chưa nhập', message: `${sName}: Chưa nhập đơn giá Em bé.` });
          } else {
            const perPax = ip * qty;
            infants.forEach((p) => { p.baseCost += perPax; });
            srvSum += perPax * infants.length;
          }
        }
      }
      servicesTotal += srvSum;
      activeServicesSummary.push({ name: sName, mode: 'per_person', total: srvSum, note: srv.note || '' });
    }
  });

  const hasAnyRoom = rooms.some((r) => r && r.enabled !== false && r.hasRoom !== false);
  const isCombo = Boolean(hasAnyRoom && activeAddonCount > 0);

  // 4. PROFIT ("Cộng lãi" — VND/person/whole trip, NEVER multiplied by nights/legs/services; NO 200k-300k default!)
  const profitCfg = input.profit || {};
  const rawProfitAdult = profitCfg.adult;
  const rawProfitChild = profitCfg.child;
  const rawProfitInfant = profitCfg.infant;

  const profitAdultVal = parseVndInteger(rawProfitAdult);
  const hasExplicitAdultProfit = profitAdultVal !== null;
  const adultMargin = hasExplicitAdultProfit ? profitAdultVal : 0;
  const childMargin = parseVndInteger(rawProfitChild) ?? 0; // blank = 0 if not entered, or separate child margin
  const infantMargin = parseVndInteger(rawProfitInfant) ?? 0; // blank = 0

  let profitTotal = 0;
  pax.forEach((p) => {
    if (p.group === 'adult') {
      p.margin = adultMargin;
    } else if (p.group === 'child') {
      p.margin = childMargin;
    } else {
      p.margin = infantMargin;
    }
    p.finalUnitPrice = p.baseCost + p.margin;
    profitTotal += p.margin;
  });

  // 5. GROUP PER-PERSON LINES (distinct unit prices in same group split into separate lines so count * unitPrice === lineTotal!)
  const formatChildBucketAgeLabel = (ages = []) => {
    const uniq = [...new Set(
      (Array.isArray(ages) ? ages : [])
        .map((a) => Number(a))
        .filter((a) => Number.isFinite(a) && a >= 0)
    )].sort((a, b) => a - b);
    if (!uniq.length) return '';
    if (uniq.length === 1) return `${uniq[0]} tuổi`;
    const isContiguous = uniq.every((a, i) => i === 0 || a === uniq[i - 1] + 1);
    if (isContiguous || uniq.length >= 4) {
      return `${uniq[0]}–${uniq[uniq.length - 1]} tuổi`;
    }
    return `${uniq.join(', ')} tuổi`;
  };

  const groupOrder = [
    { key: 'adult', baseLabel: 'Người lớn', adjustedLabel: 'Người lớn (điều chỉnh chẵn gói)' },
    { key: 'child', baseLabel: 'Trẻ em (2 - dưới 12 tuổi)', adjustedLabel: 'Trẻ em (điều chỉnh chẵn gói)' },
    { key: 'infant', baseLabel: 'Em bé (dưới 2 tuổi)', adjustedLabel: 'Em bé (dưới 2 tuổi)' }
  ];

  let hasMultipleChildBuckets = false;
  const perPersonLines = [];
  for (const grp of groupOrder) {
    const members = pax.filter((p) => p.group === grp.key);
    if (!members.length) continue;
    const buckets = new Map();
    for (const m of members) {
      const bucketKey = `${m.finalUnitPrice}`;
      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, {
          group: grp.key,
          unitPrice: m.finalUnitPrice,
          count: 0,
          hasAdjusted: false,
          ages: []
        });
      }
      const b = buckets.get(bucketKey);
      b.count += 1;
      if (m.hasPackageAdjustment) b.hasAdjusted = true;
      if (grp.key === 'child' && m.age !== null && m.age !== undefined && m.age !== '' && Number.isFinite(Number(m.age))) {
        b.ages.push(Number(m.age));
      }
    }
    const sortedBuckets = Array.from(buckets.values()).sort((a, b) => a.unitPrice - b.unitPrice);
    if (grp.key === 'child' && sortedBuckets.length > 1) {
      hasMultipleChildBuckets = true;
    }
    sortedBuckets.forEach((b, idx) => {
      const isFreeInfant = grp.key === 'infant' && b.unitPrice === 0;
      const useAdjLabel = sortedBuckets.length > 1 && idx > 0 && b.hasAdjusted;
      const uniqueAges = [...new Set(b.ages)].sort((a, c) => a - c);
      const ageLabel = (grp.key === 'child' && sortedBuckets.length > 1)
        ? formatChildBucketAgeLabel(uniqueAges)
        : '';
      perPersonLines.push({
        group: b.group,
        label: useAdjLabel ? grp.adjustedLabel : grp.baseLabel,
        count: b.count,
        ages: grp.key === 'child' ? uniqueAges : [],
        ageLabel,
        unitPrice: b.unitPrice,
        lineTotal: b.count * b.unitPrice,
        isFreeDisplay: isFreeInfant,
        displayUnitPrice: isFreeInfant ? 'Miễn phí' : formatVndDisplay(b.unitPrice),
        displayLineTotal: isFreeInfant ? 'Miễn phí' : formatVndDisplay(b.count * b.unitPrice)
      });
    });
  }

  const baseTotal = roomBaseSum + transferTotal + flightTotal + servicesTotal;
  let computedGrandTotal = perPersonLines.reduce((s, l) => s + l.lineTotal, 0);

  // T23-M14 + [14.1]: Validate & apply optional manual allocation overrides ("Sửa phân bổ")
  // strictly guaranteeing that sum(count * unitPrice) === computedGrandTotal (never alters grand total!)
  let allocationOverrideResult = null;
  let finalPerPersonLines = perPersonLines;
  const rawManualOverrides = input.manualAllocationOverrides;
  if (rawManualOverrides && (Array.isArray(rawManualOverrides) ? rawManualOverrides.length > 0 : Object.keys(rawManualOverrides).length > 0)) {
    allocationOverrideResult = applyManualAllocationOverrides(perPersonLines, rawManualOverrides, computedGrandTotal);
    if (allocationOverrideResult.ok) {
      finalPerPersonLines = allocationOverrideResult.lines;
      computedGrandTotal = allocationOverrideResult.actualTotal;
    }
  }

  // Per-group breakdown for UI summary ("Tổng cộng lãi theo nhóm" + "Giá theo đối tượng")
  const groupSummary = ['adult', 'child', 'infant'].reduce((acc, gKey) => {
    const members = pax.filter((p) => p.group === gKey);
    const baseSum = members.reduce((s, m) => s + m.baseCost, 0);
    const marginSum = members.reduce((s, m) => s + m.margin, 0);
    const matchingLines = finalPerPersonLines.filter((l) => l.group === gKey);
    const sellSum = matchingLines.reduce((s, l) => s + l.lineTotal, 0);
    acc[gKey] = {
      count: members.length,
      baseTotal: baseSum,
      profitPerPax: gKey === 'adult' ? adultMargin : (gKey === 'child' ? childMargin : infantMargin),
      profitTotal: marginSum,
      sellTotal: sellSum
    };
    return acc;
  }, {});

  // Determine overall status precedence
  const hasManualMissing = missingFields.some((f) => !f.isRoomStatusBlock);
  const hasAllocationMismatch = Boolean(allocationOverrideResult && !allocationOverrideResult.ok);
  let status = COMBO_QUOTE_STATUS.READY_CLIENT_QUOTE;
  if (hasManualMissing) {
    status = COMBO_QUOTE_STATUS.MISSING_REQUIRED_INPUT;
  } else if (roomIncomplete) {
    status = COMBO_QUOTE_STATUS.ROOM_PRICE_INCOMPLETE;
  } else if (hasAllocationMismatch) {
    status = COMBO_QUOTE_STATUS.INVALID_PAX_STRUCTURE;
  } else if (ageWarnings.length > 0) {
    status = COMBO_QUOTE_STATUS.AGE_BRACKET_CROSSOVER_NEEDS_SALES;
  } else if (staleFields.length > 0) {
    status = COMBO_QUOTE_STATUS.STALE_MANUAL_INPUT_REVIEW;
  } else if (adults.length > 0 && !hasExplicitAdultProfit && input.requireAdultProfitForClientQuote !== false) {
    status = COMBO_QUOTE_STATUS.NEEDS_ADULT_PROFIT;
  }

  const allocationReport = buildAllocationTransparencyReport({
    perPersonLines: finalPerPersonLines,
    baseTotal,
    profitTotal,
    grandTotal: computedGrandTotal,
    manualOverrideApplied: Boolean(allocationOverrideResult?.ok),
    manualOverrideError: hasAllocationMismatch ? allocationOverrideResult : null
  });

  const canFinalizeClientQuote = status === COMBO_QUOTE_STATUS.READY_CLIENT_QUOTE;
  const flightSchedulePending = Boolean(flight && flight.enabled && !hasConfirmedFlightSchedule(flight));
  const flightItineraryLines = formatFlightItineraryLines(flight, input.fromDate, input.toDate);
  const provisionalHoldNotice = Boolean(
    hasUnverifiedManualInput
    || flightSchedulePending
    || (flight && flight.enabled && !flight.salesVerified)
    || (transfer && transfer.enabled && !transfer.includedInRoom && !transfer.salesVerified)
  );
  const provisionalLabel = flightSchedulePending
    ? 'Tạm tính – chưa chốt chuyến bay'
    : (provisionalHoldNotice ? 'Tạm tính, chưa giữ chỗ' : '');

  return {
    status,
    isCombo,
    signature: currentSignature,
    flightSignature: currentFlightSignature,
    transferSignature: currentTransferSignature,
    canFinalizeClientQuote,
    hasExplicitAdultProfit,
    flightSchedulePending,
    flightItineraryLines,
    provisionalHoldNotice,
    provisionalLabel,
    counts: {
      adults: adults.length,
      children: children.length,
      infants: infants.length,
      totalPax: pax.length
    },
    missingFields,
    missingFieldCodes: missingFields.map((m) => m.code),
    staleFields,
    ageWarnings,
    includedItems,
    activeServicesSummary,
    componentTotals: {
      room: roomBaseSum,
      transfer: transferTotal,
      flight: flightTotal,
      services: servicesTotal,
      baseTotal,
      profitTotal
    },
    groupSummary,
    allocationReport,
    hasMultipleChildBuckets,
    perPersonLines: finalPerPersonLines,
    grandTotal: (status === COMBO_QUOTE_STATUS.MISSING_REQUIRED_INPUT || status === COMBO_QUOTE_STATUS.ROOM_PRICE_INCOMPLETE)
      ? null
      : computedGrandTotal
  };
}

/**
 * T23-M14 + [14.1]: Validates user manual edits in "Sửa phân bổ" so that
 * sum(line.count * line.unitPrice) strictly equals expectedGrandTotal (0 VND drift).
 */
export function applyManualAllocationOverrides(perPersonLines = [], overrides = null, expectedGrandTotal = 0) {
  const baseLines = Array.isArray(perPersonLines) ? perPersonLines : [];
  const targetTotal = Math.round(Number(expectedGrandTotal || 0));
  const nextLines = baseLines.map((line, idx) => {
    let rawOverride;
    if (Array.isArray(overrides)) {
      const match = overrides.find((o) => o && (Number(o.index) === idx || (o.group && o.group === line.group && o.index === undefined)));
      if (match && match.unitPrice !== undefined) rawOverride = match.unitPrice;
    } else if (overrides && typeof overrides === 'object') {
      if (overrides[idx] !== undefined) rawOverride = overrides[idx];
      else if (overrides[line.group] !== undefined) rawOverride = overrides[line.group];
    }
    if (rawOverride === undefined || rawOverride === null || String(rawOverride).trim() === '') {
      return { ...line };
    }
    const parsed = parseVndInteger(rawOverride);
    if (parsed === null || parsed < 0) {
      return { ...line, _invalidOverride: true };
    }
    const count = Math.max(0, Math.floor(Number(line.count || 0)));
    const isFreeInfant = line.group === 'infant' && parsed === 0;
    const lineTotal = count * parsed;
    return {
      ...line,
      unitPrice: parsed,
      lineTotal,
      manualAdjusted: true,
      isFreeDisplay: isFreeInfant,
      displayUnitPrice: isFreeInfant ? 'Miễn phí' : formatVndDisplay(parsed),
      displayLineTotal: isFreeInfant ? 'Miễn phí' : formatVndDisplay(lineTotal)
    };
  });

  if (nextLines.some((l) => l._invalidOverride)) {
    return {
      ok: false,
      error: 'INVALID_ALLOCATION_UNIT_PRICE',
      expectedGrandTotal: targetTotal,
      actualTotal: null,
      delta: null,
      lines: baseLines,
      message: 'Đơn giá phân bổ phải là số nguyên không âm hợp lệ.'
    };
  }

  const actualTotal = nextLines.reduce((sum, l) => sum + Number(l.lineTotal || 0), 0);
  const delta = actualTotal - targetTotal;
  if (delta !== 0) {
    const absDelta = formatVndDisplay(Math.abs(delta));
    const signLabel = delta > 0 ? `vượt +${absDelta}` : `thiếu -${absDelta}`;
    return {
      ok: false,
      error: 'ALLOCATION_TOTAL_MISMATCH',
      expectedGrandTotal: targetTotal,
      actualTotal,
      delta,
      lines: nextLines,
      message: `Tổng phân bổ đang ${signLabel} so với tổng combo (${formatVndDisplay(targetTotal)}). Vui lòng điều chỉnh để khớp tuyệt đối.`
    };
  }

  return {
    ok: true,
    error: null,
    expectedGrandTotal: targetTotal,
    actualTotal,
    delta: 0,
    lines: nextLines,
    message: ''
  };
}

/**
 * Produces an audit-friendly transparency summary of exact cost allocation & rounding remainders.
 */
export function buildAllocationTransparencyReport({
  perPersonLines = [],
  baseTotal = 0,
  profitTotal = 0,
  grandTotal = 0,
  manualOverrideApplied = false,
  manualOverrideError = null
} = {}) {
  const lines = Array.isArray(perPersonLines) ? perPersonLines : [];
  const lineSum = lines.reduce((s, l) => s + Number(l.lineTotal || 0), 0);
  const expected = Math.round(Number(baseTotal || 0) + Number(profitTotal || 0));
  const adjustedLines = lines.filter((l) => /điều chỉnh chẵn gói/i.test(String(l.label || '')) || l.manualAdjusted);
  return {
    expectedTotal: expected,
    lineSum,
    grandTotal: Math.round(Number(grandTotal || 0)),
    sumMatchesTotal: lineSum === expected && lineSum === Math.round(Number(grandTotal || 0)),
    hasRemainderAdjustment: adjustedLines.length > 0,
    adjustedCount: adjustedLines.length,
    manualOverrideApplied: Boolean(manualOverrideApplied),
    manualOverrideError: manualOverrideError || null
  };
}

function normalizeScopeCmp(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function sanitizeRoomScopeLabel(rawLabel, roomsSummaryText) {
  let text = String(rawLabel || '').trim();
  const roomsTxt = String(roomsSummaryText || '').trim();
  if (!text) return '';
  if (!roomsTxt) return text;
  const normRoom = normalizeScopeCmp(roomsTxt);
  if (normalizeScopeCmp(text) === normRoom) return '';

  const escaped = roomsTxt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  text = text.replace(new RegExp(`\\s*\\(\\s*${escaped}\\s*\\)`, 'i'), '').replace(/\s{2,}/g, ' ').trim();
  if (!text || normalizeScopeCmp(text) === normRoom) return '';

  const roomTokens = roomsTxt
    .split(/[;,]+/)
    .map((t) => t.replace(/^(?:P\d+:\s*|\d+\s*[x×]\s*)/i, '').trim())
    .filter((t) => t.length >= 2);
  const textWithoutIncluded = text.replace(/\s*\(\s*đã\s*bao\s*gồm\s*\)\s*$/i, '').trim();
  if (roomTokens.length && roomTokens.some((tok) => {
    const nTok = normalizeScopeCmp(tok);
    return normalizeScopeCmp(text) === nTok || normalizeScopeCmp(textWithoutIncluded) === nTok;
  })) {
    return '';
  }
  const tailParen = /\s*\(([^()]+)\)\s*$/.exec(text);
  if (tailParen && roomTokens.length) {
    const insideNorm = normalizeScopeCmp(tailParen[1]);
    if (roomTokens.every((tok) => insideNorm.includes(normalizeScopeCmp(tok)))) {
      text = text.slice(0, tailParen.index).trim();
    }
  }
  return text;
}

/**
 * Strips all internal CTV costs, raw component costs, and profit margins so
 * client-facing Copy / Zalo / PDF payloads NEVER leak CTV base rates or profit!
 */
export function toSanitizedClientQuotePayload(comboResult, meta = {}) {
  const safeLines = (comboResult?.perPersonLines || []).map((l) => ({
    group: l.group,
    label: l.label,
    count: l.count,
    ageLabel: String(l.ageLabel || '').trim(),
    unitPrice: comboResult?.canFinalizeClientQuote ? l.unitPrice : null,
    lineTotal: comboResult?.canFinalizeClientQuote ? l.lineTotal : null,
    isFreeDisplay: Boolean(l.isFreeDisplay),
    displayUnitPrice: comboResult?.canFinalizeClientQuote ? l.displayUnitPrice : 'Đang cập nhật',
    displayLineTotal: comboResult?.canFinalizeClientQuote ? l.displayLineTotal : 'Đang cập nhật'
  }));

  const roomsSummaryClean = String(meta.roomsSummary || '').trim();
  const serviceLabels = [];
  const pushUniqueScope = (raw) => {
    const clean = sanitizeRoomScopeLabel(raw, roomsSummaryClean);
    if (clean && !serviceLabels.includes(clean)) serviceLabels.push(clean);
  };
  if (meta.roomSummary) pushUniqueScope(meta.roomSummary);
  if (meta.flightSummary) pushUniqueScope(meta.flightSummary);
  if (meta.transferSummary) pushUniqueScope(meta.transferSummary);
  for (const srv of (comboResult?.activeServicesSummary || [])) {
    pushUniqueScope(srv.mode === 'included' ? `${srv.name} (Đã bao gồm)` : srv.name);
  }
  for (const inc of (comboResult?.includedItems || [])) {
    pushUniqueScope(`${inc.name} (${inc.note || 'Đã bao gồm'})`);
  }

  const fromDateStr = String(meta.fromDate || '');
  const toDateStr = String(meta.toDate || '');
  const nightsNum = Number(meta.nights || 0);
  const fromShort = formatComboDateDdMm(fromDateStr);
  const toShort = formatComboDateDdMm(toDateStr);
  const headerDateRange = formatComboHeaderDateRange(fromDateStr, toDateStr);
  const dateRangeLabel = (fromShort && toShort)
    ? `${fromShort} – ${toShort}${nightsNum > 0 ? ` (${nightsNum} đêm)` : ''}`
    : '';
  const rawItinerary = Array.isArray(comboResult?.flightItineraryLines)
    ? comboResult.flightItineraryLines.map((l) => String(l || '').replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '').trim()).filter(Boolean)
    : [];
  const flightLegLines = rawItinerary.filter((l) => /^Chiều\s+(?:đi|về)/i.test(l));
  const flightHeaderFromItinerary = rawItinerary.find((l) => !/^Chiều\s+(?:đi|về)/i.test(l)) || '';
  const flightBullet = String(meta.flightSummary || flightHeaderFromItinerary || '').trim();
  const hasFlight = Boolean(
    flightBullet
    || flightLegLines.length > 0
    || comboResult?.flightSchedulePending
    || (comboResult?.componentTotals && Number(comboResult.componentTotals.flight || 0) > 0)
  );
  const extraServiceLabels = serviceLabels.filter((lbl) => {
    if (flightBullet && normalizeScopeCmp(lbl) === normalizeScopeCmp(flightBullet)) return false;
    if (flightHeaderFromItinerary && normalizeScopeCmp(lbl) === normalizeScopeCmp(flightHeaderFromItinerary)) return false;
    return true;
  });

  return Object.freeze({
    quoteId: String(meta.quoteId || `TTQ-${Date.now()}`),
    createdAtIso: String(meta.createdAtIso || new Date().toISOString()),
    hotelName: String(meta.hotelName || ''),
    programTitle: String(meta.programTitle || ''),
    programDisplayTitle: String(meta.programDisplayTitle || meta.programTitle || ''),
    marketLabel: String(meta.marketLabel || meta.rawMarketLabel || ''),
    rawMarketLabel: String(meta.rawMarketLabel || meta.marketLabel || ''),
    fromDate: fromDateStr,
    toDate: toDateStr,
    nights: nightsNum,
    headerDateRange,
    dateRangeLabel,
    roomsSummary: roomsSummaryClean,
    status: comboResult?.status || COMBO_QUOTE_STATUS.MISSING_REQUIRED_INPUT,
    isCombo: Boolean(comboResult?.isCombo),
    hasFlight,
    flightBullet,
    flightLegLines,
    canFinalizeClientQuote: Boolean(comboResult?.canFinalizeClientQuote),
    flightSchedulePending: Boolean(comboResult?.flightSchedulePending),
    flightItineraryLines: rawItinerary,
    provisionalHoldNotice: Boolean(comboResult?.provisionalHoldNotice),
    provisionalLabel: String(comboResult?.provisionalLabel || ''),
    counts: { ...(comboResult?.counts || { adults: 0, children: 0, infants: 0, totalPax: 0 }) },
    includedScope: serviceLabels,
    extraServiceLabels,
    hasMultipleChildBuckets: Boolean(comboResult?.hasMultipleChildBuckets),
    perPersonLines: safeLines,
    grandTotal: comboResult?.canFinalizeClientQuote ? comboResult.grandTotal : null,
    displayGrandTotal: (comboResult?.canFinalizeClientQuote && Number.isFinite(comboResult?.grandTotal))
      ? formatVndDisplay(comboResult.grandTotal)
      : '',
    missingMessages: (comboResult?.missingFields || []).map((m) => m.message),
    staleMessages: (comboResult?.staleFields || []).map((m) => m.message),
    ageWarningMessages: (comboResult?.ageWarnings || []).map((w) => w.message),
    conditions: Array.isArray(meta.conditions) ? [...meta.conditions] : [],
    senderName: String(meta.senderName || '').trim(),
    senderPhone: String(meta.senderPhone || '').trim()
  });
}

/**
 * Formats a single group line for the client-facing "Giá combo" block (Mục 11 Shilla Monogram template).
 */
export function formatComboGroupPriceLine(row, { singleInline = false } = {}) {
  const count = Math.floor(Number(row?.count || 0));
  if (!row || count <= 0) return '';
  const group = row.group || 'adult';
  const isAdjusted = /điều chỉnh chẵn gói/i.test(String(row.label || ''));
  const ageLabel = group === 'child' ? String(row.ageLabel || '').trim() : '';
  let groupLabel = 'Người lớn';
  let groupLower = 'người lớn';
  let unitSuffix = '/người';
  if (group === 'child') {
    const childBase = ageLabel ? `Trẻ em ${ageLabel}` : 'Trẻ em';
    groupLabel = isAdjusted ? `${childBase} - điều chỉnh chẵn gói` : childBase;
    groupLower = ageLabel ? `trẻ em ${ageLabel}` : 'trẻ em';
    unitSuffix = '/trẻ';
  } else if (group === 'infant') {
    groupLabel = 'Em bé';
    groupLower = 'em bé';
    unitSuffix = '/bé';
  } else if (isAdjusted) {
    groupLabel = 'Người lớn - điều chỉnh chẵn gói';
  }
  const isFree = Boolean(row.isFreeDisplay || (group === 'infant' && row.unitPrice === 0));
  const unitStr = String(row.displayUnitPrice || formatVndDisplay(row.unitPrice) || 'Đang cập nhật');
  if (singleInline) {
    const pricePart = isFree ? 'Miễn phí' : `${unitStr}${unitSuffix}`;
    return `${pricePart} (${count} ${groupLower})`;
  }
  const fullLabel = count >= 2 ? `${groupLabel} (${count})` : groupLabel;
  if (isFree) {
    return `${fullLabel}: Miễn phí`;
  }
  return `${fullLabel}: ${unitStr}${unitSuffix}`;
}

export const DEFAULT_COMBO_CONTACT_PHONE = '0969 024 222';

/**
 * Formats client-facing Zalo / clipboard text using the approved Shilla Monogram template (Issue #11, 0 NET / 0 profit leak).
 */
export function renderComboClientText(sanitizedPayload) {
  const p = sanitizedPayload || {};
  const lines = [];
  const heading = p.isCombo ? 'BÁO GIÁ COMBO NGHỈ DƯỠNG' : 'BÁO GIÁ NGHỈ DƯỠNG';
  const hotelUpper = String(p.hotelName || 'TIMES TRAVEL').trim().toUpperCase();
  const compactRange = String(p.headerDateRange || formatComboHeaderDateRange(p.fromDate, p.toDate) || '').trim();
  lines.push(heading);
  lines.push(compactRange ? `${hotelUpper} | ${compactRange}` : hotelUpper);
  lines.push('');

  lines.push(p.isCombo ? 'Kính gửi Quý khách, combo bao gồm:' : 'Kính gửi Quý khách, dịch vụ bao gồm:');

  const bullets = [];
  const pushBullet = (txt) => {
    const clean = String(txt || '').trim();
    if (!clean) return;
    if (!bullets.some((b) => normalizeScopeCmp(b) === normalizeScopeCmp(clean))) {
      bullets.push(clean);
    }
  };

  if (p.roomsSummary) {
    const hasNightsPrefix = /\b\d+\s*đêm\b/i.test(p.roomsSummary);
    const roomLine = (!hasNightsPrefix && Number(p.nights) > 0)
      ? `${p.nights} đêm ${p.roomsSummary}`
      : p.roomsSummary;
    pushBullet(roomLine);
  }

  const rawItinerary = Array.isArray(p.flightItineraryLines)
    ? p.flightItineraryLines.map((l) => String(l || '').replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '').trim()).filter(Boolean)
    : [];
  const flightLegs = Array.isArray(p.flightLegLines) && p.flightLegLines.length
    ? p.flightLegLines.map((l) => String(l || '').replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '').trim()).filter(Boolean)
    : rawItinerary.filter((l) => /^Chiều\s+(?:đi|về)/i.test(l));
  const flightHeaderFromItin = rawItinerary.find((l) => !/^Chiều\s+(?:đi|về)/i.test(l)) || '';
  const flightSummaryLine = String(p.flightBullet || flightHeaderFromItin || '').trim();
  const hasFlight = Boolean(p.hasFlight || flightSummaryLine || flightLegs.length > 0 || p.flightSchedulePending);

  const scopePool = Array.isArray(p.extraServiceLabels)
    ? p.extraServiceLabels
    : (Array.isArray(p.includedScope) ? p.includedScope : []);
  const cleanScope = scopePool
    .map((item) => sanitizeRoomScopeLabel(item, p.roomsSummary))
    .filter((item) => {
      if (!item) return false;
      if (flightSummaryLine && normalizeScopeCmp(item) === normalizeScopeCmp(flightSummaryLine)) return false;
      if (flightHeaderFromItin && normalizeScopeCmp(item) === normalizeScopeCmp(flightHeaderFromItin)) return false;
      return true;
    });

  for (const b of bullets) lines.push(`• ${b}`);

  if (hasFlight) {
    const flTitle = flightSummaryLine || 'Vé máy bay khứ hồi';
    lines.push(`• ${flTitle}`);
    for (const leg of flightLegs) {
      lines.push(`  ${leg}`);
    }
  }

  for (const item of cleanScope) {
    if (!bullets.some((b) => normalizeScopeCmp(b) === normalizeScopeCmp(item))) {
      lines.push(`• ${item}`);
    }
  }

  const pricedRows = (Array.isArray(p.perPersonLines) ? p.perPersonLines : []).filter((r) => Math.floor(Number(r?.count || 0)) > 0);
  if (p.canFinalizeClientQuote && Number.isFinite(p.grandTotal)) {
    lines.push('');
    if (pricedRows.length === 1) {
      const inlinePrice = formatComboGroupPriceLine(pricedRows[0], { singleInline: true });
      lines.push(`Giá combo: ${inlinePrice}`);
    } else if (pricedRows.length > 1) {
      lines.push('Giá combo:');
      for (const row of pricedRows) {
        const formattedLine = formatComboGroupPriceLine(row);
        if (formattedLine) lines.push(`• ${formattedLine}`);
      }
    }
    lines.push(`Tổng: ${p.displayGrandTotal}`);
  } else {
    lines.push('');
    lines.push('Tình trạng báo giá: Chưa đủ dữ liệu để chốt giá trọn gói.');
    for (const msg of (p.missingMessages || [])) lines.push(`• ${msg}`);
    for (const msg of (p.ageWarningMessages || [])) lines.push(`• ${msg}`);
    for (const msg of (p.staleMessages || [])) lines.push(`• ${msg}`);
  }

  lines.push('');
  lines.push(
    hasFlight
      ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
      : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.'
  );
  // T23-M14: Strictly omit "Tư vấn và đặt dịch vụ" and any phone/Zalo OA contact line from client quote text.
  return lines.join('\n');
}

export const buildComboShareText = renderComboClientText;

/**
 * v6.11.5 (T27-M05 B5) — Validates strict allocation parity:
 * 1) sum of allocated service shares === serviceTotal
 * 2) sum of per-person group totals === grandTotal
 * Returns { balanced, serviceTotal, allocatedServiceTotal, groupTotal, grandTotal, delta, reason }.
 */
export function validateComboAllocationBalance(comboResult) {
  if (!comboResult || typeof comboResult !== 'object') {
    return {
      balanced: false,
      serviceTotal: 0,
      allocatedServiceTotal: 0,
      groupTotal: 0,
      grandTotal: 0,
      delta: 0,
      reason: 'Chưa có dữ liệu tính combo.'
    };
  }
  const comp = comboResult.componentTotals || {};
  const serviceTotal = Math.round(
    Number(comp.room || 0)
    + Number(comp.flight || 0)
    + Number(comp.transfer || 0)
    + Number(comp.services || 0)
  );
  const grandTotal = Math.round(Number(comboResult.grandTotal || 0));
  const profitTotal = Math.round(Number(comboResult.totalProfit ?? (grandTotal - serviceTotal)));
  const groupLines = Array.isArray(comboResult.perPersonLines) ? comboResult.perPersonLines : [];
  const groupTotal = Math.round(
    groupLines.reduce((acc, ln) => acc + Math.round(Number(ln?.lineTotal || 0)), 0)
  );
  const allocatedServiceTotal = Math.round(groupTotal - profitTotal);
  const serviceDelta = allocatedServiceTotal - serviceTotal;
  const grandDelta = groupTotal - grandTotal;
  const balanced = serviceDelta === 0 && grandDelta === 0;
  let reason = '';
  if (!balanced) {
    reason = grandDelta !== 0
      ? `Tổng theo nhóm đối tượng lệch tổng báo giá ${formatVndDisplay(Math.abs(grandDelta))}.`
      : `Tổng phân bổ dịch vụ lệch tổng giá dịch vụ ${formatVndDisplay(Math.abs(serviceDelta))}.`;
  }
  return {
    balanced,
    serviceTotal,
    allocatedServiceTotal,
    groupTotal,
    grandTotal,
    delta: grandDelta !== 0 ? grandDelta : serviceDelta,
    reason
  };
}

/**
 * Strips forbidden demo/internal phrases from client-facing quote text (T27-M05 B6).
 */
export function sanitizeClientQuoteDisplayText(rawText) {
  return String(rawText || '')
    .replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '')
    .replace(/^.*(?:mẫu\s+minh\s+họa|tư\s+vấn\s+và\s+đặt\s+dịch\s+vụ).*$/gimu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
