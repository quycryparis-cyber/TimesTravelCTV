/* TimesTravelCTV v4.1 | Engine kiểm quỹ phòng Allotment & Lock (chống đếm trùng, bảo mật nội bộ Sales-Only)
 * - Ghép chặt bằng hotelCode + exact roomType + từng đêm ở + poolCode (không đoán gần đúng)
 * - Chống đếm trùng lock vs allotment và lock vs booking tách (VD: Marriott lock 1687733 -> booking 1732986)
 * - 3 trạng thái rạch ròi: AVAILABLE ("Còn X phòng") · SOLD_OUT ("Hết quỹ") · NEED_SALES_CHECK ("Cần Sales kiểm quỹ")
 * - Tuyệt đối không lộ giá NET, mã Tourkit/booking, tiền cọc, ghi chú nội bộ hay dữ liệu khách */

export const PILOT_HOTEL_MAP = Object.freeze({
  PRC: { hotelId: 'c4ab9a9d2e6379ac459745aa02d9336e', hotelName: 'SEL DE MER (PRINCE HOTEL) 5*', mode: 'contract' },
  MNN: { hotelId: 'e078b422134e7d3b2203b0c863137ff7', hotelName: 'MARRIOTT DANANG NON NƯỚC 5*', mode: 'contract_and_lock' }
});

export const ALLOTMENT_STATUS_LABELS = Object.freeze({
  AVAILABLE: 'Còn quỹ',
  SOLD_OUT: 'Hết quỹ',
  NEED_SALES_CHECK: 'Cần Sales kiểm quỹ'
});

const normKey = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().replace(/\s+/g, ' ').trim();

export function isNonSellablePoolCode(poolCode) {
  const k = normKey(poolCode);
  if (!k) return true;
  return /^(?:BK\s*RIENG|DAT\s*RIENG|KHACH\s*RIENG)/.test(k);
}

export function isPendingOrCheckCode(poolCode, noteText) {
  const k = normKey(poolCode);
  const n = normKey(noteText);
  return /^(?:KT\s*QUY|LOCK\s*CHO\s*MA|CHO\s*KS|HOI\s*KS|PENDING|TBA)/.test(k) || /\bKT\s*QUY\b/.test(n);
}

export function sanitizePoolCodePublic(rawCode) {
  const s = String(rawCode || '').trim();
  if (!s) return '';
  // Mask private guest booking references; keep only safe pool code prefix/id
  if (isNonSellablePoolCode(s)) return 'PRIVATE_EXCLUDED';
  return s.replace(/\s+/g, ' ').slice(0, 48);
}

/**
 * Evaluate a single night-pool row from an Allotment tab strictly following business rules.
 */
export function evaluateNightRow(row, { todayIso, maxAgeHours = 72 } = {}) {
  const today = todayIso || new Date().toISOString().slice(0, 10);
  const poolCode = String(row.poolCode || '').trim();
  const note = String(row.note || '').trim();

  // Private guest bookings NEVER enter sellable pool
  if (isNonSellablePoolCode(poolCode)) return null;

  const isLock = /\bLOCK\b/i.test(poolCode) || row.poolKind === 'lock';
  const poolKind = isLock ? 'lock' : 'contract';

  // Stop-sell or release deadline passed -> never report available
  const releaseDate = row.releaseDate ? String(row.releaseDate).slice(0, 10) : null;
  const pastRelease = Boolean(releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate) && releaseDate < today)
    || /DEN HAN NHA/i.test(normKey(note));

  if (row.stopSell === true) {
    return {
      date: row.date, roomType: row.roomType, poolCode: sanitizePoolCodePublic(poolCode), poolKind,
      available: 0, status: 'SOLD_OUT', reason: 'STOP_SELL', releaseDate, reconciledAt: row.reconciledAt || null
    };
  }
  if (pastRelease) {
    return {
      date: row.date, roomType: row.roomType, poolCode: sanitizePoolCodePublic(poolCode), poolKind,
      available: 0, status: 'SOLD_OUT', reason: 'PAST_RELEASE', releaseDate, reconciledAt: row.reconciledAt || null
    };
  }

  // Pending / KT Quỹ / unchecked / blank / stale -> NEED_SALES_CHECK (NEVER convert to 0 or available!)
  let isStale = false;
  if (row.reconciledAt && maxAgeHours > 0) {
    const recMs = Date.parse(String(row.reconciledAt).replace(' ', 'T'));
    const refMs = Date.parse(today + 'T23:59:59Z');
    if (Number.isFinite(recMs) && Number.isFinite(refMs) && (refMs - recMs) > maxAgeHours * 3600000) {
      isStale = true;
    }
  }
  const hasValidNum = Number.isInteger(row.available) && row.available >= 0;
  if (
    row.needCheck === true ||
    row.reconciled !== true ||
    isPendingOrCheckCode(poolCode, note) ||
    !hasValidNum ||
    isStale
  ) {
    return {
      date: row.date, roomType: row.roomType, poolCode: sanitizePoolCodePublic(poolCode), poolKind,
      available: null, status: 'NEED_SALES_CHECK',
      reason: isStale ? 'STALE_DATA' : (row.needCheck ? 'FLAG_NEED_CHECK' : (!hasValidNum ? 'MISSING_COUNT' : 'UNRECONCILED_OR_PENDING')),
      releaseDate, reconciledAt: row.reconciledAt || null
    };
  }

  if (row.available === 0) {
    return {
      date: row.date, roomType: row.roomType, poolCode: sanitizePoolCodePublic(poolCode), poolKind,
      available: 0, status: 'SOLD_OUT', reason: 'VERIFIED_ZERO', releaseDate, reconciledAt: row.reconciledAt || null
    };
  }

  return {
    date: row.date, roomType: row.roomType, poolCode: sanitizePoolCodePublic(poolCode), poolKind,
    available: row.available, status: 'AVAILABLE', reason: 'VERIFIED_OK', releaseDate, reconciledAt: row.reconciledAt || null
  };
}

/**
 * Reconcile Lock detail entries against Allotment rows with ZERO double-counting:
 * - If a lock code already exists in Allotment rows, detail row is ignored (reconciliation-only).
 * - If a lock has split child bookings, remaining = max(0, total - sold - splitSold).
 */
export function mergeAllotmentAndLocks(allotmentRows = [], lockDetailRows = [], opts = {}) {
  const out = [];
  const seenKeys = new Set();
  const allotmentLockCodes = new Set();

  for (const raw of allotmentRows) {
    const ev = evaluateNightRow(raw, opts);
    if (!ev) continue;
    const dedupKey = `${ev.date}|${normKey(ev.roomType)}|${normKey(ev.poolCode)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    const codeDigits = String(ev.poolCode).match(/\d{5,}/g) || [];
    for (const d of codeDigits) allotmentLockCodes.add(d);
    out.push(ev);
  }

  for (const lk of lockDetailRows) {
    if (!lk || !lk.date || !lk.roomType || !lk.lockCode) continue;
    const digits = String(lk.lockCode).match(/\d{5,}/g) || [String(lk.lockCode).trim()];
    // Already tracked inside Allotment tab -> DO NOT add a second time!
    if (digits.some(d => allotmentLockCodes.has(d))) continue;
    const total = Number(lk.total || 0);
    const sold = Number(lk.sold || 0);
    const splitSold = Number(lk.splitSold || 0);
    const computedAvail = Number.isInteger(lk.available) ? Math.min(lk.available, Math.max(0, total - sold - splitSold)) : Math.max(0, total - sold - splitSold);
    const ev = evaluateNightRow({
      ...lk,
      poolCode: 'LOCK • ' + String(lk.lockCode).trim(),
      poolKind: 'lock',
      available: computedAvail
    }, opts);
    if (!ev) continue;
    const dedupKey = `${ev.date}|${normKey(ev.roomType)}|${normKey(ev.poolCode)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    out.push(ev);
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.roomType.localeCompare(b.roomType, 'vi'));
}

export function listStayDates(fromDate, toDate) {
  const out = [];
  const start = Date.parse(String(fromDate || '') + 'T00:00:00Z');
  const end = Date.parse(String(toDate || '') + 'T00:00:00Z');
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return out;
  const maxNights = Math.min(30, Math.round((end - start) / 86400000));
  for (let i = 0; i < maxNights; i++) {
    out.push(new Date(start + i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Multi-night strict stay check:
 * Confirms AVAILABLE ONLY IF every single night has verified sellable pool >= roomsNeeded for exact roomType.
 */
export function evaluateMultiNightStay(allotmentDoc, { roomType, fromDate, toDate, roomsNeeded = 1, syncStatus = null } = {}) {
  const nightsNeeded = listStayDates(fromDate, toDate);
  if (!nightsNeeded.length) return { status: 'NEED_SALES_CHECK', label: 'Chọn ngày hợp lệ', minAvailable: null, nights: [] };
  // FAIL-CLOSED RULE: If sync errored or is explicitly unhealthy, NEVER confirm room availability!
  if ((syncStatus && syncStatus.ok === false) || allotmentDoc?.syncHealthy === false) {
    return {
      status: 'NEED_SALES_CHECK',
      syncError: true,
      label: 'Dữ liệu quỹ chưa cập nhật — Cần Sales kiểm quỹ trực tiếp (không xác nhận còn phòng)',
      minAvailable: null,
      nights: nightsNeeded.map(dt => ({ date: dt, status: 'NEED_SALES_CHECK', available: null, pools: [], note: 'Chưa cập nhật mới nhất' }))
    };
  }
  const targetRoom = normKey(roomType);
  const rows = Array.isArray(allotmentDoc?.nights) ? allotmentDoc.nights : [];

  const breakdown = [];
  let hasSoldOut = false;
  let hasNeedCheck = false;
  let minAvail = Infinity;

  for (const dt of nightsNeeded) {
    const matches = rows.filter(r => r.date === dt && normKey(r.roomType) === targetRoom);
    if (!matches.length) {
      hasNeedCheck = true;
      breakdown.push({ date: dt, status: 'NEED_SALES_CHECK', available: null, pools: [], note: 'Chưa có dòng quỹ cho đêm này' });
      continue;
    }
    const verifiedAvail = matches.filter(m => m.status === 'AVAILABLE' && Number.isInteger(m.available));
    const sumAvail = verifiedAvail.reduce((acc, m) => acc + m.available, 0);
    const anyNeedCheck = matches.some(m => m.status === 'NEED_SALES_CHECK');
    const allSoldOut = matches.every(m => m.status === 'SOLD_OUT');

    if (sumAvail >= roomsNeeded) {
      if (sumAvail < minAvail) minAvail = sumAvail;
      breakdown.push({ date: dt, status: 'AVAILABLE', available: sumAvail, pools: matches, note: `Còn ${sumAvail} phòng` });
    } else if (anyNeedCheck) {
      hasNeedCheck = true;
      breakdown.push({ date: dt, status: 'NEED_SALES_CHECK', available: null, pools: matches, note: 'Cần Sales kiểm quỹ' });
    } else if (allSoldOut || sumAvail < roomsNeeded) {
      hasSoldOut = true;
      minAvail = Math.min(minAvail, sumAvail);
      breakdown.push({ date: dt, status: 'SOLD_OUT', available: sumAvail, pools: matches, note: sumAvail === 0 ? 'Hết quỹ' : `Chỉ còn ${sumAvail}/${roomsNeeded} phòng` });
    }
  }

  if (hasSoldOut) {
    return {
      status: 'SOLD_OUT',
      label: 'Hết quỹ cho kỳ ở này',
      minAvailable: Number.isFinite(minAvail) ? minAvail : 0,
      nights: breakdown
    };
  }
  if (hasNeedCheck) {
    return {
      status: 'NEED_SALES_CHECK',
      label: 'Cần Sales kiểm quỹ',
      minAvailable: null,
      nights: breakdown
    };
  }
  return {
    status: 'AVAILABLE',
    label: `Còn ${minAvail} phòng (đủ ${roomsNeeded} phòng × ${nightsNeeded.length} đêm)`,
    minAvailable: minAvail,
    nights: breakdown
  };
}

/**
 * Defense-in-depth sanitizer ensuring zero NET / Tourkit / deposit / guest fields ever leave the server.
 */
export function sanitizeCtvAllotmentExport(doc) {
  return {
    fundId: String(doc?.fundId || doc?.hotelCode || ''),
    fundName: String(doc?.fundName || doc?.hotelName || ''),
    fundType: doc?.fundType === 'lock_pool' ? 'lock_pool' : 'allotment',
    hotelCode: String(doc?.hotelCode || ''),
    hotelId: String(doc?.hotelId || ''),
    hotelName: String(doc?.hotelName || doc?.fundName || ''),
    reconciledAt: doc?.reconciledAt || null,
    updatedAt: doc?.updatedAt || new Date().toISOString(),
    roomTypes: Array.isArray(doc?.roomTypes) ? [...new Set(doc.roomTypes.map(String))] : [],
    nights: (Array.isArray(doc?.nights) ? doc.nights : []).map(n => ({
      date: String(n.date || '').slice(0, 10),
      roomType: String(n.roomType || ''),
      poolKind: n.poolKind === 'lock' ? 'lock' : 'contract',
      available: Number.isInteger(n.available) ? n.available : null,
      status: ['AVAILABLE', 'SOLD_OUT', 'NEED_SALES_CHECK'].includes(n.status) ? n.status : 'NEED_SALES_CHECK',
      releaseDate: n.releaseDate ? String(n.releaseDate).slice(0, 10) : null
    }))
  };
}

export function sanitizeAllotmentExport(doc) {
  return {
    hotelCode: String(doc?.hotelCode || ''),
    hotelId: String(doc?.hotelId || ''),
    hotelName: String(doc?.hotelName || ''),
    pilotOnly: doc?.pilotOnly !== false,
    reconciledAt: doc?.reconciledAt || null,
    updatedAt: doc?.updatedAt || new Date().toISOString(),
    roomTypes: Array.isArray(doc?.roomTypes) ? [...new Set(doc.roomTypes.map(String))] : [],
    nights: (Array.isArray(doc?.nights) ? doc.nights : []).map(n => ({
      date: String(n.date || '').slice(0, 10),
      roomType: String(n.roomType || ''),
      poolCode: sanitizePoolCodePublic(n.poolCode),
      poolKind: n.poolKind === 'lock' ? 'lock' : 'contract',
      available: Number.isInteger(n.available) ? n.available : null,
      status: ['AVAILABLE', 'SOLD_OUT', 'NEED_SALES_CHECK'].includes(n.status) ? n.status : 'NEED_SALES_CHECK',
      reason: String(n.reason || ''),
      releaseDate: n.releaseDate ? String(n.releaseDate).slice(0, 10) : null
    }))
  };
}

/**
 * Extract unique occasion filter options directly from source funds without fabricating labels.
 */
export function extractAllotmentOccasions(funds = [], { isStaff = false } = {}) {
  const seen = new Map();
  let hasWeekday = false;
  for (const f of (Array.isArray(funds) ? funds : [])) {
    if (!f || typeof f !== 'object') continue;
    if (!isStaff && f.ctvVisible === false) continue;
    const rawLabel = String(f.occasionLabel || f.occasion || '').trim();
    const isWeekday = !rawLabel || /^ng[aà]y\s*th[uư][oờ]ng$/i.test(rawLabel) || f.occasionType === 'weekday';
    if (isWeekday && !rawLabel) {
      hasWeekday = true;
    } else if (/^ng[aà]y\s*th[uư][oờ]ng$/i.test(rawLabel)) {
      hasWeekday = true;
    } else if (rawLabel) {
      const k = normKey(rawLabel);
      if (!seen.has(k)) seen.set(k, rawLabel);
    }
  }
  const options = [{ key: 'all', label: 'Tất cả' }];
  if (hasWeekday) options.push({ key: 'weekday', label: 'Ngày thường' });
  for (const [k, label] of seen.entries()) {
    options.push({ key: k, label });
  }
  return options;
}

/**
 * Allotment V2 Card Normalizer (Mục #23):
 * - Default filter 'all' shows both 'Ngày thường' and source-defined occasions (never guesses missing occasion labels)
 * - Same hotel with multiple funds/occasions stays as SEPARATE cards (NEVER cross-summed)
 * - Only counts stay nights (excludes checkOut date when provided); >3 nights shows 3 first + hiddenNightsCount
 * - Strict RBAC:
 *   - CTV (isStaff === false): only ctvVisible !== false; night statuses: missing -> 'Cần Sales kiểm',
 *     available === 0 -> 'Hết quỹ Times', >0 -> available + ctvPriceVnd; ZERO leak of totalQuota/sold/held/releaseDate/internalNote/netPrice;
 *     blank ctvNote -> showCtvNote: false (hidden)
 *   - Staff (isStaff === true): full operational stats + unpublished funds + internalNote & ctvNote
 */
export function buildAllotmentCardsV2(funds = [], { isStaff = false, filterOccasion = 'all', todayIso = '' } = {}) {
  const list = Array.isArray(funds) ? funds : [];
  const filterNorm = normKey(filterOccasion || 'all');
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? String(todayIso) : '';
  const cards = [];

  for (let idx = 0; idx < list.length; idx++) {
    const fund = list[idx];
    if (!fund || typeof fund !== 'object') continue;
    if (!isStaff && fund.ctvVisible === false) continue;

    const rawOccasion = String(fund.occasionLabel || fund.occasion || '').trim();
    const isExplicitWeekday = /^ng[aà]y\s*th[uư][oờ]ng$/i.test(rawOccasion);
    const occasionType = isExplicitWeekday
      ? 'weekday'
      : (rawOccasion ? String(fund.occasionType || 'holiday') : (fund.occasionType === 'holiday' ? 'holiday' : 'weekday'));
    // Never invent a holiday label when source omits occasionLabel
    const occasionLabel = rawOccasion || (occasionType === 'weekday' ? 'Ngày thường' : '');

    if (filterNorm && filterNorm !== 'ALL') {
      if (filterNorm === 'WEEKDAY' || filterNorm === 'NGAY THUONG') {
        if (occasionType !== 'weekday') continue;
      } else if (normKey(occasionLabel) !== filterNorm) {
        continue;
      }
    }

    const checkOut = /^\d{4}-\d{2}-\d{2}$/.test(String(fund.checkOut || '').slice(0, 10))
      ? String(fund.checkOut).slice(0, 10)
      : '';
    const rawNights = Array.isArray(fund.nights) ? fund.nights : [];
    const nights = [];
    for (const n of rawNights) {
      if (!n || !n.date) continue;
      const dt = String(n.date).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
      // Only stay nights: strictly exclude check-out date!
      if (checkOut && dt >= checkOut) continue;
      if (today && dt < today) continue;

      const availRaw = n.available;
      const hasAvailInt = availRaw !== null && availRaw !== undefined && availRaw !== '' && Number.isInteger(Number(availRaw)) && Number(availRaw) >= 0;
      const avail = hasAvailInt ? Number(availRaw) : null;
      const rawStatus = String(n.status || '').toUpperCase();

      let status = 'NEED_SALES_CHECK';
      let statusLabel = 'Cần Sales kiểm';
      if (rawStatus === 'NEED_SALES_CHECK' || avail === null) {
        status = 'NEED_SALES_CHECK';
        statusLabel = 'Cần Sales kiểm';
      } else if (rawStatus === 'SOLD_OUT' || avail === 0) {
        status = 'SOLD_OUT';
        statusLabel = 'Hết quỹ Times';
      } else {
        status = 'AVAILABLE';
        statusLabel = `Còn ${avail} phòng`;
      }

      const ctvPriceRaw = n.ctvPriceVnd ?? n.ctvPrice ?? n.sellPrice ?? n.price ?? null;
      const ctvPriceVnd = (ctvPriceRaw !== null && ctvPriceRaw !== undefined && ctvPriceRaw !== '' && Number.isFinite(Number(ctvPriceRaw)) && Number(ctvPriceRaw) > 0)
        ? Math.round(Number(ctvPriceRaw))
        : null;

      const baseNight = {
        date: dt,
        roomType: String(n.roomType || fund.roomType || '').trim(),
        available: status === 'NEED_SALES_CHECK' ? null : (status === 'SOLD_OUT' ? 0 : avail),
        status,
        statusLabel,
        ctvPriceVnd
      };

      if (isStaff) {
        const staffNight = { ...baseNight };
        if (n.totalQuota !== undefined) staffNight.totalQuota = Number.isFinite(Number(n.totalQuota)) ? Number(n.totalQuota) : null;
        if (n.sold !== undefined) staffNight.sold = Number.isFinite(Number(n.sold)) ? Number(n.sold) : null;
        if (n.held !== undefined) staffNight.held = Number.isFinite(Number(n.held)) ? Number(n.held) : null;
        if (n.releaseDate !== undefined) staffNight.releaseDate = n.releaseDate ? String(n.releaseDate).slice(0, 10) : null;
        if (n.netPrice !== undefined) staffNight.netPrice = Number.isFinite(Number(n.netPrice)) ? Math.round(Number(n.netPrice)) : null;
        if (n.poolCode !== undefined) staffNight.poolCode = String(n.poolCode || '');
        if (n.benefits !== undefined) staffNight.benefits = String(n.benefits || '');
        nights.push(staffNight);
      } else {
        nights.push(baseNight);
      }
    }

    nights.sort((a, b) => a.date.localeCompare(b.date) || a.roomType.localeCompare(b.roomType, 'vi'));

    const visibleNights = nights.length > 3 ? nights.slice(0, 3) : nights.slice();
    const hiddenNightsCount = nights.length > 3 ? (nights.length - 3) : 0;
    const ctvNote = String(fund.ctvNote || '').trim();

    const baseCard = {
      fundId: String(fund.fundId || `${fund.hotelId || fund.hotelCode || 'fund'}_${idx}`).trim(),
      hotelId: String(fund.hotelId || '').trim(),
      hotelName: String(fund.hotelName || fund.fundName || '').trim(),
      fundName: String(fund.fundName || fund.hotelName || '').trim(),
      roomType: String(fund.roomType || (Array.isArray(fund.roomTypes) ? fund.roomTypes[0] : '') || nights[0]?.roomType || '').trim(),
      roomTypes: Array.isArray(fund.roomTypes) && fund.roomTypes.length
        ? [...new Set(fund.roomTypes.map((r) => String(r || '').trim()).filter(Boolean))]
        : [...new Set(nights.map((n) => n.roomType).filter(Boolean))],
      occasionLabel,
      occasionType,
      checkIn: String(fund.checkIn || nights[0]?.date || '').slice(0, 10),
      checkOut,
      nights,
      visibleNights,
      hiddenNightsCount,
      hasMoreNights: hiddenNightsCount > 0,
      ctvNote,
      showCtvNote: Boolean(ctvNote),
      updatedAt: String(fund.updatedAt || '')
    };

    if (isStaff) {
      cards.push({
        ...baseCard,
        ctvVisible: fund.ctvVisible === true,
        internalNote: String(fund.internalNote || '').trim(),
        totalQuota: fund.totalQuota !== undefined && Number.isFinite(Number(fund.totalQuota)) ? Number(fund.totalQuota) : null,
        sold: fund.sold !== undefined && Number.isFinite(Number(fund.sold)) ? Number(fund.sold) : null,
        held: fund.held !== undefined && Number.isFinite(Number(fund.held)) ? Number(fund.held) : null,
        releaseDate: fund.releaseDate ? String(fund.releaseDate).slice(0, 10) : null,
        netPrice: fund.netPrice !== undefined && Number.isFinite(Number(fund.netPrice)) ? Math.round(Number(fund.netPrice)) : null
      });
    } else {
      cards.push(baseCard);
    }
  }

  return cards;
}

/**
 * The 19 (#14): Strict multi-layer CTV Allotment filter.
 * - Keeps ONLY nights with verified status === 'AVAILABLE' and integer available >= roomsNeeded (> 0).
 * - If checkIn & checkOut are supplied, keeps ONLY room categories that have >= roomsNeeded on EVERY night of the stay.
 * - Automatically hides 0-room categories, empty pools, and empty hotels on CTV view.
 * - Never modifies Sales/Admin full inventory views.
 */
export function filterCtvSellableAllotment(cards = [], { checkIn = '', checkOut = '', roomsNeeded = 1, todayIso = '' } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const needRooms = Math.max(1, Math.floor(Number(roomsNeeded) || 1));
  const stayNights = (checkIn && checkOut) ? listStayDates(checkIn, checkOut) : [];
  const hasStayRange = stayNights.length > 0;
  const staySet = hasStayRange ? new Set(stayNights) : null;
  const today = String(todayIso || '').slice(0, 10);

  const out = [];
  for (const card of list) {
    if (!card || typeof card !== 'object') continue;
    if (card.syncHealthy === false) continue;
    const rawNights = Array.isArray(card.nights) ? card.nights : [];
    const sellableNights = rawNights.filter((n) => {
      if (!n || !n.date) return false;
      const dt = String(n.date).slice(0, 10);
      if (today && dt < today) return false;
      if (staySet && !staySet.has(dt)) return false;
      const st = String(n.status || '').toUpperCase();
      const avail = Number(n.available);
      return st === 'AVAILABLE' && Number.isInteger(avail) && avail >= needRooms;
    });
    if (!sellableNights.length) continue;

    // Group by roomType to ensure multi-night range covers ALL nights per room category
    const byRoom = new Map();
    for (const n of sellableNights) {
      const rt = String(n.roomType || card.roomType || '').trim();
      if (!byRoom.has(rt)) byRoom.set(rt, []);
      byRoom.get(rt).push(n);
    }

    const keptNights = [];
    const keptRoomTypes = [];
    for (const [rt, rNights] of byRoom.entries()) {
      if (hasStayRange) {
        const coveredDates = new Set(rNights.map((x) => String(x.date).slice(0, 10)));
        const coversAll = stayNights.every((d) => coveredDates.has(d));
        if (!coversAll) continue;
      }
      keptRoomTypes.push(rt);
      keptNights.push(...rNights);
    }
    if (!keptNights.length) continue;

    keptNights.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.roomType || '').localeCompare(String(b.roomType || ''), 'vi'));
    const visibleNights = keptNights.length > 3 ? keptNights.slice(0, 3) : keptNights.slice();
    const hiddenNightsCount = keptNights.length > 3 ? (keptNights.length - 3) : 0;

    out.push({
      ...card,
      roomType: keptRoomTypes[0] || card.roomType || '',
      roomTypes: keptRoomTypes.filter(Boolean),
      nights: keptNights,
      visibleNights,
      hiddenNightsCount,
      hasMoreNights: hiddenNightsCount > 0
    });
  }
  return out;
}
