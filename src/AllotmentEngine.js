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
  const hid = String(doc?.hotelId || '').trim();
  const fid = String(doc?.fundId || doc?.hotelCode || '').trim();
  const compositeKey = String(doc?.compositeKey || buildAllotmentVisibilityDocId(hid, fid) || fid).trim();
  const occ = normalizeAllotmentOccasion(doc?.occasionLabel || doc?.occasion || '');
  return {
    compositeKey,
    fundId: fid,
    fundName: String(doc?.fundName || doc?.hotelName || ''),
    fundType: doc?.fundType === 'lock_pool' ? 'lock_pool' : 'allotment',
    hotelCode: String(doc?.hotelCode || ''),
    hotelId: hid,
    hotelName: String(doc?.hotelName || doc?.fundName || ''),
    occasionLabel: occ.occasionLabel,
    occasionType: occ.occasionType,
    ctvNote: String(doc?.ctvNote || '').trim(),
    reconciledAt: doc?.reconciledAt || null,
    updatedAt: doc?.updatedAt || new Date().toISOString(),
    roomTypes: Array.isArray(doc?.roomTypes) ? [...new Set(doc.roomTypes.map(String))] : [],
    nights: (Array.isArray(doc?.nights) ? doc.nights : []).map((n) => {
      const priceNum = n?.ctvPriceVnd !== null && n?.ctvPriceVnd !== undefined && n?.ctvPriceVnd !== '' && Number.isFinite(Number(n.ctvPriceVnd)) && Number(n.ctvPriceVnd) > 0
        ? Math.round(Number(n.ctvPriceVnd))
        : null;
      return {
        date: String(n.date || '').slice(0, 10),
        roomType: String(n.roomType || ''),
        poolKind: n.poolKind === 'lock' ? 'lock' : 'contract',
        available: Number.isInteger(n.available) ? n.available : null,
        status: ['AVAILABLE', 'SOLD_OUT', 'NEED_SALES_CHECK'].includes(n.status) ? n.status : 'NEED_SALES_CHECK',
        ctvPriceVnd: priceNum
      };
    })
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

function cleanAllotKeyPart(raw, maxLen = 80) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, maxLen);
}

function formatViDateCompact(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

/**
 * Build canonical Firestore document ID for portal_allotment_visibility: `${hotelId}__${fundId}`.
 * Falls back to `fundId` only when hotelId is absent.
 */
export function buildAllotmentVisibilityDocId(hotelId, fundId) {
  const h = cleanAllotKeyPart(hotelId, 64);
  const f = cleanAllotKeyPart(fundId, 80);
  if (h && f) return `${h}__${f}`;
  return f || h || '';
}

/**
 * Normalize occasion label according to The 28 (#7 [7.2]):
 * - Missing / blank / 'Khác' -> { occasionLabel: 'Khác', occasionType: 'other', occasionKey: 'other' }
 * - Explicit 'Ngày thường' -> { occasionLabel: 'Ngày thường', occasionType: 'weekday', occasionKey: 'weekday' }
 * - Any other source label -> { occasionLabel: rawLabel, occasionType: 'holiday', occasionKey: normKey(rawLabel) }
 * NEVER guesses 'Ngày thường' when occasionLabel is missing!
 */
export function normalizeAllotmentOccasion(rawLabel) {
  const clean = String(rawLabel || '').trim();
  if (!clean || normKey(clean) === 'KHAC') {
    return { occasionLabel: 'Khác', occasionType: 'other', occasionKey: 'other' };
  }
  if (/^ng[aà]y\s*th[uư][oờ]ng$/i.test(clean)) {
    return { occasionLabel: 'Ngày thường', occasionType: 'weekday', occasionKey: 'weekday' };
  }
  return { occasionLabel: clean, occasionType: 'holiday', occasionKey: normKey(clean) };
}

/**
 * Dual-Read Fail-Closed resolver for portal_allotment_visibility (The 28 #7 [7.1]):
 * 1. Prefer exact composite key `${hotelId}__${fundId}`.
 * 2. Fallback to legacy key `fundId` ONLY when:
 *    - legacy doc has hotelId matching fund.hotelId, OR
 *    - legacy doc lacks hotelId AND matches fund hotelName/fundName, OR
 *    - legacy doc has neither hotelId nor hotelName/fundName AND no other hotel shares this fundId.
 * 3. NEVER falls back to `rawFund.ctvVisible === true`: new/unmatched funds default to `ctvVisible: false`.
 */
export function resolveAllotmentVisibilityEntry(fund = {}, visByKey = null, allFunds = []) {
  const fundId = String(fund?.fundId || '').trim();
  const hotelId = String(fund?.hotelId || '').trim();
  const compositeKey = buildAllotmentVisibilityDocId(hotelId, fundId);
  const cleanFid = cleanAllotKeyPart(fundId, 80);
  const fallbackEmpty = {
    found: false,
    matchedBy: 'none',
    docId: compositeKey || cleanFid || fundId,
    compositeKey,
    hotelId,
    fundId,
    ctvVisible: false,
    occasionLabel: '',
    ctvNote: '',
    internalNote: '',
    updatedBy: '',
    updatedAt: ''
  };

  if (!visByKey || (!compositeKey && !fundId)) return fallbackEmpty;
  const getEntry = (k) => {
    if (!k) return null;
    if (visByKey instanceof Map) return visByKey.get(k) || null;
    return Object.prototype.hasOwnProperty.call(visByKey, k) ? visByKey[k] : null;
  };

  const toResolved = (entry, matchedBy) => ({
    found: true,
    matchedBy,
    docId: String(entry.docId || compositeKey || fundId),
    compositeKey: compositeKey || String(entry.compositeKey || ''),
    hotelId: hotelId || String(entry.hotelId || '').trim(),
    fundId: fundId || String(entry.fundId || '').trim(),
    ctvVisible: entry.ctvVisible === true,
    occasionLabel: String(entry.occasionLabel || '').trim(),
    ctvNote: String(entry.ctvNote || '').trim(),
    internalNote: String(entry.internalNote || '').trim(),
    updatedBy: String(entry.updatedBy || ''),
    updatedAt: String(entry.updatedAt || '')
  });

  if (hotelId && compositeKey) {
    const exact = getEntry(compositeKey);
    if (exact && typeof exact === 'object') {
      return toResolved(exact, 'composite');
    }
  }

  const legacy = getEntry(fundId) || (cleanFid && cleanFid !== fundId ? getEntry(cleanFid) : null);
  if (!legacy || typeof legacy !== 'object') return fallbackEmpty;

  const legacyHotelId = String(legacy.hotelId || '').trim();
  if (legacyHotelId) {
    if (hotelId && normKey(legacyHotelId) !== normKey(hotelId)) {
      return fallbackEmpty;
    }
    if (!hotelId || normKey(legacyHotelId) === normKey(hotelId)) {
      return toResolved(legacy, 'legacy_hotelId');
    }
  }

  const fundNameNorm = normKey(fund?.hotelName || fund?.fundName || '');
  const legacyNameNorm = normKey(legacy.hotelName || legacy.fundName || '');
  if (legacyNameNorm) {
    if (fundNameNorm && (legacyNameNorm === fundNameNorm || legacyNameNorm.includes(fundNameNorm) || fundNameNorm.includes(legacyNameNorm))) {
      return toResolved(legacy, 'legacy_name');
    }
    return fallbackEmpty;
  }

  const peers = (Array.isArray(allFunds) ? allFunds : []).filter((f) => String(f?.fundId || '').trim() === fundId);
  const distinctHotels = new Set(
    peers.map((f) => normKey(f?.hotelId || f?.hotelName || f?.fundName || '')).filter(Boolean)
  );
  if (distinctHotels.size > 1) {
    return fallbackEmpty;
  }
  return toResolved(legacy, 'legacy_unique');
}

/**
 * Extract unique occasion filter options directly from source funds without fabricating labels.
 * Missing occasion labels map to 'Khác' (NEVER forced to 'Ngày thường').
 */
export function extractAllotmentOccasions(funds = [], { isStaff = false } = {}) {
  const seen = new Map();
  let hasWeekday = false;
  let hasOther = false;
  for (const f of (Array.isArray(funds) ? funds : [])) {
    if (!f || typeof f !== 'object') continue;
    if (!isStaff && f.ctvVisible === false) continue;
    const norm = normalizeAllotmentOccasion(f.occasionLabel || f.occasion || '');
    if (norm.occasionType === 'weekday') {
      hasWeekday = true;
    } else if (norm.occasionType === 'other') {
      hasOther = true;
    } else {
      if (!seen.has(norm.occasionKey)) seen.set(norm.occasionKey, norm.occasionLabel);
    }
  }
  const options = [{ key: 'all', label: 'Tất cả' }];
  if (hasWeekday) options.push({ key: 'weekday', label: 'Ngày thường' });
  for (const [k, label] of seen.entries()) {
    options.push({ key: k, label });
  }
  if (hasOther) options.push({ key: 'other', label: 'Khác' });
  return options;
}

/**
 * Allotment V2 Card Normalizer (The 28 #7):
 * - Groups strictly by (hotelId + fundId) into 1 card with vertical `roomGroups[]`
 *   while preserving all legacy top-level flat fields for backward compatibility
 * - Same hotel with different fundId/occasion stays as SEPARATE cards (NEVER cross-summed)
 * - Missing occasion label -> 'Khác' (occasionType: 'other'); NEVER defaults to 'Ngày thường'
 * - Only counts stay nights (excludes checkOut date when provided); >3 nights shows 3 first + hiddenNightsCount
 * - Independent per-roomGroup evaluation (`directSellable` vs `inquiryOnly`):
 *   - Multi-night checkIn..checkOut requires roomsNeeded on EVERY night within THAT exact (hotelId, fundId, roomType)
 *   - Unverified room/nights stay marked `inquiryOnly: true` without hiding verified roomGroups in the same card
 * - Strict RBAC:
 *   - CTV (isStaff === false): only ctvVisible !== false; ZERO leak of totalQuota/sold/held/releaseDate/internalNote/netPrice;
 *     blank ctvNote -> showCtvNote: false (hidden)
 *   - Staff (isStaff === true): full operational stats + unpublished funds + internalNote & ctvNote
 */
export function buildAllotmentCardsV2(funds = [], {
  isStaff = false,
  filterOccasion = 'all',
  todayIso = '',
  checkIn = '',
  checkOut = '',
  roomsNeeded = 1
} = {}) {
  const list = Array.isArray(funds) ? funds : [];
  const filterNorm = normKey(filterOccasion || 'all');
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? String(todayIso) : '';
  const needRooms = Math.max(1, Math.floor(Number(roomsNeeded) || 1));
  const stayNights = (checkIn && checkOut) ? listStayDates(checkIn, checkOut) : [];
  const hasStayRange = stayNights.length > 0;
  const staySet = hasStayRange ? new Set(stayNights) : null;

  const grouped = new Map();
  for (let idx = 0; idx < list.length; idx++) {
    const fund = list[idx];
    if (!fund || typeof fund !== 'object') continue;
    if (!isStaff && fund.ctvVisible === false) continue;

    const fundId = String(fund.fundId || `${fund.hotelId || fund.hotelCode || 'fund'}_${idx}`).trim();
    const hotelId = String(fund.hotelId || '').trim();
    const compositeKey = String(fund.compositeKey || buildAllotmentVisibilityDocId(hotelId, fundId) || fundId).trim();

    if (!grouped.has(compositeKey)) {
      grouped.set(compositeKey, {
        compositeKey,
        fundId,
        hotelId,
        hotelName: String(fund.hotelName || fund.fundName || '').trim(),
        fundName: String(fund.fundName || fund.hotelName || '').trim(),
        rawOccasion: String(fund.occasionLabel || fund.occasion || '').trim(),
        checkIn: String(fund.checkIn || '').slice(0, 10),
        checkOut: /^\d{4}-\d{2}-\d{2}$/.test(String(fund.checkOut || '').slice(0, 10)) ? String(fund.checkOut).slice(0, 10) : '',
        ctvVisible: fund.ctvVisible === true,
        ctvNote: String(fund.ctvNote || '').trim(),
        internalNote: String(fund.internalNote || '').trim(),
        totalQuota: fund.totalQuota !== undefined && fund.totalQuota !== null && Number.isFinite(Number(fund.totalQuota)) ? Number(fund.totalQuota) : null,
        sold: fund.sold !== undefined && fund.sold !== null && Number.isFinite(Number(fund.sold)) ? Number(fund.sold) : null,
        held: fund.held !== undefined && fund.held !== null && Number.isFinite(Number(fund.held)) ? Number(fund.held) : null,
        releaseDate: fund.releaseDate ? String(fund.releaseDate).slice(0, 10) : null,
        netPrice: fund.netPrice !== undefined && fund.netPrice !== null && Number.isFinite(Number(fund.netPrice)) ? Math.round(Number(fund.netPrice)) : null,
        updatedAt: String(fund.updatedAt || ''),
        syncHealthy: fund.syncHealthy !== false,
        roomTypeOrder: [],
        rawNightPairs: []
      });
    }

    const bucket = grouped.get(compositeKey);
    if (!bucket.hotelName && fund.hotelName) bucket.hotelName = String(fund.hotelName).trim();
    if (!bucket.fundName && fund.fundName) bucket.fundName = String(fund.fundName).trim();
    if (!bucket.rawOccasion && (fund.occasionLabel || fund.occasion)) {
      bucket.rawOccasion = String(fund.occasionLabel || fund.occasion || '').trim();
    }
    if (!bucket.ctvNote && fund.ctvNote) bucket.ctvNote = String(fund.ctvNote).trim();
    if (!bucket.internalNote && fund.internalNote) bucket.internalNote = String(fund.internalNote).trim();
    if (fund.ctvVisible === true) bucket.ctvVisible = true;
    if (fund.syncHealthy === false) bucket.syncHealthy = false;
    if (fund.updatedAt && String(fund.updatedAt) > bucket.updatedAt) bucket.updatedAt = String(fund.updatedAt);

    const fundCheckOut = /^\d{4}-\d{2}-\d{2}$/.test(String(fund.checkOut || '').slice(0, 10))
      ? String(fund.checkOut).slice(0, 10)
      : '';
    const defaultRt = String(fund.roomType || (Array.isArray(fund.roomTypes) ? fund.roomTypes[0] : '') || '').trim();
    if (Array.isArray(fund.roomTypes)) {
      for (const r of fund.roomTypes) {
        const cleanR = String(r || '').trim();
        if (cleanR && !bucket.roomTypeOrder.includes(cleanR)) bucket.roomTypeOrder.push(cleanR);
      }
    }
    if (defaultRt && !bucket.roomTypeOrder.includes(defaultRt)) bucket.roomTypeOrder.push(defaultRt);

    const rawNights = Array.isArray(fund.nights) ? fund.nights : [];
    for (const n of rawNights) {
      if (!n || !n.date) continue;
      const dt = String(n.date).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
      if (fundCheckOut && dt >= fundCheckOut) continue;
      if (today && dt < today) continue;
      const rtKey = normKey(n.roomType || defaultRt || 'Hạng phòng tiêu chuẩn');
      const dedupKey = `${dt}|${rtKey}`;
      const existingIdx = bucket.rawNightPairs.findIndex((p) => p._dedupKey === dedupKey);
      if (existingIdx >= 0) {
        const prev = bucket.rawNightPairs[existingIdx].n;
        const prevHasPrice = prev?.ctvPriceVnd !== null && prev?.ctvPriceVnd !== undefined && Number(prev.ctvPriceVnd) > 0;
        const nextHasPrice = n?.ctvPriceVnd !== null && n?.ctvPriceVnd !== undefined && Number(n.ctvPriceVnd) > 0;
        const mergedNight = {
          ...prev,
          ...n,
          ctvPriceVnd: nextHasPrice ? n.ctvPriceVnd : (prevHasPrice ? prev.ctvPriceVnd : (n.ctvPriceVnd ?? prev.ctvPriceVnd ?? null)),
          available: Number.isInteger(Number(n.available)) ? n.available : prev.available
        };
        bucket.rawNightPairs[existingIdx] = { n: mergedNight, fallbackRoomType: defaultRt, _dedupKey: dedupKey };
      } else {
        bucket.rawNightPairs.push({ n, fallbackRoomType: defaultRt, _dedupKey: dedupKey });
      }
    }
  }

  const cards = [];

  for (const bucket of grouped.values()) {
    const occ = normalizeAllotmentOccasion(bucket.rawOccasion);
    if (filterNorm && filterNorm !== 'ALL') {
      if (filterNorm === 'WEEKDAY' || filterNorm === 'NGAY THUONG') {
        if (occ.occasionType !== 'weekday') continue;
      } else if (filterNorm === 'OTHER' || filterNorm === 'KHAC') {
        if (occ.occasionType !== 'other') continue;
      } else if (normKey(occ.occasionLabel) !== filterNorm) {
        continue;
      }
    }

    const nights = [];
    for (const { n, fallbackRoomType } of bucket.rawNightPairs) {
      const dt = String(n.date).slice(0, 10);
      const availRaw = n.available;
      const hasAvailInt = availRaw !== null && availRaw !== undefined && availRaw !== '' && Number.isInteger(Number(availRaw)) && Number(availRaw) >= 0;
      const avail = hasAvailInt ? Number(availRaw) : null;
      const rawStatus = String(n.status || '').toUpperCase();

      let status = 'NEED_SALES_CHECK';
      let statusLabel = 'Cần Sales kiểm';
      if (rawStatus === 'NEED_SALES_CHECK' || avail === null || n.inquiryOnly === true) {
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

      const roomType = String(n.roomType || fallbackRoomType || '').trim();
      const isNightDirectSellable = status === 'AVAILABLE' && avail >= needRooms && ctvPriceVnd !== null;
      const isNightInquiryOnly = status === 'NEED_SALES_CHECK' || (status === 'AVAILABLE' && ctvPriceVnd === null);

      const baseNight = {
        date: dt,
        roomType,
        available: status === 'NEED_SALES_CHECK' ? null : (status === 'SOLD_OUT' ? 0 : avail),
        status,
        statusLabel,
        ctvPriceVnd,
        directSellable: isNightDirectSellable,
        inquiryOnly: isNightInquiryOnly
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

    const byRoomMap = new Map();
    for (const n of nights) {
      const rt = n.roomType || bucket.roomTypeOrder[0] || 'Hạng phòng tiêu chuẩn';
      if (!byRoomMap.has(rt)) byRoomMap.set(rt, []);
      byRoomMap.get(rt).push(n);
    }

    const orderedRoomNames = [];
    for (const rt of bucket.roomTypeOrder) {
      if (byRoomMap.has(rt) && !orderedRoomNames.includes(rt)) orderedRoomNames.push(rt);
    }
    for (const rt of byRoomMap.keys()) {
      if (!orderedRoomNames.includes(rt)) orderedRoomNames.push(rt);
    }

    const roomGroups = orderedRoomNames.map((rt) => {
      const rNights = (byRoomMap.get(rt) || []).slice().sort((a, b) => a.date.localeCompare(b.date));
      const rVisible = rNights.length > 3 ? rNights.slice(0, 3) : rNights.slice();
      const rHidden = rNights.length > 3 ? (rNights.length - 3) : 0;
      const dateRangeText = rNights.length > 1
        ? `${formatViDateCompact(rNights[0].date)} – ${formatViDateCompact(rNights[rNights.length - 1].date)}`
        : (rNights.length === 1 ? formatViDateCompact(rNights[0].date) : '');

      const verifiedAvail = rNights.filter((x) => x.status === 'AVAILABLE' && Number.isInteger(x.available) && x.available >= needRooms);
      const pricedAvail = verifiedAvail.filter((x) => Number.isFinite(x.ctvPriceVnd) && x.ctvPriceVnd > 0);
      const hasUnverifiedNight = rNights.some((x) => x.status === 'NEED_SALES_CHECK');

      let directSellable = false;
      let inquiryOnly = false;
      let inquiryReason = '';

      if (hasStayRange) {
        const byDate = new Map();
        for (const x of rNights) {
          if (staySet.has(x.date) && !byDate.has(x.date)) byDate.set(x.date, x);
        }
        let allVerifiedEnough = true;
        let allPriced = true;
        let anyUnverified = false;
        let anyInsufficientOrSoldOut = false;

        for (const d of stayNights) {
          const row = byDate.get(d);
          if (!row) {
            allVerifiedEnough = false;
            anyInsufficientOrSoldOut = true;
            continue;
          }
          if (row.status === 'NEED_SALES_CHECK' || row.available === null) {
            allVerifiedEnough = false;
            anyUnverified = true;
            continue;
          }
          if (row.status !== 'AVAILABLE' || row.available < needRooms) {
            allVerifiedEnough = false;
            anyInsufficientOrSoldOut = true;
            continue;
          }
          if (!Number.isFinite(row.ctvPriceVnd) || row.ctvPriceVnd <= 0) {
            allPriced = false;
          }
        }

        if (allVerifiedEnough && allPriced) {
          directSellable = true;
          inquiryOnly = false;
        } else if (anyUnverified || (allVerifiedEnough && !allPriced)) {
          directSellable = false;
          inquiryOnly = true;
          inquiryReason = anyUnverified ? 'UNVERIFIED_NIGHTS' : 'MISSING_PRICE';
        } else {
          directSellable = false;
          inquiryOnly = anyInsufficientOrSoldOut ? false : true;
          inquiryReason = 'INSUFFICIENT_ALL_NIGHTS';
        }
      } else {
        if (pricedAvail.length > 0) {
          directSellable = true;
          inquiryOnly = false;
        } else if (hasUnverifiedNight) {
          directSellable = false;
          inquiryOnly = true;
          inquiryReason = 'UNVERIFIED_NIGHTS';
        } else if (verifiedAvail.length > 0) {
          directSellable = false;
          inquiryOnly = true;
          inquiryReason = 'MISSING_PRICE';
        } else {
          directSellable = false;
          inquiryOnly = false;
          inquiryReason = 'SOLD_OUT';
        }
      }

      const minCtvPriceVnd = pricedAvail.length
        ? Math.min(...pricedAvail.map((x) => x.ctvPriceVnd))
        : null;

      return {
        roomType: rt,
        dateRangeText,
        nights: rNights,
        visibleNights: rVisible,
        hiddenNightsCount: rHidden,
        hasMoreNights: rHidden > 0,
        directSellable,
        inquiryOnly,
        hasUnverifiedNight,
        inquiryReason,
        minCtvPriceVnd
      };
    });

    const visibleNights = nights.length > 3 ? nights.slice(0, 3) : nights.slice();
    const hiddenNightsCount = nights.length > 3 ? (nights.length - 3) : 0;
    const ctvNote = bucket.ctvNote;
    const cardDirectSellable = roomGroups.some((rg) => rg.directSellable);
    const hasUnverifiedRoomGroup = roomGroups.some((rg) => rg.inquiryOnly || rg.hasUnverifiedNight);

    const baseCard = {
      compositeKey: bucket.compositeKey,
      fundId: bucket.fundId,
      hotelId: bucket.hotelId,
      hotelName: bucket.hotelName,
      fundName: bucket.fundName,
      roomType: orderedRoomNames[0] || bucket.roomTypeOrder[0] || '',
      roomTypes: orderedRoomNames.length ? orderedRoomNames : bucket.roomTypeOrder.slice(),
      roomGroups,
      occasionLabel: occ.occasionLabel,
      occasionType: occ.occasionType,
      checkIn: bucket.checkIn || nights[0]?.date || '',
      checkOut: bucket.checkOut,
      nights,
      visibleNights,
      hiddenNightsCount,
      hasMoreNights: hiddenNightsCount > 0,
      directSellable: cardDirectSellable,
      inquiryOnly: !cardDirectSellable && hasUnverifiedRoomGroup,
      hasUnverifiedRoomGroup,
      ctvNote,
      showCtvNote: Boolean(ctvNote),
      syncHealthy: bucket.syncHealthy,
      updatedAt: bucket.updatedAt
    };

    if (isStaff) {
      cards.push({
        ...baseCard,
        ctvVisible: bucket.ctvVisible === true,
        internalNote: bucket.internalNote,
        totalQuota: bucket.totalQuota,
        sold: bucket.sold,
        held: bucket.held,
        releaseDate: bucket.releaseDate,
        netPrice: bucket.netPrice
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
export function filterCtvSellableAllotment(cards = [], {
  checkIn = '',
  checkOut = '',
  roomsNeeded = 1,
  todayIso = '',
  keepInquiryOnly = false
} = {}) {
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
    const candidateNights = [];
    for (const n of rawNights) {
      if (!n || !n.date) continue;
      const dt = String(n.date).slice(0, 10);
      if (today && dt < today) continue;
      if (staySet && !staySet.has(dt)) continue;
      const st = String(n.status || '').toUpperCase();
      const avail = n.available !== null && n.available !== undefined && n.available !== '' ? Number(n.available) : null;
      const isAvailOk = st === 'AVAILABLE' && Number.isInteger(avail) && avail >= needRooms;
      const isInquiry = keepInquiryOnly && !hasStayRange && (st === 'NEED_SALES_CHECK' || avail === null || n.inquiryOnly === true);
      if (isAvailOk) {
        const priceOk = Number.isFinite(Number(n.ctvPriceVnd)) && Number(n.ctvPriceVnd) > 0;
        candidateNights.push({
          ...n,
          date: dt,
          available: avail,
          status: 'AVAILABLE',
          directSellable: priceOk,
          inquiryOnly: !priceOk
        });
      } else if (isInquiry) {
        candidateNights.push({
          ...n,
          date: dt,
          available: null,
          status: 'NEED_SALES_CHECK',
          statusLabel: n.statusLabel || 'Cần Sales kiểm',
          directSellable: false,
          inquiryOnly: true
        });
      }
    }
    if (!candidateNights.length) continue;

    const byRoom = new Map();
    for (const n of candidateNights) {
      const rt = String(n.roomType || card.roomType || '').trim();
      if (!byRoom.has(rt)) byRoom.set(rt, []);
      byRoom.get(rt).push(n);
    }

    const keptNights = [];
    const keptRoomTypes = [];
    const keptRoomGroups = [];
    for (const [rt, rNights] of byRoom.entries()) {
      rNights.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (hasStayRange) {
        const verifiedDates = new Set(
          rNights
            .filter((x) => x.status === 'AVAILABLE' && Number.isInteger(x.available) && x.available >= needRooms)
            .map((x) => String(x.date).slice(0, 10))
        );
        const coversAll = stayNights.every((d) => verifiedDates.has(d));
        if (!coversAll) continue;
      }
      const pricedAvail = rNights.filter((x) => x.status === 'AVAILABLE' && Number.isFinite(Number(x.ctvPriceVnd)) && Number(x.ctvPriceVnd) > 0);
      const hasUnverifiedNight = rNights.some((x) => x.status === 'NEED_SALES_CHECK' || x.inquiryOnly === true);
      const rgDirectSellable = pricedAvail.length > 0 && (!hasStayRange || stayNights.every((d) => pricedAvail.some((x) => x.date === d)));
      const rgInquiryOnly = !rgDirectSellable && (hasUnverifiedNight || rNights.some((x) => x.status === 'AVAILABLE'));
      const rgVisible = rNights.length > 3 ? rNights.slice(0, 3) : rNights.slice();
      const rgHidden = rNights.length > 3 ? (rNights.length - 3) : 0;
      const dateRangeText = rNights.length > 1
        ? `${formatViDateCompact(rNights[0].date)} – ${formatViDateCompact(rNights[rNights.length - 1].date)}`
        : (rNights.length === 1 ? formatViDateCompact(rNights[0].date) : '');

      keptRoomTypes.push(rt);
      keptNights.push(...rNights);
      keptRoomGroups.push({
        roomType: rt || 'Hạng phòng tiêu chuẩn',
        dateRangeText,
        nights: rNights,
        visibleNights: rgVisible,
        hiddenNightsCount: rgHidden,
        hasMoreNights: rgHidden > 0,
        directSellable: rgDirectSellable,
        inquiryOnly: rgInquiryOnly,
        hasUnverifiedNight,
        inquiryReason: rgInquiryOnly ? (hasUnverifiedNight ? 'UNVERIFIED_NIGHTS' : 'MISSING_PRICE') : '',
        minCtvPriceVnd: pricedAvail.length ? Math.min(...pricedAvail.map((x) => Number(x.ctvPriceVnd))) : null
      });
    }
    if (!keptNights.length) continue;

    keptNights.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.roomType || '').localeCompare(String(b.roomType || ''), 'vi'));
    const visibleNights = keptNights.length > 3 ? keptNights.slice(0, 3) : keptNights.slice();
    const hiddenNightsCount = keptNights.length > 3 ? (keptNights.length - 3) : 0;
    const cardDirectSellable = keptRoomGroups.some((rg) => rg.directSellable);
    const hasUnverifiedRoomGroup = keptRoomGroups.some((rg) => rg.inquiryOnly || rg.hasUnverifiedNight);

    out.push({
      ...card,
      roomType: keptRoomTypes[0] || card.roomType || '',
      roomTypes: keptRoomTypes.filter(Boolean),
      roomGroups: keptRoomGroups,
      nights: keptNights,
      visibleNights,
      hiddenNightsCount,
      hasMoreNights: hiddenNightsCount > 0,
      directSellable: cardDirectSellable,
      inquiryOnly: !cardDirectSellable && hasUnverifiedRoomGroup,
      hasUnverifiedRoomGroup
    });
  }
  return out;
}

/* ============================================================================
 * Batch 4 (v6.8.31 — The 19 #5) Quy Om Parent-Child Nightly Atomic Ledger,
 * Connecting Layout, Per-NCC Policy & Clean Rooming List Engine
 * - Pure zero-dependency ES module (safe for Browser, Edge Functions & Node)
 * - Strictly isolated to Quy Om (NEVER touches Commit / Voucher / Top Account)
 * - Missing fields ALWAYS stay null / 'CHỜ' (NEVER coerced to 0)
 * - Zero Unicode Emoji
 * ============================================================================ */

export const QUY_OM_DISPLAY_MISSING = 'CHỜ';

export const QUY_OM_TRIGGER_KEYWORDS_ENGINE = Object.freeze([
  'QUỸ ÔM',
  'QUỸ LOCK',
  'LOCK QUỸ',
  'ÔM QUỸ'
]);

export const QUY_OM_SPLIT_STATUSES = Object.freeze({
  PROPOSED: 'PROPOSED',
  PENDING_INCOMPLETE: 'PENDING_INCOMPLETE',
  CONFIRMED: 'CONFIRMED',
  PENDING_CANCEL_CONFIRMATION: 'PENDING_CANCEL_CONFIRMATION',
  CONFIRMED_CANCELLED: 'CONFIRMED_CANCELLED',
  REJECTED_OVERSELL: 'REJECTED_OVERSELL'
});

export const QUY_OM_MILESTONES = Object.freeze([
  'LIST_SENT',
  'LIST_RECEIVED',
  'ROOM_CONFIRMED',
  'PAYMENT_CONFIRMED'
]);

export const QUY_OM_EVENT_TYPES = Object.freeze({
  PARENT_FUND_INIT: 'PARENT_FUND_INIT',
  PARENT_FUND_MANUAL: 'PARENT_FUND_MANUAL',
  FUND_HOLD_CONFIRMED: 'FUND_HOLD_CONFIRMED',
  SPLIT_PROPOSED: 'SPLIT_PROPOSED',
  SPLIT_CONFIRMED: 'SPLIT_CONFIRMED',
  GUEST_LIST_SENT: 'GUEST_LIST_SENT',
  GUEST_LIST_RECEIVED: 'GUEST_LIST_RECEIVED',
  GUEST_NAMES_UPDATED: 'GUEST_NAMES_UPDATED',
  GUEST_TRANSFERRED: 'GUEST_TRANSFERRED',
  INTERNAL_CODE_LINKED: 'INTERNAL_CODE_LINKED',
  UNC_PAYMENT_SENT: 'UNC_PAYMENT_SENT',
  PAYMENT_NOT_RECEIVED: 'PAYMENT_NOT_RECEIVED',
  PAYMENT_CONFIRMED: 'PAYMENT_CONFIRMED',
  VAT_NOTE_FORWARD: 'VAT_NOTE_FORWARD',
  CANCEL_REQUESTED: 'CANCEL_REQUESTED',
  CANCEL_CONFIRMED: 'CANCEL_CONFIRMED',
  PARENT_NIGHT_CANCEL_REQUESTED: 'PARENT_NIGHT_CANCEL_REQUESTED',
  PARENT_NIGHT_CANCEL_CONFIRMED: 'PARENT_NIGHT_CANCEL_CONFIRMED',
  ROOMING_COPIED: 'ROOMING_COPIED'
});

export const QUY_OM_COPY_STATUSES = Object.freeze({
  NOT_COPIED: 'NOT_COPIED',
  COPIED_NO_EMAIL_PROOF: 'COPIED_NO_EMAIL_PROOF',
  STALE_VERSION_BLOCKED: 'STALE_VERSION_BLOCKED',
  EMAIL_SENT_WITH_PROOF: 'EMAIL_SENT_WITH_PROOF'
});

export const ROOMING_LIST_SUPPLIER_COLUMNS = Object.freeze([
  'STT',
  'CODE con/cha',
  'Tên khách / TBA',
  'Hạng phòng & Connecting',
  'Check-in/out & số đêm',
  'Số phòng, NL/TE',
  'Ghi chú'
]);

const FORBIDDEN_NON_QUY_OM_FUNDS = new Set(['commit', 'voucher', 'top_account', 'top_acc', 'commit_voucher']);

function cleanQuyOmDocId(raw, maxLen = 128) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, maxLen);
}

function foldQuyOmEngine(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function fnv1aHex(input) {
  const s = String(input || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function isNonQuyOmFundType(fundType) {
  const f = foldQuyOmEngine(fundType).replace(/[\s/-]+/g, '_').trim();
  return Boolean(f && FORBIDDEN_NON_QUY_OM_FUNDS.has(f));
}

export function normalizeNullableInt(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0) return null;
  return n;
}

export function normalizeNullableAmountVnd(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

export function normalizeNullableText(val, maxLen = 200) {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim();
  if (!s || s === '-' || s === '—') return null;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function displayQuyOmValue(val) {
  if (val === null || val === undefined || val === '') return QUY_OM_DISPLAY_MISSING;
  return String(val);
}

/**
 * Exact byte-for-byte parity with opsSchema.buildAllotmentNightKey:
 * supplierCode__batchId__parentCode__roomKey__isoDate
 */
export function buildQuyOmNightKey({ supplierCode = '', batchId = '', parentCode = '', roomKey = '', isoDate = '' } = {}) {
  const sup = cleanQuyOmDocId(String(supplierCode || '').trim().toUpperCase(), 32);
  const batch = cleanQuyOmDocId(String(batchId || '').trim().toUpperCase(), 32);
  const parent = cleanQuyOmDocId(String(parentCode || '').trim().toUpperCase(), 32);
  const room = cleanQuyOmDocId(foldQuyOmEngine(roomKey).replace(/[^a-z0-9]+/g, '_'), 40);
  const dt = String(isoDate || '').trim().slice(0, 10);
  if (!sup || !batch || !parent || !room || !/^\d{4}-\d{2}-\d{2}$/.test(dt)) return '';
  return cleanQuyOmDocId(`${sup}__${batch}__${parent}__${room}__${dt}`, 160);
}

/**
 * Exact byte-for-byte parity with opsSchema.buildAllotmentEventDedupKey:
 * qoe_<SUP>_<EVT>_<CODE>_<DATE>_<FP>
 */
export function buildQuyOmEventDedupKey({ supplierCode = '', eventType = '', code = '', isoDate = '', fingerprint = '' } = {}) {
  const sup = cleanQuyOmDocId(String(supplierCode || 'SUP').trim().toUpperCase(), 24);
  const evt = cleanQuyOmDocId(String(eventType || 'EVT').trim().toUpperCase(), 32);
  const cd = cleanQuyOmDocId(String(code || 'NOCODE').trim().toUpperCase(), 32);
  const dt = cleanQuyOmDocId(String(isoDate || 'NODATE').trim().slice(0, 10), 16);
  const fp = cleanQuyOmDocId(String(fingerprint || '').trim(), 40);
  return cleanQuyOmDocId(`qoe_${sup}_${evt}_${cd}_${dt}_${fp}`, 140);
}

export function detectQuyOmEmailTrigger(text = '') {
  const raw = String(text || '');
  const folded = foldQuyOmEngine(raw);
  const patterns = [
    { keyword: 'QUỸ ÔM', needle: 'quy om' },
    { keyword: 'QUỸ LOCK', needle: 'quy lock' },
    { keyword: 'LOCK QUỸ', needle: 'lock quy' },
    { keyword: 'ÔM QUỸ', needle: 'om quy' }
  ];
  const matchedKeywords = patterns.filter((p) => folded.includes(p.needle)).map((p) => p.keyword);
  const hasTachCodePhrase = /t[aáàảãạăắằẳẵặâấầẩẫậ]ch\s*code/i.test(raw) || /tach\s*code/i.test(folded);
  const parentMatch = /t[aáàảãạăắằẳẵặâấầẩẫậ]ch\s*t[uúùủũụưứừửữự]\s*code\s*[:：\-]?\s*\[?([A-Za-z0-9._/-]{2,40})\]?/i.exec(raw);
  const parentCode = parentMatch ? String(parentMatch[1]).trim().toUpperCase() : '';
  return {
    matched: matchedKeywords.length > 0 || Boolean(parentCode) || hasTachCodePhrase,
    hasTriggerKeyword: matchedKeywords.length > 0,
    matchedKeywords,
    hasTachCodePhrase,
    parentCode
  };
}

export function stripQuotedEmailBody(rawText = '') {
  const lines = String(rawText || '').split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^-{2,}\s*(?:Original Message|Forwarded message|Thư gốc|Chuyển tiếp)/i.test(t)) break;
    if (/^On\s+.+wrote:\s*$/i.test(t) || /^Vào\s+.+đã viết:\s*$/i.test(t)) break;
    if (/^From:\s+/i.test(t) && kept.length > 0) break;
    if (t.startsWith('>')) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

export function isGuestNameTba(guest) {
  if (!guest) return true;
  const name = typeof guest === 'string' ? guest : (guest.fullName ?? guest.name ?? '');
  const clean = String(name || '').trim();
  if (!clean) return true;
  const upper = clean.toUpperCase();
  return upper === 'TBA' || upper === 'CHỜ' || upper === 'CHO' || upper === 'PENDING' || upper === 'TBD';
}

export function normalizeGuestSlots(guests = [], expectedMinSlots = 0) {
  const list = Array.isArray(guests) ? guests : [];
  const out = list.map((g, idx) => {
    if (typeof g === 'string') {
      const name = normalizeNullableText(g, 120);
      return {
        guestSlotId: `G${idx + 1}`,
        fullName: name || 'TBA',
        dob: null,
        isChild: false,
        age: null,
        physicalRoomId: null,
        isTba: isGuestNameTba(name)
      };
    }
    const name = normalizeNullableText(g?.fullName ?? g?.name, 120);
    const fullName = name || 'TBA';
    return {
      guestSlotId: String(g?.guestSlotId || `G${idx + 1}`).trim(),
      fullName,
      dob: normalizeNullableText(g?.dob, 20),
      isChild: g?.isChild === true,
      age: normalizeNullableInt(g?.age),
      physicalRoomId: normalizeNullableText(g?.physicalRoomId, 40),
      isTba: isGuestNameTba(fullName)
    };
  });
  const minCount = Math.max(0, Math.floor(Number(expectedMinSlots) || 0));
  while (out.length < minCount) {
    const idx = out.length + 1;
    out.push({
      guestSlotId: `G${idx}`,
      fullName: 'TBA',
      dob: null,
      isChild: false,
      age: null,
      physicalRoomId: null,
      isTba: true
    });
  }
  return out;
}

/**
 * Validate per-NCC guest-name policy before confirmation (Case 6 & Case 16).
 * Never assumes all hotels share the same policy!
 */
export function validateQuyOmGuestPolicy(split = {}, supplierPolicy = {}) {
  const requireFull = supplierPolicy?.requireFullGuestNamesBeforeConfirm === true;
  const guests = normalizeGuestSlots(split.guests, Number(split.adults || 0));
  const physicalGuests = Array.isArray(split.physicalRooms)
    ? split.physicalRooms.flatMap((pr) => normalizeGuestSlots(pr?.guests || []))
    : [];
  const allGuests = physicalGuests.length > 0 ? physicalGuests : guests;
  const tbaCount = allGuests.filter((g) => g.isTba).length;
  const adults = normalizeNullableInt(split.adults);
  const missingNamedSlots = adults !== null && allGuests.filter((g) => !g.isTba).length < adults
    ? (adults - allGuests.filter((g) => !g.isTba).length)
    : 0;
  const hasTbaOrIncomplete = tbaCount > 0 || missingNamedSlots > 0 || allGuests.length === 0;

  if (requireFull && hasTbaOrIncomplete) {
    return {
      allowed: false,
      requireFullGuestNamesBeforeConfirm: true,
      hasTba: true,
      tbaCount: Math.max(tbaCount, missingNamedSlots),
      code: 'CONFIRM_BLOCKED_TBA_PRESENT',
      statusLabel: 'CHỜ ĐỦ TÊN KHÁCH (NCC yêu cầu đủ tên trước khi xác nhận)',
      message: 'NCC yêu cầu đủ họ tên toàn bộ khách (không được để TBA) trước khi xác nhận giữ phòng.'
    };
  }

  return {
    allowed: true,
    requireFullGuestNamesBeforeConfirm: requireFull,
    hasTba: hasTbaOrIncomplete,
    tbaCount: Math.max(tbaCount, missingNamedSlots),
    code: hasTbaOrIncomplete ? 'ALLOWED_WITH_TBA' : 'ALL_NAMES_COMPLETE',
    statusLabel: hasTbaOrIncomplete ? 'Đủ điều kiện (còn TBA theo chính sách NCC)' : 'Đủ tên khách',
    message: ''
  };
}

/**
 * Evaluate commercial room lines vs physical Connecting room layout (Cases 4 & 15).
 */
export function evaluateCommercialVsPhysicalRooms({
  commercialRoomLines = [],
  physicalRooms = [],
  nightsCount = 0,
  deductionBasis = null,
  hasParentFundLink = true
} = {}) {
  const nights = Math.max(0, Number(nightsCount) || 0);
  const comm = (Array.isArray(commercialRoomLines) ? commercialRoomLines : []).map((c, idx) => ({
    lineId: String(c?.lineId || `C${idx + 1}`),
    roomType: normalizeNullableText(c?.roomType, 120),
    qty: normalizeNullableInt(c?.qty)
  }));
  const phys = (Array.isArray(physicalRooms) ? physicalRooms : []).map((p, idx) => ({
    physicalRoomId: String(p?.physicalRoomId || `PR${idx + 1}`),
    roomType: normalizeNullableText(p?.roomType, 120),
    bedType: normalizeNullableText(p?.bedType, 40),
    connectingGroupId: normalizeNullableText(p?.connectingGroupId, 40),
    isConnecting: Boolean(p?.isConnecting === true || p?.connectingGroupId),
    guests: normalizeGuestSlots(p?.guests || [])
  }));

  const commercialUnits = comm.every((c) => c.qty !== null)
    ? comm.reduce((acc, c) => acc + c.qty, 0)
    : null;
  const physicalCount = phys.length > 0 ? phys.length : null;
  const commercialUnitNights = commercialUnits !== null && nights > 0 ? commercialUnits * nights : null;
  const physicalRoomNights = physicalCount !== null && nights > 0 ? physicalCount * nights : null;

  const connectingGroups = new Map();
  const separateRooms = [];
  for (const pr of phys) {
    if (pr.isConnecting && pr.connectingGroupId) {
      if (!connectingGroups.has(pr.connectingGroupId)) connectingGroups.set(pr.connectingGroupId, []);
      connectingGroups.get(pr.connectingGroupId).push(pr);
    } else {
      separateRooms.push(pr);
    }
  }

  const hasConnecting = connectingGroups.size > 0;
  const unitMismatch = commercialUnits !== null && physicalCount !== null && commercialUnits !== physicalCount;
  const requiredBeforeInventoryUpdate = [];
  if (!hasParentFundLink) {
    requiredBeforeInventoryUpdate.push('Liên kết mã CODE cha của Quỹ Ôm tương ứng');
  }
  if ((hasConnecting || unitMismatch) && !deductionBasis) {
    requiredBeforeInventoryUpdate.push('Xác nhận đơn vị trừ tồn quỹ (trừ theo hạng thương mại hay theo từng phòng vật lý)');
  }

  return {
    commercialRoomLines: comm,
    physicalRooms: phys,
    commercialUnits,
    physicalCount,
    commercialUnitNights,
    physicalRoomNights,
    hasConnecting,
    connectingGroups: Array.from(connectingGroups.entries()).map(([groupId, rooms]) => ({ groupId, rooms })),
    separateRooms,
    unitMismatch,
    deductionBasis: deductionBasis || null,
    inventoryChangeBlocked: requiredBeforeInventoryUpdate.length > 0,
    requiredBeforeInventoryUpdate
  };
}

/**
 * Parse raw email / manual evidence for Quy Om identification, missing fields & warnings
 * (Cases 1, 2, 6, 8, 9, 12).
 */
export function parseQuyOmEmailEvidence(raw = {}) {
  const subject = String(raw.subject || '').trim();
  const body = String(raw.body || raw.rawText || '').trim();
  const cleanBody = stripQuotedEmailBody(body);
  const trigger = detectQuyOmEmailTrigger(`${subject}\n${cleanBody}`);

  const supplierCode = cleanQuyOmDocId(String(raw.supplierCode || '').toUpperCase(), 32) || null;
  const batchId = cleanQuyOmDocId(String(raw.batchId || '').toUpperCase(), 32) || null;
  const parentCode = cleanQuyOmDocId(String(raw.parentCode || trigger.parentCode || '').toUpperCase(), 32) || null;
  const childCode = cleanQuyOmDocId(String(raw.childCode || raw.nccCode || '').toUpperCase(), 32) || null;
  const roomType = normalizeNullableText(raw.roomType, 120);
  const roomsCount = normalizeNullableInt(raw.roomsCount);
  const checkIn = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.checkIn || '').slice(0, 10))
    ? String(raw.checkIn).slice(0, 10)
    : null;
  const checkOut = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.checkOut || '').slice(0, 10))
    ? String(raw.checkOut).slice(0, 10)
    : null;
  const nights = (checkIn && checkOut) ? listStayDates(checkIn, checkOut) : [];
  const totalAmountVnd = normalizeNullableAmountVnd(raw.totalAmountVnd);
  const unitNetVnd = normalizeNullableAmountVnd(raw.unitNetVnd);

  const missingFields = [];
  if (!roomType) missingFields.push('roomType');
  if (roomsCount === null) missingFields.push('roomsCount');
  if (!checkIn) missingFields.push('checkIn');
  if (!checkOut) missingFields.push('checkOut');
  if (raw.requireParentCode !== false && !parentCode && raw.recordKind !== 'FUND_HOLD') {
    missingFields.push('parentCode');
  }

  // Case 9: Detect year typo between email text (e.g. "2026") and actual confirmed stay year ("2027")
  let yearMismatchWarning = null;
  if (checkIn && raw.mentionedYearInEmail) {
    const stayYear = Number(checkIn.slice(0, 4));
    const mentionedYear = Number(raw.mentionedYearInEmail);
    if (Number.isInteger(stayYear) && Number.isInteger(mentionedYear) && stayYear !== mentionedYear) {
      yearMismatchWarning = {
        code: 'YEAR_MISMATCH_WARNING',
        mentionedYear,
        confirmedStayYear: stayYear,
        message: `Thư Sales ghi năm ${mentionedYear} nhưng kỳ lưu trú xác nhận thuộc năm ${stayYear} — giữ nguyên kỳ lưu trú xác nhận và cảnh báo đối chiếu.`
      };
    }
  }

  const hasQuyOmEvidence = Boolean(trigger.matched || parentCode || raw.recordKind === 'FUND_HOLD');
  const canComputeInventory = Boolean(
    supplierCode
    && batchId
    && parentCode
    && roomType
    && roomsCount !== null
    && roomsCount > 0
    && nights.length > 0
  );

  const fpSource = raw.fingerprint
    || `${raw.eventType || 'EVT'}|${supplierCode || ''}|${parentCode || ''}|${childCode || ''}|${checkIn || ''}|${checkOut || ''}|${totalAmountVnd ?? ''}|${raw.uncRef || ''}|${cleanBody.slice(0, 160)}`;
  const dedupKey = raw.dedupKey || buildQuyOmEventDedupKey({
    supplierCode: supplierCode || 'SUP',
    eventType: raw.eventType || 'EVT',
    code: childCode || parentCode || raw.internalOrderCode || 'NOCODE',
    isoDate: checkIn || raw.eventDate || 'NODATE',
    fingerprint: fnv1aHex(fpSource)
  });

  return {
    supplierCode,
    batchId,
    parentCode,
    childCode,
    relation: parentCode && childCode ? { parentCode, childCode } : null,
    roomType,
    roomsCount,
    checkIn,
    checkOut,
    stayDates: nights,
    nightsCount: nights.length,
    totalAmountVnd,
    unitNetVnd,
    trigger,
    hasQuyOmEvidence,
    eligibleForQuyOmLedger: hasQuyOmEvidence,
    missingFields,
    missingDisplay: Object.fromEntries(missingFields.map((f) => [f, QUY_OM_DISPLAY_MISSING])),
    canComputeInventory,
    yearMismatchWarning,
    dedupKey
  };
}

function makeDefaultMilestones() {
  return {
    LIST_SENT: { status: 'PENDING', at: null, note: null, eventKey: null },
    LIST_RECEIVED: { status: 'PENDING', at: null, note: null, eventKey: null },
    ROOM_CONFIRMED: { status: 'PENDING', at: null, note: null, eventKey: null },
    PAYMENT_CONFIRMED: { status: 'PENDING', at: null, note: null, eventKey: null }
  };
}

/**
 * Deterministic canonical versionHash over rooming list entries so ANY guest name change,
 * split update, transfer, or cancellation immediately invalidates stale copies.
 */
export function computeRoomingVersionHash(splits = []) {
  const list = (Array.isArray(splits) ? splits : [])
    .filter(Boolean)
    .slice()
    .sort((a, b) => String(a.splitId || a.childCode || '').localeCompare(String(b.splitId || b.childCode || '')));
  const canonical = list.map((s) => ({
    id: String(s.splitId || ''),
    code: String(s.childCode || s.nccCode || ''),
    parent: String(s.parentCode || ''),
    ver: Number(s.roomingVersion || 1),
    st: String(s.status || ''),
    ci: String(s.checkIn || ''),
    co: String(s.checkOut || ''),
    rt: String(s.roomType || ''),
    rc: s.roomsCount ?? null,
    g: normalizeGuestSlots(s.guests || []).map((x) => `${x.guestSlotId}:${x.fullName}:${x.dob || ''}:${x.physicalRoomId || ''}`),
    pr: (Array.isArray(s.physicalRooms) ? s.physicalRooms : []).map((r) => ({
      id: r.physicalRoomId,
      rt: r.roomType,
      cg: r.connectingGroupId || '',
      g: normalizeGuestSlots(r.guests || []).map((x) => `${x.guestSlotId}:${x.fullName}`)
    }))
  }));
  return `rlv_${fnv1aHex(JSON.stringify(canonical))}`;
}

/**
 * Strict PII & NET Firewall for supplier-facing Rooming List text:
 * Strips 100% NET prices, internal TIMESBK/TIMESDVL/TIMESTD codes, UNC/PC refs, and CTV names/phones.
 */
export function scrubSupplierRoomingText(raw) {
  if (raw === null || raw === undefined) return '';
  let s = String(raw);
  // Remove internal Times booking / voucher codes
  s = s.replace(/\b(?:TIMESBK|TIMESDVL|TIMESTD|PTC|PT|PC|GD|CQ|UNC)[A-Z0-9_-]{2,}\b/gi, '');
  // Remove CTV codes & labeled CTV PII segments
  s = s.replace(/(?:CTV|Cộng tác viên|SĐT\s*CTV|Zalo\s*CTV|ĐL|Đại lý)\s*[:：\-]?\s*[^|;\n]*/gi, '');
  s = s.replace(/\bCTV\d{2,8}\b/gi, '');
  // Remove Vietnamese phone numbers (+84 / 03 / 05 / 07 / 08 / 09)
  s = s.replace(/(?:\+84|84|0)(?:[35789])(?:[\s.-]?\d){8}\b/g, '');
  // Remove NET / internal cost / deposit accounting clauses
  s = s.replace(/(?:giá\s*net|net\s*price|net|giá\s*nhập|cọc\s*quỹ|phiếu\s*chi|hoa\s*hồng)\s*[:：\-]?\s*[^|;\n]*/gi, '');
  // Remove raw VND currency amounts (e.g. 1.900.000đ, 3,65 triệu, 2500000 VND)
  s = s.replace(/\b\d{1,3}(?:[.,]\d{3})+(?:\s*(?:đ|vnd|d))?\b/gi, '');
  s = s.replace(/\b\d+(?:[.,]\d+)?\s*(?:triệu|tr|vnd)\b/gi, '');
  // Clean leftover punctuation/extra spaces
  s = s.replace(/\s*[|;]\s*(?=[|;]|$)/g, '').replace(/\s{2,}/g, ' ').trim();
  return s;
}

function formatViDateShort(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso).slice(0, 10))) return QUY_OM_DISPLAY_MISSING;
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function formatGuestsCellForSupplier(split) {
  const phys = Array.isArray(split?.physicalRooms) ? split.physicalRooms : [];
  if (phys.length > 0) {
    const parts = phys.map((pr, idx) => {
      const tag = pr.connectingGroupId ? `[${pr.connectingGroupId}] ` : '';
      const rName = pr.roomType || `Phòng ${idx + 1}`;
      const names = normalizeGuestSlots(pr.guests || []).map((g) => {
        const dobTxt = g.dob ? ` (${g.dob})` : '';
        return `${scrubSupplierRoomingText(g.fullName) || 'TBA'}${dobTxt}`;
      });
      return `${tag}${rName}: ${names.length ? names.join(', ') : 'TBA'}`;
    });
    return parts.join(' | ');
  }
  const guests = normalizeGuestSlots(split?.guests || [], Number(split?.adults || 0));
  if (!guests.length) return 'TBA';
  return guests.map((g) => {
    const dobTxt = g.dob ? ` (${g.dob})` : '';
    return `${scrubSupplierRoomingText(g.fullName) || 'TBA'}${dobTxt}`;
  }).join(', ');
}

function formatRoomAndConnectingCell(split) {
  const phys = Array.isArray(split?.physicalRooms) ? split.physicalRooms : [];
  if (phys.length > 0) {
    const groups = new Map();
    const standalone = [];
    for (const pr of phys) {
      const rt = pr.roomType || QUY_OM_DISPLAY_MISSING;
      if (pr.isConnecting && pr.connectingGroupId) {
        if (!groups.has(pr.connectingGroupId)) groups.set(pr.connectingGroupId, []);
        groups.get(pr.connectingGroupId).push(rt);
      } else {
        standalone.push(rt);
      }
    }
    const segs = [];
    for (const [gid, rts] of groups.entries()) {
      segs.push(`Connecting (${gid}): ${rts.join(' + ')} (cửa thông nhau)`);
    }
    if (standalone.length) {
      segs.push(`Phòng riêng: ${standalone.join(', ')}`);
    }
    if (Array.isArray(split.commercialRoomLines) && split.commercialRoomLines.length) {
      const commTxt = split.commercialRoomLines
        .map((c) => `${displayQuyOmValue(c.qty)} ${displayQuyOmValue(c.roomType)}`)
        .join(' + ');
      segs.push(`Hạng đặt: ${commTxt}`);
    }
    return segs.join(' | ');
  }
  return displayQuyOmValue(split?.roomType);
}

/**
 * Clean Supplier Rooming List Formatter (Cases 4, 8, 10, 11, 15, 16, 18, 20).
 * Columns:
 *   STT | CODE con/cha | Tên khách / TBA | Hạng phòng & Connecting | Check-in/out & số đêm | Số phòng, NL/TE | Ghi chú
 * Strictly strips 100% NET prices, TIMESBK internal codes, UNC/PC financial refs, and CTV name/phone PII.
 */
export function formatCleanRoomingListForSupplier(splits = [], opts = {}) {
  const list = (Array.isArray(splits) ? splits : []).filter((s) => s && s.status !== QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED);
  const policyBySupplier = (opts.policyBySupplier && typeof opts.policyBySupplier === 'object') ? opts.policyBySupplier : {};
  const defaultPolicy = (opts.supplierPolicy && typeof opts.supplierPolicy === 'object') ? opts.supplierPolicy : {};
  const versionHash = computeRoomingVersionHash(list);
  const roomingVersionMax = list.reduce((m, s) => Math.max(m, Number(s.roomingVersion || 1)), 0);

  const rows = [];
  const warnings = [];
  let hasPendingCancel = false;
  let hasTba = false;
  let hasUnverifiedSource = false;

  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const supPolicy = policyBySupplier[s.supplierCode] || defaultPolicy;
    const polEval = validateQuyOmGuestPolicy(s, supPolicy);
    if (polEval.hasTba) hasTba = true;
    if (!polEval.allowed) {
      warnings.push({
        code: polEval.code,
        splitId: s.splitId,
        nccCode: s.childCode || s.parentCode || QUY_OM_DISPLAY_MISSING,
        message: polEval.message
      });
    }

    const childStr = s.childCode || QUY_OM_DISPLAY_MISSING;
    const nightSources = Array.isArray(s.nightSources) ? s.nightSources : [];
    const distinctParents = [...new Set(nightSources.map((ns) => ns.parentCode).filter(Boolean))];
    const hasUnverifiedNight = nightSources.some((ns) => !ns.parentCode || ns.verified === false);
    if (hasUnverifiedNight) {
      hasUnverifiedSource = true;
      warnings.push({
        code: 'UNVERIFIED_NIGHT_SOURCE',
        splitId: s.splitId,
        nccCode: childStr,
        message: `Mã ${childStr} có đêm chưa xác minh nguồn cha (${QUY_OM_DISPLAY_MISSING}).`
      });
    }

    let parentDisplay = s.parentCode || '';
    if (distinctParents.length > 1 || hasUnverifiedNight) {
      const parts = nightSources.map((ns) => `${ns.isoDate.slice(8, 10)}/${ns.isoDate.slice(5, 7)}:${ns.parentCode || QUY_OM_DISPLAY_MISSING}`);
      parentDisplay = parts.join(', ');
    }
    const codeCell = parentDisplay && parentDisplay !== childStr
      ? `${childStr} (cha: ${parentDisplay})`
      : childStr;

    const stayNights = s.checkIn && s.checkOut ? listStayDates(s.checkIn, s.checkOut).length : null;
    const stayCell = (s.checkIn && s.checkOut)
      ? `${formatViDateShort(s.checkIn)} - ${formatViDateShort(s.checkOut)} (${stayNights} đêm)`
      : QUY_OM_DISPLAY_MISSING;

    const roomsPart = s.roomsCount !== null && s.roomsCount !== undefined
      ? `${s.roomsCount} phòng`
      : `${QUY_OM_DISPLAY_MISSING} phòng`;
    const adultsPart = s.adults !== null && s.adults !== undefined ? `${s.adults} NL` : `${QUY_OM_DISPLAY_MISSING} NL`;
    const childrenPart = s.children !== null && s.children !== undefined ? `${s.children} TE` : '0 TE';
    const qtyCell = `${roomsPart}, ${adultsPart}/${childrenPart}`;

    const noteParts = [];
    if (s.status === QUY_OM_SPLIT_STATUSES.PENDING_CANCEL_CONFIRMATION) {
      hasPendingCancel = true;
      noteParts.push('Đang chờ NCC xác nhận hủy');
      warnings.push({
        code: 'PENDING_CANCEL_CONFIRMATION',
        splitId: s.splitId,
        nccCode: childStr,
        message: `Mã ${childStr} đang chờ NCC xác nhận hủy — chưa nhả tồn quỹ.`
      });
    }
    if (s.status === QUY_OM_SPLIT_STATUSES.PROPOSED) {
      noteParts.push('Đề nghị tách (chờ NCC xác nhận)');
    }
    if (s.status === QUY_OM_SPLIT_STATUSES.PENDING_INCOMPLETE) {
      noteParts.push('Thiếu dữ kiện hạng/số phòng (CHỜ)');
    }
    if (!polEval.allowed) {
      noteParts.push('Thiếu đủ tên khách theo chính sách NCC');
    }
    const safeHotelNote = scrubSupplierRoomingText(s.hotelNote || s.supplierNote || s.guestNote || '');
    if (safeHotelNote) noteParts.push(safeHotelNote);

    rows.push({
      stt: i + 1,
      splitId: String(s.splitId || ''),
      roomingVersion: Number(s.roomingVersion || 1),
      codeConCha: scrubSupplierRoomingText(codeCell),
      guestNames: formatGuestsCellForSupplier(s),
      roomAndConnecting: scrubSupplierRoomingText(formatRoomAndConnectingCell(s)),
      stayAndNights: stayCell,
      roomsAndPax: qtyCell,
      note: noteParts.join(' ; ') || '—'
    });
  }

  const headerLine = ROOMING_LIST_SUPPLIER_COLUMNS.join(' | ');
  const bodyLines = rows.map((r) => [
    r.stt,
    r.codeConCha,
    r.guestNames,
    r.roomAndConnecting,
    r.stayAndNights,
    r.roomsAndPax,
    r.note
  ].join(' | '));
  const tsvLines = [
    ROOMING_LIST_SUPPLIER_COLUMNS.join('\t'),
    ...rows.map((r) => [
      r.stt,
      r.codeConCha,
      r.guestNames,
      r.roomAndConnecting,
      r.stayAndNights,
      r.roomsAndPax,
      r.note
    ].join('\t'))
  ];

  return {
    columns: ROOMING_LIST_SUPPLIER_COLUMNS,
    rows,
    plainText: [headerLine, ...bodyLines].join('\n'),
    tsvText: tsvLines.join('\n'),
    versionHash,
    roomingVersionMax,
    warnings,
    hasPendingCancel,
    hasTba,
    hasUnverifiedSource,
    copyStatus: QUY_OM_COPY_STATUSES.NOT_COPIED
  };
}

/**
 * Evaluate copy/send attempt against latest versionHash and real email proof (Case 18).
 * NEVER falsely marks email sent when no real Gmail send proof exists!
 */
export function evaluateRoomingCopyAttempt({
  currentVersionHash = '',
  clientVersionHash = '',
  hasRealEmailProof = false,
  previousSnapshotRows = null,
  currentSnapshotRows = null
} = {}) {
  if (clientVersionHash && currentVersionHash && clientVersionHash !== currentVersionHash) {
    const diff = [];
    if (Array.isArray(previousSnapshotRows) && Array.isArray(currentSnapshotRows)) {
      const prevMap = new Map(previousSnapshotRows.map((r) => [r.splitId || String(r.stt), r]));
      for (const cur of currentSnapshotRows) {
        const key = cur.splitId || String(cur.stt);
        const prev = prevMap.get(key);
        if (!prev) {
          diff.push({ splitId: key, change: 'ADDED', before: null, after: cur.guestNames });
        } else if (prev.guestNames !== cur.guestNames || prev.note !== cur.note || prev.roomAndConnecting !== cur.roomAndConnecting) {
          diff.push({
            splitId: key,
            change: 'UPDATED',
            before: { guestNames: prev.guestNames, roomAndConnecting: prev.roomAndConnecting, note: prev.note },
            after: { guestNames: cur.guestNames, roomAndConnecting: cur.roomAndConnecting, note: cur.note }
          });
        }
      }
    }
    return {
      ok: false,
      stale: true,
      status: QUY_OM_COPY_STATUSES.STALE_VERSION_BLOCKED,
      emailSent: false,
      currentVersionHash,
      clientVersionHash,
      diff,
      message: 'Phiên bản danh sách đã thay đổi (có cập nhật tên khách hoặc tách mã mới). Vui lòng làm mới và xem trước thay đổi trước khi sao chép.'
    };
  }

  return {
    ok: true,
    stale: false,
    status: hasRealEmailProof === true
      ? QUY_OM_COPY_STATUSES.EMAIL_SENT_WITH_PROOF
      : QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF,
    emailSent: hasRealEmailProof === true,
    currentVersionHash,
    message: hasRealEmailProof === true
      ? 'Đã gửi danh sách (có bằng chứng email đi).'
      : 'Đã sao chép danh sách sạch (chưa có bằng chứng email gửi NCC).'
  };
}

/**
 * Strict CTV RBAC summary builder (Case 19):
 * Strips 100% internal codes (TIMESBK), NET prices, parent/child NCC CODEs, guest names, audit logs & CTV PII.
 */
export function buildQuyOmCtvPublicSummary(nightsMapOrList = []) {
  const rows = nightsMapOrList instanceof Map
    ? Array.from(nightsMapOrList.values())
    : (Array.isArray(nightsMapOrList) ? nightsMapOrList : Object.values(nightsMapOrList || {}));

  const out = [];
  for (const n of rows) {
    if (!n || typeof n !== 'object') continue;
    if (n.ctvVisible === false) continue;
    const avail = normalizeNullableInt(n.available);
    const status = avail === null
      ? 'NEED_SALES_CHECK'
      : (avail > 0 ? 'AVAILABLE' : 'SOLD_OUT');
    out.push({
      supplierCode: String(n.supplierCode || ''),
      hotelName: String(n.hotelName || ''),
      batchLabel: String(n.batchLabel || ''),
      roomType: String(n.roomType || ''),
      isoDate: String(n.isoDate || '').slice(0, 10),
      available: avail,
      status
    });
  }
  return out.sort((a, b) => a.isoDate.localeCompare(b.isoDate) || a.hotelName.localeCompare(b.hotelName, 'vi') || a.roomType.localeCompare(b.roomType, 'vi'));
}

/* ============================================================================
 * Pure Deterministic Stateful Quy Om Ledger (supports Out-of-Order & Replay)
 * ============================================================================ */

export function createQuyOmLedgerState({ policiesBySupplier = {} } = {}) {
  return {
    policiesBySupplier: { ...policiesBySupplier },
    nights: new Map(),           // nightKey -> { nightKey, supplierCode, hotelName, batchId, batchLabel, parentCode, roomKey, roomType, isoDate, totalQuota, confirmedDeducted, available, proposedPending, sourceTags, parentCancelled, ctvVisible }
    unscheduledPools: new Map(), // key -> { supplierCode, batchId, parentCode, roomType, totalQuota, dates: null, status: 'CHỜ', note }
    splits: new Map(),           // splitId -> split record
    events: [],                  // ordered applied event log
    seenEventKeys: new Set(),    // dedup set
    duplicateEventsIgnored: 0,
    orphanSplitIds: new Set(),   // confirmed splits waiting for parent pool init
    auditLog: []
  };
}

function resolveNightRecord(state, { supplierCode, hotelName = '', batchId, batchLabel = '', parentCode, roomType, isoDate }) {
  const nightKey = buildQuyOmNightKey({ supplierCode, batchId, parentCode, roomKey: roomType, isoDate });
  if (!nightKey) return null;
  let rec = state.nights.get(nightKey);
  if (!rec) {
    rec = {
      nightKey,
      supplierCode: cleanQuyOmDocId(String(supplierCode || '').toUpperCase(), 32),
      hotelName: String(hotelName || ''),
      batchId: cleanQuyOmDocId(String(batchId || '').toUpperCase(), 32),
      batchLabel: String(batchLabel || batchId || ''),
      parentCode: cleanQuyOmDocId(String(parentCode || '').toUpperCase(), 32),
      roomKey: cleanQuyOmDocId(foldQuyOmEngine(roomType).replace(/[^a-z0-9]+/g, '_'), 40),
      roomType: String(roomType || ''),
      isoDate: String(isoDate || '').slice(0, 10),
      totalQuota: null,
      confirmedDeducted: 0,
      available: null,
      proposedPending: 0,
      sourceTags: [],
      parentCancelled: false,
      parentCancelPending: false,
      ctvVisible: true
    };
    state.nights.set(nightKey, rec);
  } else {
    if (hotelName && !rec.hotelName) rec.hotelName = String(hotelName);
    if (batchLabel && !rec.batchLabel) rec.batchLabel = String(batchLabel);
  }
  return rec;
}

function recomputeNightAvailability(night) {
  if (!night) return;
  if (night.parentCancelled) {
    night.available = 0;
    return;
  }
  if (night.totalQuota === null || night.totalQuota === undefined) {
    night.available = null;
  } else {
    night.available = Math.max(0, night.totalQuota - night.confirmedDeducted);
  }
}

function resolveOrphanConfirmedSplits(state) {
  // Deterministic canonical order by splitId so out-of-order replay produces 100% identical state
  const sortedOrphans = Array.from(state.orphanSplitIds).sort();
  for (const splitId of sortedOrphans) {
    const split = state.splits.get(splitId);
    if (!split || split.status !== QUY_OM_SPLIT_STATUSES.CONFIRMED || split.inventoryDeducted === true) {
      state.orphanSplitIds.delete(splitId);
      continue;
    }
    const verifiedSources = (split.nightSources || []).filter((ns) => ns.parentCode && ns.verified !== false && ns.roomsCount > 0 && ns.roomType && ns.isoDate);
    if (!verifiedSources.length) continue;

    // Check if ALL verified parent nights exist with known totalQuota
    const nightRecs = verifiedSources.map((ns) => {
      const k = buildQuyOmNightKey({
        supplierCode: ns.supplierCode || split.supplierCode,
        batchId: ns.batchId || split.batchId,
        parentCode: ns.parentCode,
        roomKey: ns.roomType,
        isoDate: ns.isoDate
      });
      return { ns, key: k, rec: k ? state.nights.get(k) : null };
    });

    if (nightRecs.some((x) => !x.rec || x.rec.totalQuota === null)) {
      continue; // still waiting for parent init
    }

    // Anti-oversell check across all verified nights
    const hasOversell = nightRecs.some((x) => x.rec.available < x.ns.roomsCount);
    if (hasOversell) {
      split.status = QUY_OM_SPLIT_STATUSES.REJECTED_OVERSELL;
      split.linkStatus = 'OVERSELL_BLOCKED';
      state.orphanSplitIds.delete(splitId);
      continue;
    }

    split.deductedNightKeys = [];
    for (const x of nightRecs) {
      x.rec.confirmedDeducted += x.ns.roomsCount;
      recomputeNightAvailability(x.rec);
      split.deductedNightKeys.push({ nightKey: x.key, roomsCount: x.ns.roomsCount, parentCode: x.ns.parentCode, isoDate: x.ns.isoDate });
    }
    split.inventoryDeducted = true;
    split.linkStatus = 'LINKED';
    state.orphanSplitIds.delete(splitId);
  }
}

function buildNightSourcesForSplit(ev, existing = null) {
  if (Array.isArray(ev.nightSources) && ev.nightSources.length > 0) {
    return ev.nightSources.map((ns) => ({
      supplierCode: cleanQuyOmDocId(String(ns.supplierCode || ev.supplierCode || existing?.supplierCode || '').toUpperCase(), 32),
      batchId: cleanQuyOmDocId(String(ns.batchId || ev.batchId || existing?.batchId || '').toUpperCase(), 32),
      parentCode: normalizeNullableText(ns.parentCode, 32)?.toUpperCase() || null,
      roomType: normalizeNullableText(ns.roomType || ev.roomType || existing?.roomType, 120),
      isoDate: String(ns.isoDate || '').slice(0, 10),
      roomsCount: normalizeNullableInt(ns.roomsCount ?? ev.roomsCount ?? existing?.roomsCount),
      verified: ns.verified !== false && Boolean(ns.parentCode)
    }));
  }
  const ci = ev.checkIn || existing?.checkIn;
  const co = ev.checkOut || existing?.checkOut;
  const stayDates = Array.isArray(ev.stayDates) && ev.stayDates.length
    ? ev.stayDates
    : ((ci && co) ? listStayDates(ci, co) : (ev.isoDate ? [String(ev.isoDate).slice(0, 10)] : []));
  const parentCode = normalizeNullableText(ev.parentCode ?? existing?.parentCode, 32)?.toUpperCase() || null;
  const roomType = normalizeNullableText(ev.roomType ?? existing?.roomType, 120);
  const roomsCount = normalizeNullableInt(ev.roomsCount ?? existing?.roomsCount);
  const supplierCode = cleanQuyOmDocId(String(ev.supplierCode || existing?.supplierCode || '').toUpperCase(), 32);
  const batchId = cleanQuyOmDocId(String(ev.batchId || existing?.batchId || '').toUpperCase(), 32);
  return stayDates.map((dt) => ({
    supplierCode,
    batchId,
    parentCode,
    roomType,
    isoDate: dt,
    roomsCount,
    verified: Boolean(parentCode)
  }));
}

/**
 * Apply a single Quy Om event deterministically to ledger state.
 * Guarantees:
 * - Zero mutations on Commit / Voucher funds
 * - Zero duplicate mutations on replayed event dedup keys
 * - Out-of-order parent/child convergence
 * - Atomic oversell protection
 * - Optimistic lock version protection on guest name updates
 */
export function applyQuyOmEvent(state, rawEvent = {}) {
  if (!state || !rawEvent || typeof rawEvent !== 'object') {
    return { applied: false, error: 'INVALID_EVENT' };
  }
  if (isNonQuyOmFundType(rawEvent.fundType)) {
    return { applied: false, error: 'NON_QUY_OM_FUND_FORBIDDEN', message: 'Engine Quỹ Ôm không được phép chạm Quỹ Commit / Voucher.' };
  }

  const eventType = String(rawEvent.eventType || '').trim().toUpperCase();
  const dedupKey = rawEvent.dedupKey || buildQuyOmEventDedupKey({
    supplierCode: rawEvent.supplierCode || 'SUP',
    eventType: eventType || 'EVT',
    code: rawEvent.childCode || rawEvent.splitId || rawEvent.parentCode || rawEvent.internalOrderCode || 'NOCODE',
    isoDate: rawEvent.isoDate || rawEvent.checkIn || 'NODATE',
    fingerprint: rawEvent.fingerprint || fnv1aHex(JSON.stringify({
      t: eventType,
      s: rawEvent.supplierCode,
      b: rawEvent.batchId,
      p: rawEvent.parentCode,
      c: rawEvent.childCode,
      sp: rawEvent.splitId,
      ci: rawEvent.checkIn,
      co: rawEvent.checkOut,
      rt: rawEvent.roomType,
      rc: rawEvent.roomsCount,
      u: rawEvent.uncRef,
      v: rawEvent.expectedVersion,
      g: rawEvent.guests,
      am: rawEvent.totalAmountVnd
    }))
  });

  // Skip dedup only when explicitly checking version conflict on distinct mutation attempts
  if (state.seenEventKeys.has(dedupKey)) {
    state.duplicateEventsIgnored += 1;
    return { applied: false, duplicate: true, dedupKey };
  }

  const nowIso = String(rawEvent.at || new Date().toISOString());

  // 1. Parent pool initialization (email or manual entry) — Cases 8, 11, 13, 14, 17, 20
  if (
    eventType === QUY_OM_EVENT_TYPES.PARENT_FUND_INIT
    || eventType === QUY_OM_EVENT_TYPES.PARENT_FUND_MANUAL
    || eventType === QUY_OM_EVENT_TYPES.FUND_HOLD_CONFIRMED
  ) {
    const supplierCode = cleanQuyOmDocId(String(rawEvent.supplierCode || '').toUpperCase(), 32);
    const batchId = cleanQuyOmDocId(String(rawEvent.batchId || 'DEFAULT').toUpperCase(), 32);
    const parentCode = cleanQuyOmDocId(String(rawEvent.parentCode || '').toUpperCase(), 32);
    const roomType = normalizeNullableText(rawEvent.roomType, 120);
    const totalQuota = normalizeNullableInt(rawEvent.totalQuota ?? rawEvent.roomsCount);
    const dates = Array.isArray(rawEvent.dates) && rawEvent.dates.length
      ? rawEvent.dates
      : ((rawEvent.checkIn && rawEvent.checkOut) ? listStayDates(rawEvent.checkIn, rawEvent.checkOut) : []);

    // Case 11: Room type with known quota but NO dates stays in unscheduledPools with dates=null / 'CHỜ'
    if (!dates.length && roomType) {
      const uKey = `${supplierCode}__${batchId}__${parentCode}__${foldQuyOmEngine(roomType).replace(/[^a-z0-9]+/g, '_')}`;
      state.unscheduledPools.set(uKey, {
        key: uKey,
        supplierCode,
        batchId,
        parentCode,
        roomType,
        totalQuota,
        dates: null,
        status: QUY_OM_DISPLAY_MISSING,
        note: rawEvent.note || 'Thiếu ngày lưu trú cụ thể — giữ trạng thái CHỜ, không tự gán ngày.'
      });
      state.seenEventKeys.add(dedupKey);
      state.events.push({ dedupKey, eventType, at: nowIso, unscheduledKey: uKey });
      return { applied: true, dedupKey, unscheduled: true, key: uKey };
    }

    const updatedKeys = [];
    for (const dt of dates) {
      const rec = resolveNightRecord(state, {
        supplierCode,
        hotelName: rawEvent.hotelName || '',
        batchId,
        batchLabel: rawEvent.batchLabel || '',
        parentCode,
        roomType,
        isoDate: dt
      });
      if (!rec) continue;
      const srcTag = eventType === QUY_OM_EVENT_TYPES.PARENT_FUND_MANUAL ? 'manual' : 'email';
      if (!rec.sourceTags.includes(srcTag)) rec.sourceTags.push(srcTag);
      // Merge deterministically: email + manual entry for the same parent pool sets same quota (never doubles!)
      if (totalQuota !== null) {
        rec.totalQuota = rec.totalQuota === null ? totalQuota : Math.max(rec.totalQuota, totalQuota);
      }
      if (rawEvent.ctvVisible !== undefined) rec.ctvVisible = rawEvent.ctvVisible !== false;
      recomputeNightAvailability(rec);
      updatedKeys.push(rec.nightKey);
    }

    // Track FUND_HOLD metadata (Case 8: Angel Beach deposit/release terms without creating customer booking)
    if (eventType === QUY_OM_EVENT_TYPES.FUND_HOLD_CONFIRMED) {
      const holdMeta = {
        recordKind: 'FUND_HOLD',
        supplierCode,
        batchId,
        parentCode,
        roomType,
        roomsCount: totalQuota,
        stayDates: dates,
        soldToCustomer: 0,
        depositRequirementPct: normalizeNullableInt(rawEvent.depositRequirementPct),
        balanceDueDate: normalizeNullableText(rawEvent.balanceDueDate, 20),
        depositDueDate: normalizeNullableText(rawEvent.depositDueDate, 20),
        releaseDeadline: normalizeNullableText(rawEvent.releaseDeadline, 20),
        unitNetVnd: normalizeNullableAmountVnd(rawEvent.unitNetVnd),
        missingFields: []
      };
      if (holdMeta.unitNetVnd === null) holdMeta.missingFields.push('unitNetVnd');
      if (holdMeta.depositDueDate === null) holdMeta.missingFields.push('depositDueDate');
      if (holdMeta.releaseDeadline === null) holdMeta.missingFields.push('releaseDeadline');
      state.seenEventKeys.add(dedupKey);
      state.events.push({ dedupKey, eventType, at: nowIso, updatedKeys, holdMeta });
      resolveOrphanConfirmedSplits(state);
      return { applied: true, dedupKey, updatedKeys, holdMeta };
    }

    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, updatedKeys });
    resolveOrphanConfirmedSplits(state);
    return { applied: true, dedupKey, updatedKeys };
  }

  // 2. Parent night cancel requested / confirmed (Case 10: Marriott A night 06)
  if (eventType === QUY_OM_EVENT_TYPES.PARENT_NIGHT_CANCEL_REQUESTED || eventType === QUY_OM_EVENT_TYPES.PARENT_NIGHT_CANCEL_CONFIRMED) {
    const nightKey = rawEvent.nightKey || buildQuyOmNightKey({
      supplierCode: rawEvent.supplierCode,
      batchId: rawEvent.batchId,
      parentCode: rawEvent.parentCode,
      roomKey: rawEvent.roomType,
      isoDate: rawEvent.isoDate
    });
    const rec = nightKey ? state.nights.get(nightKey) : null;
    if (!rec) return { applied: false, error: 'PARENT_NIGHT_NOT_FOUND', nightKey };
    if (eventType === QUY_OM_EVENT_TYPES.PARENT_NIGHT_CANCEL_REQUESTED) {
      rec.parentCancelPending = true;
    } else {
      rec.parentCancelPending = false;
      rec.parentCancelled = true;
      rec.totalQuota = 0;
      recomputeNightAvailability(rec);
    }
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, nightKey });
    return { applied: true, dedupKey, nightKey, night: { ...rec } };
  }

  // 3. Split Proposed (Sales request — NEVER deducts confirmed stock!) — Cases 12, 13
  if (eventType === QUY_OM_EVENT_TYPES.SPLIT_PROPOSED) {
    const splitId = cleanQuyOmDocId(String(rawEvent.splitId || rawEvent.childCode || `PROP_${Date.now()}`), 64);
    const existing = state.splits.get(splitId);
    const roomType = normalizeNullableText(rawEvent.roomType ?? existing?.roomType, 120);
    const roomsCount = normalizeNullableInt(rawEvent.roomsCount ?? existing?.roomsCount);
    const nightSources = buildNightSourcesForSplit(rawEvent, existing);
    const missingFields = [];
    if (!roomType) missingFields.push('roomType');
    if (roomsCount === null) missingFields.push('roomsCount');
    if (!nightSources.length) missingFields.push('stayDates');

    const isIncomplete = missingFields.length > 0;
    let wouldExceedAvailable = false;
    if (!isIncomplete) {
      for (const ns of nightSources) {
        if (!ns.parentCode || ns.verified === false) continue;
        const nk = buildQuyOmNightKey({
          supplierCode: ns.supplierCode,
          batchId: ns.batchId,
          parentCode: ns.parentCode,
          roomKey: ns.roomType,
          isoDate: ns.isoDate
        });
        const rec = nk ? state.nights.get(nk) : null;
        if (rec) {
          rec.proposedPending += ns.roomsCount;
          if (rec.available !== null && ns.roomsCount > rec.available) {
            wouldExceedAvailable = true;
          }
        }
      }
    }

    const splitRec = {
      ...(existing || {}),
      splitId,
      supplierCode: cleanQuyOmDocId(String(rawEvent.supplierCode || existing?.supplierCode || '').toUpperCase(), 32),
      hotelName: String(rawEvent.hotelName || existing?.hotelName || ''),
      batchId: cleanQuyOmDocId(String(rawEvent.batchId || existing?.batchId || 'DEFAULT').toUpperCase(), 32),
      batchLabel: String(rawEvent.batchLabel || existing?.batchLabel || ''),
      parentCode: normalizeNullableText(rawEvent.parentCode ?? existing?.parentCode, 32)?.toUpperCase() || null,
      childCode: normalizeNullableText(rawEvent.childCode ?? existing?.childCode, 32)?.toUpperCase() || null,
      internalOrderCode: normalizeNullableText(rawEvent.internalOrderCode ?? existing?.internalOrderCode, 40)?.toUpperCase() || null,
      financialTxCode: normalizeNullableText(rawEvent.financialTxCode ?? existing?.financialTxCode, 64) || null,
      roomType,
      roomsCount,
      adults: normalizeNullableInt(rawEvent.adults ?? existing?.adults),
      children: normalizeNullableInt(rawEvent.children ?? existing?.children),
      checkIn: normalizeNullableText(rawEvent.checkIn ?? existing?.checkIn, 16),
      checkOut: normalizeNullableText(rawEvent.checkOut ?? existing?.checkOut, 16),
      nightSources,
      commercialRoomLines: Array.isArray(rawEvent.commercialRoomLines) ? rawEvent.commercialRoomLines : (existing?.commercialRoomLines || []),
      physicalRooms: Array.isArray(rawEvent.physicalRooms) ? rawEvent.physicalRooms : (existing?.physicalRooms || []),
      guests: normalizeGuestSlots(rawEvent.guests ?? existing?.guests ?? [], Number(rawEvent.adults ?? existing?.adults ?? 0)),
      status: isIncomplete ? QUY_OM_SPLIT_STATUSES.PENDING_INCOMPLETE : QUY_OM_SPLIT_STATUSES.PROPOSED,
      inventoryDeducted: false,
      deductedNightKeys: existing?.deductedNightKeys || [],
      missingFields,
      wouldExceedAvailable,
      roomingVersion: Number(existing?.roomingVersion || 1),
      milestones: existing?.milestones || makeDefaultMilestones(),
      payment: existing?.payment || { totalAmountVnd: normalizeNullableAmountVnd(rawEvent.totalAmountVnd), paidAmountVnd: 0, hasVat: false, uncRefs: [] },
      hotelNote: normalizeNullableText(rawEvent.hotelNote ?? existing?.hotelNote, 300),
      salesEmail: String(rawEvent.salesEmail || existing?.salesEmail || '').toLowerCase(),
      updatedAt: nowIso
    };
    state.splits.set(splitId, splitRec);
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, splitId, status: splitRec.status, wouldExceedAvailable });
    return { applied: true, dedupKey, split: splitRec, wouldExceedAvailable };
  }

  // 4. Split Confirmed (NCC confirms — atomic deduction with anti-oversell + policy + out-of-order support)
  if (eventType === QUY_OM_EVENT_TYPES.SPLIT_CONFIRMED) {
    const splitId = cleanQuyOmDocId(String(rawEvent.splitId || rawEvent.childCode || `CONF_${Date.now()}`), 64);
    const existing = state.splits.get(splitId);
    const supplierCode = cleanQuyOmDocId(String(rawEvent.supplierCode || existing?.supplierCode || '').toUpperCase(), 32);
    const supplierPolicy = rawEvent.supplierPolicy || state.policiesBySupplier[supplierCode] || {};

    const roomType = normalizeNullableText(rawEvent.roomType ?? existing?.roomType, 120);
    const roomsCount = normalizeNullableInt(rawEvent.roomsCount ?? existing?.roomsCount);
    const nightSources = buildNightSourcesForSplit(rawEvent, existing);
    const guests = normalizeGuestSlots(rawEvent.guests ?? existing?.guests ?? [], Number(rawEvent.adults ?? existing?.adults ?? 0));
    const physicalRooms = Array.isArray(rawEvent.physicalRooms) ? rawEvent.physicalRooms : (existing?.physicalRooms || []);
    const commercialRoomLines = Array.isArray(rawEvent.commercialRoomLines) ? rawEvent.commercialRoomLines : (existing?.commercialRoomLines || []);

    // Policy check (Case 6 & Case 16: The Anam blocks confirm while TBA present)
    const policyEval = validateQuyOmGuestPolicy({ guests, physicalRooms, adults: rawEvent.adults ?? existing?.adults }, supplierPolicy);
    if (!policyEval.allowed) {
      return { applied: false, blocked: true, error: policyEval.code, message: policyEval.message, policyEval };
    }

    // Re-confirmation for same CODE (Case 3: Dream Dragon 145450 re-confirmed after guest swap A -> B)
    if (existing && existing.status === QUY_OM_SPLIT_STATUSES.CONFIRMED) {
      existing.milestones.ROOM_CONFIRMED = { status: 'DONE', at: nowIso, note: 'NCC tái xác nhận cùng mã (0 trừ thêm tồn / 0 nhân đôi công nợ)', eventKey: dedupKey };
      existing.updatedAt = nowIso;
      state.seenEventKeys.add(dedupKey);
      state.events.push({ dedupKey, eventType, at: nowIso, splitId, reconfirmation: true });
      return { applied: true, dedupKey, reconfirmation: true, split: existing };
    }

    // Missing fields check (Case 1: Dream Dragon missing roomType/roomsCount -> record saved as PENDING_INCOMPLETE, 0 stock deducted)
    const missingFields = [];
    if (!roomType && !commercialRoomLines.length) missingFields.push('roomType');
    if (roomsCount === null && !commercialRoomLines.length) missingFields.push('roomsCount');
    if (!nightSources.length) missingFields.push('stayDates');

    const commVsPhys = evaluateCommercialVsPhysicalRooms({
      commercialRoomLines,
      physicalRooms,
      nightsCount: nightSources.length,
      deductionBasis: rawEvent.deductionBasis || existing?.deductionBasis || null,
      hasParentFundLink: Boolean(rawEvent.parentCode || existing?.parentCode || nightSources.some((ns) => ns.parentCode))
    });

    const splitRec = {
      ...(existing || {}),
      splitId,
      supplierCode,
      hotelName: String(rawEvent.hotelName || existing?.hotelName || ''),
      batchId: cleanQuyOmDocId(String(rawEvent.batchId || existing?.batchId || 'DEFAULT').toUpperCase(), 32),
      batchLabel: String(rawEvent.batchLabel || existing?.batchLabel || ''),
      parentCode: normalizeNullableText(rawEvent.parentCode ?? existing?.parentCode, 32)?.toUpperCase() || null,
      childCode: normalizeNullableText(rawEvent.childCode ?? existing?.childCode ?? splitId, 32)?.toUpperCase() || null,
      internalOrderCode: normalizeNullableText(rawEvent.internalOrderCode ?? existing?.internalOrderCode, 40)?.toUpperCase() || null,
      financialTxCode: normalizeNullableText(rawEvent.financialTxCode ?? existing?.financialTxCode, 64) || null,
      roomType,
      roomsCount,
      adults: normalizeNullableInt(rawEvent.adults ?? existing?.adults),
      children: normalizeNullableInt(rawEvent.children ?? existing?.children),
      checkIn: normalizeNullableText(rawEvent.checkIn ?? existing?.checkIn, 16),
      checkOut: normalizeNullableText(rawEvent.checkOut ?? existing?.checkOut, 16),
      nightSources,
      commercialRoomLines,
      physicalRooms,
      commercialVsPhysical: commVsPhys,
      deductionBasis: rawEvent.deductionBasis || existing?.deductionBasis || null,
      guests,
      missingFields,
      yearMismatchWarning: rawEvent.yearMismatchWarning || existing?.yearMismatchWarning || null,
      roomingVersion: Number(existing?.roomingVersion || 1),
      milestones: existing?.milestones || makeDefaultMilestones(),
      payment: existing?.payment || {
        totalAmountVnd: normalizeNullableAmountVnd(rawEvent.totalAmountVnd),
        paidAmountVnd: 0,
        hasVat: false,
        uncRefs: []
      },
      hotelNote: normalizeNullableText(rawEvent.hotelNote ?? existing?.hotelNote, 300),
      salesEmail: String(rawEvent.salesEmail || existing?.salesEmail || '').toLowerCase(),
      updatedAt: nowIso
    };
    if (rawEvent.totalAmountVnd !== undefined && splitRec.payment.totalAmountVnd === null) {
      splitRec.payment.totalAmountVnd = normalizeNullableAmountVnd(rawEvent.totalAmountVnd);
    }

    // If missing fields or commercial/physical inventory basis blocked -> save without deducting stock
    if (missingFields.length > 0 || commVsPhys.inventoryChangeBlocked) {
      splitRec.status = missingFields.length > 0
        ? QUY_OM_SPLIT_STATUSES.PENDING_INCOMPLETE
        : QUY_OM_SPLIT_STATUSES.CONFIRMED;
      splitRec.inventoryDeducted = false;
      splitRec.deductedNightKeys = [];
      splitRec.linkStatus = missingFields.length > 0 ? 'INCOMPLETE_NO_DEDUCT' : 'BLOCKED_DEDUCTION_BASIS';
      splitRec.milestones.ROOM_CONFIRMED = { status: 'DONE', at: nowIso, note: 'NCC xác nhận nhưng chưa trừ quỹ do thiếu dữ kiện/cơ sở trừ', eventKey: dedupKey };
      state.splits.set(splitId, splitRec);
      state.seenEventKeys.add(dedupKey);
      state.events.push({ dedupKey, eventType, at: nowIso, splitId, inventoryDeducted: false, missingFields });
      return { applied: true, dedupKey, split: splitRec, inventoryDeducted: false };
    }

    // Separate verified nights vs unverified nights (Case 9!)
    const verifiedSources = nightSources.filter((ns) => ns.parentCode && ns.verified !== false && ns.roomsCount > 0 && ns.roomType && ns.isoDate);
    const unverifiedSources = nightSources.filter((ns) => !ns.parentCode || ns.verified === false);

    // Release any previous proposedPending if transitioning from PROPOSED
    if (existing && existing.status === QUY_OM_SPLIT_STATUSES.PROPOSED) {
      for (const ns of verifiedSources) {
        const nk = buildQuyOmNightKey({
          supplierCode: ns.supplierCode,
          batchId: ns.batchId,
          parentCode: ns.parentCode,
          roomKey: ns.roomType,
          isoDate: ns.isoDate
        });
        const rec = nk ? state.nights.get(nk) : null;
        if (rec) rec.proposedPending = Math.max(0, rec.proposedPending - ns.roomsCount);
      }
    }

    // Check if parent night pools exist yet (Case 14: child arrives BEFORE parent!)
    const resolvedTargets = verifiedSources.map((ns) => {
      const key = buildQuyOmNightKey({
        supplierCode: ns.supplierCode,
        batchId: ns.batchId,
        parentCode: ns.parentCode,
        roomKey: ns.roomType,
        isoDate: ns.isoDate
      });
      return { ns, key, rec: key ? state.nights.get(key) : null };
    });

    const missingParentPool = resolvedTargets.some((t) => !t.rec || t.rec.totalQuota === null);
    if (missingParentPool) {
      splitRec.status = QUY_OM_SPLIT_STATUSES.CONFIRMED;
      splitRec.inventoryDeducted = false;
      splitRec.deductedNightKeys = [];
      splitRec.linkStatus = 'ORPHAN_WAITING_PARENT';
      splitRec.milestones.ROOM_CONFIRMED = { status: 'DONE', at: nowIso, note: 'Đã xác nhận CODE con — chờ hồ sơ CODE cha để ghép tồn', eventKey: dedupKey };
      state.splits.set(splitId, splitRec);
      state.orphanSplitIds.add(splitId);
      state.seenEventKeys.add(dedupKey);
      state.events.push({ dedupKey, eventType, at: nowIso, splitId, linkStatus: 'ORPHAN_WAITING_PARENT' });
      return { applied: true, dedupKey, split: splitRec, waitingForParent: true };
    }

    // Atomic anti-oversell check across ALL verified nights (Case 13!)
    const oversellNight = resolvedTargets.find((t) => t.rec.available < t.ns.roomsCount);
    if (oversellNight) {
      return {
        applied: false,
        error: 'OVERSELL_PREVENTED',
        status: 409,
        nightKey: oversellNight.key,
        requested: oversellNight.ns.roomsCount,
        available: oversellNight.rec.available,
        message: `Không đủ tồn quỹ đêm ${oversellNight.ns.isoDate}: cần ${oversellNight.ns.roomsCount}, còn ${oversellNight.rec.available}.`
      };
    }

    // Atomic deduction
    splitRec.deductedNightKeys = [];
    for (const t of resolvedTargets) {
      t.rec.confirmedDeducted += t.ns.roomsCount;
      recomputeNightAvailability(t.rec);
      splitRec.deductedNightKeys.push({
        nightKey: t.key,
        roomsCount: t.ns.roomsCount,
        parentCode: t.ns.parentCode,
        isoDate: t.ns.isoDate
      });
    }
    splitRec.status = QUY_OM_SPLIT_STATUSES.CONFIRMED;
    splitRec.inventoryDeducted = true;
    splitRec.linkStatus = unverifiedSources.length > 0 ? 'PARTIAL_UNVERIFIED_SOURCE' : 'LINKED';
    splitRec.verifiedNightsCount = verifiedSources.length;
    splitRec.unverifiedNightsCount = unverifiedSources.length;
    splitRec.milestones.ROOM_CONFIRMED = { status: 'DONE', at: nowIso, note: 'NCC xác nhận & trừ tồn theo từng đêm', eventKey: dedupKey };

    state.splits.set(splitId, splitRec);
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, splitId, deductedNightKeys: splitRec.deductedNightKeys });
    return { applied: true, dedupKey, split: splitRec, inventoryDeducted: true };
  }

  // 5. Cancel Requested (PENDING_CANCEL_CONFIRMATION — NEVER prematurely releases stock!) — Cases 10 & 11
  if (eventType === QUY_OM_EVENT_TYPES.CANCEL_REQUESTED) {
    const splitId = cleanQuyOmDocId(String(rawEvent.splitId || rawEvent.childCode || ''), 64);
    const split = state.splits.get(splitId);
    if (!split) return { applied: false, error: 'SPLIT_NOT_FOUND', splitId };
    if (split.status === QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED) {
      return { applied: false, error: 'ALREADY_CANCELLED', splitId };
    }
    split.status = QUY_OM_SPLIT_STATUSES.PENDING_CANCEL_CONFIRMATION;
    split.cancelPendingWarning = 'Đang chờ NCC xác nhận hủy';
    split.updatedAt = nowIso;
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, splitId, stockReleased: false });
    return { applied: true, dedupKey, split, stockReleased: false };
  }

  // 6. Cancel Confirmed (CONFIRMED_CANCELLED — returns stock strictly to exact original parent & night!) — Cases 10 & 11
  if (eventType === QUY_OM_EVENT_TYPES.CANCEL_CONFIRMED) {
    const splitId = cleanQuyOmDocId(String(rawEvent.splitId || rawEvent.childCode || ''), 64);
    const split = state.splits.get(splitId);
    if (!split) return { applied: false, error: 'SPLIT_NOT_FOUND', splitId };
    if (split.status === QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED) {
      state.seenEventKeys.add(dedupKey);
      return { applied: false, duplicate: true, dedupKey, split };
    }
    const returnedNights = [];
    if (split.inventoryDeducted && Array.isArray(split.deductedNightKeys)) {
      for (const entry of split.deductedNightKeys) {
        const rec = state.nights.get(entry.nightKey);
        if (rec) {
          rec.confirmedDeducted = Math.max(0, rec.confirmedDeducted - entry.roomsCount);
          recomputeNightAvailability(rec);
          returnedNights.push({ nightKey: entry.nightKey, returnedRooms: entry.roomsCount, availableAfter: rec.available });
        }
      }
      split.inventoryDeducted = false;
    }
    split.status = QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED;
    split.cancelPendingWarning = null;
    split.updatedAt = nowIso;
    state.orphanSplitIds.delete(splitId);
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, splitId, returnedNights });
    return { applied: true, dedupKey, split, returnedNights };
  }

  // 7. Guest Name Updates (Optimistic lock, bumps roomingVersion, 0 inventory change!) — Cases 3, 15, 18, 19
  if (eventType === QUY_OM_EVENT_TYPES.GUEST_NAMES_UPDATED) {
    const splitId = cleanQuyOmDocId(String(rawEvent.splitId || rawEvent.childCode || ''), 64);
    const split = state.splits.get(splitId);
    if (!split) return { applied: false, error: 'SPLIT_NOT_FOUND', splitId };
    if (rawEvent.expectedVersion !== undefined && rawEvent.expectedVersion !== null && Number(rawEvent.expectedVersion) !== Number(split.roomingVersion)) {
      return {
        applied: false,
        conflict: true,
        status: 409,
        error: 'VERSION_CONFLICT',
        expectedVersion: Number(rawEvent.expectedVersion),
        currentVersion: Number(split.roomingVersion),
        message: `Xung đột phiên bản: dữ liệu đang ở v${split.roomingVersion}, yêu cầu gửi v${rawEvent.expectedVersion}. Vui lòng tải lại.`
      };
    }

    const beforeGuests = normalizeGuestSlots(split.guests || []);
    const beforePhysical = Array.isArray(split.physicalRooms) ? split.physicalRooms.map((p) => ({ ...p, guests: normalizeGuestSlots(p.guests || []) })) : [];
    const nextGuests = rawEvent.guests !== undefined ? normalizeGuestSlots(rawEvent.guests, Number(split.adults || 0)) : beforeGuests;
    const nextPhysical = Array.isArray(rawEvent.physicalRooms)
      ? rawEvent.physicalRooms.map((p, idx) => ({
          physicalRoomId: String(p.physicalRoomId || beforePhysical[idx]?.physicalRoomId || `PR${idx + 1}`),
          roomType: normalizeNullableText(p.roomType || beforePhysical[idx]?.roomType, 120),
          bedType: normalizeNullableText(p.bedType || beforePhysical[idx]?.bedType, 40),
          connectingGroupId: normalizeNullableText(p.connectingGroupId ?? beforePhysical[idx]?.connectingGroupId, 40),
          isConnecting: Boolean(p.isConnecting === true || p.connectingGroupId || beforePhysical[idx]?.connectingGroupId),
          guests: normalizeGuestSlots(p.guests || [])
        }))
      : beforePhysical;

    split.guests = nextGuests;
    split.physicalRooms = nextPhysical;
    split.roomingVersion = Number(split.roomingVersion || 1) + 1;
    split.updatedAt = nowIso;

    const auditEntry = {
      action: 'GUEST_NAMES_UPDATED',
      splitId,
      actorEmail: String(rawEvent.actorEmail || ''),
      fromVersion: split.roomingVersion - 1,
      toVersion: split.roomingVersion,
      beforeGuests,
      afterGuests: nextGuests,
      beforePhysical,
      afterPhysical: nextPhysical,
      at: nowIso
    };
    state.auditLog.push(auditEntry);
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, splitId, roomingVersion: split.roomingVersion });
    return { applied: true, dedupKey, split, auditEntry };
  }

  // 8. Guest Transfer across splits (Case 19)
  if (eventType === QUY_OM_EVENT_TYPES.GUEST_TRANSFERRED) {
    const fromSplit = state.splits.get(cleanQuyOmDocId(String(rawEvent.fromSplitId || ''), 64));
    const toSplit = state.splits.get(cleanQuyOmDocId(String(rawEvent.toSplitId || ''), 64));
    if (!fromSplit || !toSplit) return { applied: false, error: 'TRANSFER_SPLIT_NOT_FOUND' };
    if (rawEvent.expectedFromVersion !== undefined && Number(rawEvent.expectedFromVersion) !== Number(fromSplit.roomingVersion)) {
      return { applied: false, conflict: true, status: 409, error: 'VERSION_CONFLICT', currentVersion: fromSplit.roomingVersion };
    }
    const targetName = String(rawEvent.guestName || '').trim();
    const targetSlotId = String(rawEvent.guestSlotId || '').trim();
    const idx = fromSplit.guests.findIndex((g) => (targetSlotId && g.guestSlotId === targetSlotId) || (targetName && g.fullName === targetName));
    if (idx < 0) return { applied: false, error: 'GUEST_NOT_FOUND_IN_SOURCE' };
    const [moved] = fromSplit.guests.splice(idx, 1);
    toSplit.guests.push({ ...moved, transferredFrom: fromSplit.splitId });
    fromSplit.roomingVersion = Number(fromSplit.roomingVersion || 1) + 1;
    toSplit.roomingVersion = Number(toSplit.roomingVersion || 1) + 1;
    fromSplit.updatedAt = nowIso;
    toSplit.updatedAt = nowIso;

    const auditEntry = {
      action: 'GUEST_TRANSFERRED',
      fromSplitId: fromSplit.splitId,
      toSplitId: toSplit.splitId,
      guest: moved,
      actorEmail: String(rawEvent.actorEmail || ''),
      at: nowIso
    };
    state.auditLog.push(auditEntry);
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, fromSplitId: fromSplit.splitId, toSplitId: toSplit.splitId });
    return { applied: true, dedupKey, fromSplit, toSplit, auditEntry };
  }

  // 9. Milestones & 3-layer code linkage (Cases 2, 5, 7)
  if (
    eventType === QUY_OM_EVENT_TYPES.GUEST_LIST_SENT
    || eventType === QUY_OM_EVENT_TYPES.GUEST_LIST_RECEIVED
    || eventType === QUY_OM_EVENT_TYPES.INTERNAL_CODE_LINKED
    || eventType === QUY_OM_EVENT_TYPES.UNC_PAYMENT_SENT
    || eventType === QUY_OM_EVENT_TYPES.PAYMENT_NOT_RECEIVED
    || eventType === QUY_OM_EVENT_TYPES.PAYMENT_CONFIRMED
    || eventType === QUY_OM_EVENT_TYPES.VAT_NOTE_FORWARD
  ) {
    const splitId = cleanQuyOmDocId(String(rawEvent.splitId || rawEvent.childCode || ''), 64);
    const split = state.splits.get(splitId);
    if (!split) return { applied: false, error: 'SPLIT_NOT_FOUND', splitId };

    if (eventType === QUY_OM_EVENT_TYPES.GUEST_LIST_SENT) {
      split.milestones.LIST_SENT = { status: 'DONE', at: nowIso, note: rawEvent.note || 'Sales đã gửi danh sách khách', eventKey: dedupKey };
      if (Array.isArray(rawEvent.guests)) {
        split.guests = normalizeGuestSlots(rawEvent.guests, Number(split.adults || 0));
      }
    } else if (eventType === QUY_OM_EVENT_TYPES.GUEST_LIST_RECEIVED) {
      split.milestones.LIST_RECEIVED = { status: 'DONE', at: nowIso, note: rawEvent.note || 'NCC xác nhận đã nhận danh sách & bố trí phòng', eventKey: dedupKey };
    } else if (eventType === QUY_OM_EVENT_TYPES.INTERNAL_CODE_LINKED) {
      split.internalOrderCode = normalizeNullableText(rawEvent.internalOrderCode, 40)?.toUpperCase() || split.internalOrderCode;
    } else if (eventType === QUY_OM_EVENT_TYPES.UNC_PAYMENT_SENT) {
      const uncRef = normalizeNullableText(rawEvent.uncRef || rawEvent.financialTxCode, 64) || dedupKey;
      if (!split.payment.uncRefs.includes(uncRef)) {
        split.payment.uncRefs.push(uncRef);
        const amt = normalizeNullableAmountVnd(rawEvent.amountVnd);
        if (amt !== null) split.payment.paidAmountVnd = Number(split.payment.paidAmountVnd || 0) + amt;
        split.financialTxCode = uncRef;
      }
      if (rawEvent.hasVat === true) split.payment.hasVat = true;
      if (split.milestones.PAYMENT_CONFIRMED.status === 'PENDING') {
        split.milestones.PAYMENT_CONFIRMED = { status: 'IN_PROGRESS', at: nowIso, note: 'Đã gửi UNC — chờ NCC xác nhận nhận tiền', eventKey: dedupKey };
      }
    } else if (eventType === QUY_OM_EVENT_TYPES.PAYMENT_NOT_RECEIVED) {
      split.milestones.PAYMENT_CONFIRMED = { status: 'NOT_RECEIVED', at: nowIso, note: rawEvent.note || 'NCC báo chưa nhận được tiền', eventKey: dedupKey };
    } else if (eventType === QUY_OM_EVENT_TYPES.PAYMENT_CONFIRMED) {
      split.milestones.PAYMENT_CONFIRMED = { status: 'DONE', at: nowIso, note: rawEvent.note || 'NCC xác nhận đã nhận tiền', eventKey: dedupKey };
    } else if (eventType === QUY_OM_EVENT_TYPES.VAT_NOTE_FORWARD) {
      if (rawEvent.hasVat === true) split.payment.hasVat = true;
      // Forwarded email repeating an already-recorded UNC MUST NOT double-count payment!
      const uncRef = normalizeNullableText(rawEvent.uncRef, 64);
      if (uncRef && !split.payment.uncRefs.includes(uncRef)) {
        split.payment.uncRefs.push(uncRef);
      }
    }

    split.updatedAt = nowIso;
    state.seenEventKeys.add(dedupKey);
    state.events.push({ dedupKey, eventType, at: nowIso, splitId });
    return { applied: true, dedupKey, split };
  }

  return { applied: false, error: 'UNSUPPORTED_EVENT_TYPE', eventType };
}

/**
 * Replay an arbitrary sequence of Quy Om events from a fresh state and return canonical snapshot.
 */
export function replayQuyOmEvents(events = [], opts = {}) {
  const state = createQuyOmLedgerState(opts);
  const results = [];
  for (const ev of (Array.isArray(events) ? events : [])) {
    results.push(applyQuyOmEvent(state, ev));
  }
  const nightSummary = {};
  for (const key of Array.from(state.nights.keys()).sort()) {
    const n = state.nights.get(key);
    nightSummary[key] = {
      totalQuota: n.totalQuota,
      confirmedDeducted: n.confirmedDeducted,
      available: n.available,
      proposedPending: n.proposedPending,
      parentCancelled: n.parentCancelled
    };
  }
  return {
    state,
    results,
    nightSummary,
    appliedEventCount: state.events.length,
    duplicateEventsIgnored: state.duplicateEventsIgnored,
    orphanCount: state.orphanSplitIds.size
  };
}
