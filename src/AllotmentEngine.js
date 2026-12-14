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
