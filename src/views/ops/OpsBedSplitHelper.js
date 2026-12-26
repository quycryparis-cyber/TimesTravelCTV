/**
 * Times Travel CTV v6.10.4 — OpsBedSplitHelper (src/views/ops/OpsBedSplitHelper.js)
 * Pure lazy Ops sidecar for room bed-split visibility and reconciliation (T24-M03 [3.1 A]).
 * - Zero DOM dependencies, zero Emoji, zero external CDN.
 * - Scoped by bedSplitGroupId so multi-category orders (e.g. 1 Deluxe + 1 Suite) stay intact.
 */

let bedSplitGroupSeq = 0;

/**
 * Show "+ Thêm loại giường" ONLY when roomsCount is a safe integer >= 2.
 * @param {unknown} roomsCount
 * @returns {boolean}
 */
export function canShowAddBedButton(roomsCount) {
  if (roomsCount === null || roomsCount === undefined || typeof roomsCount === 'boolean') {
    return false;
  }
  if (typeof roomsCount === 'string' && !/^\s*\d+\s*$/.test(roomsCount)) {
    return false;
  }
  const n = Number(roomsCount);
  return Number.isSafeInteger(n) && n >= 2;
}

/**
 * Generate a unique identifier for a split bed group of the same room category.
 * @returns {string}
 */
export function createBedSplitGroupId() {
  bedSplitGroupSeq += 1;
  return `bsg_${Date.now().toString(36)}_${bedSplitGroupSeq}`;
}

/**
 * Toggle opposite bed type for newly split bed rows.
 * @param {string} bedType
 * @returns {'Double' | 'Twin'}
 */
export function getOppositeBedType(bedType) {
  return String(bedType || '').trim().toLowerCase() === 'twin' ? 'Double' : 'Twin';
}

function normalizeValidLineQty(line) {
  if (!line || line.qtyInvalid === true) return 0;
  const n = Number(line.qty);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function cloneLineWithQty(line, nextQty, { clearGroup = false } = {}) {
  const next = { ...line, qty: nextQty };
  if (Object.prototype.hasOwnProperty.call(line, 'qtyRaw')) {
    next.qtyRaw = String(nextQty);
  }
  if (Object.prototype.hasOwnProperty.call(line, 'qtyInvalid')) {
    next.qtyInvalid = false;
  }
  if (Object.prototype.hasOwnProperty.call(line, 'qtyError')) {
    next.qtyError = '';
  }
  if (clearGroup && Object.prototype.hasOwnProperty.call(line, 'bedSplitGroupId')) {
    next.bedSplitGroupId = '';
  }
  return next;
}

/**
 * Locate indices belonging to a bedSplitGroupId (or all indices when groupId is empty/null).
 * @param {Array<object>} roomLines
 * @param {string|null} [groupId=null]
 * @returns {number[]}
 */
export function getBedSplitGroupIndices(roomLines, groupId = null) {
  if (!Array.isArray(roomLines) || !roomLines.length) return [];
  const gid = groupId ? String(groupId).trim() : '';
  const indices = [];
  for (let i = 0; i < roomLines.length; i += 1) {
    const ln = roomLines[i];
    if (!ln) continue;
    if (!gid || String(ln.bedSplitGroupId || '').trim() === gid) {
      indices.push(i);
    }
  }
  return indices;
}

/**
 * Sum valid room counts across a bed-split group (or all room lines when groupId is omitted).
 * @param {Array<object>} roomLines
 * @param {string|null} [groupId=null]
 * @returns {number}
 */
export function sumBedSplitGroupRooms(roomLines, groupId = null) {
  const indices = getBedSplitGroupIndices(roomLines, groupId);
  let sum = 0;
  for (const idx of indices) {
    sum += normalizeValidLineQty(roomLines[idx]);
  }
  return sum;
}

/**
 * Reconcile bed-split lines when total room count is reduced.
 * - Pure function: never mutates input array or line objects.
 * - Only touches lines belonging to `groupId` (when provided); preserves all other room categories 100%.
 * - When targetRooms === 1: collapses the group to its first line (qty = 1, keeping first line bedType, removing extra rows).
 * - When targetRooms >= 2 and group sum > targetRooms: deducts excess from the LAST line of the group backwards (deleting rows whose qty hits 0).
 * - Never adds rooms or extra beds beyond existing user selection.
 *
 * @param {Array<object>} roomLines
 * @param {number|string} targetRooms
 * @param {{ groupId?: string|null }} [options]
 * @returns {{ lines: Array<object>, adjusted: boolean, collapsedToSingle: boolean, message: string }}
 */
export function reconcileBedSplitLines(roomLines, targetRooms, { groupId = null } = {}) {
  if (!Array.isArray(roomLines) || roomLines.length === 0) {
    return { lines: [], adjusted: false, collapsedToSingle: false, message: '' };
  }
  if (targetRooms === null || targetRooms === undefined || typeof targetRooms === 'boolean') {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }
  const target = Number(targetRooms);
  if (!Number.isSafeInteger(target) || target < 1) {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }

  const groupIndices = getBedSplitGroupIndices(roomLines, groupId);
  if (groupIndices.length === 0) {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }

  let groupTotal = 0;
  for (const idx of groupIndices) {
    groupTotal += normalizeValidLineQty(roomLines[idx]);
  }

  // Case 1: Collapse group down to 1 single room keeping first line's bedType
  if (target === 1) {
    if (groupIndices.length === 1 && groupTotal === 1) {
      return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
    }
    const firstIdx = groupIndices[0];
    const dropSet = new Set(groupIndices.slice(1));
    const nextLines = [];
    for (let i = 0; i < roomLines.length; i += 1) {
      if (dropSet.has(i)) continue;
      if (i === firstIdx) {
        nextLines.push(cloneLineWithQty(roomLines[i], 1, { clearGroup: true }));
      } else {
        nextLines.push(roomLines[i]);
      }
    }
    return {
      lines: nextLines,
      adjusted: true,
      collapsedToSingle: true,
      message: 'Đã gộp về 1 phòng'
    };
  }

  // Case 2: target >= 2 — only reduce if groupTotal exceeds target
  if (groupTotal <= target) {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }

  let excess = groupTotal - target;
  const updatedByIdx = new Map();
  const dropSet = new Set();

  for (let k = groupIndices.length - 1; k >= 0 && excess > 0; k -= 1) {
    const idx = groupIndices[k];
    const curQty = normalizeValidLineQty(roomLines[idx]);
    if (curQty <= 0) {
      dropSet.add(idx);
      continue;
    }
    if (curQty <= excess) {
      dropSet.add(idx);
      excess -= curQty;
    } else {
      updatedByIdx.set(idx, cloneLineWithQty(roomLines[idx], curQty - excess));
      excess = 0;
    }
  }

  const nextLines = [];
  for (let i = 0; i < roomLines.length; i += 1) {
    if (dropSet.has(i)) continue;
    nextLines.push(updatedByIdx.has(i) ? updatedByIdx.get(i) : roomLines[i]);
  }

  return {
    lines: nextLines,
    adjusted: true,
    collapsedToSingle: false,
    message: `Đã cập nhật phân bổ giường khớp ${target} phòng`
  };
}

/**
 * Adjust total room count for an active split group (supports both decrease via reconcileBedSplitLines
 * and increase by adding delta to the first line of the group without fabricating extra beds/rows).
 *
 * @param {Array<object>} roomLines
 * @param {number|string} targetRooms
 * @param {{ groupId?: string|null }} [options]
 * @returns {{ lines: Array<object>, adjusted: boolean, collapsedToSingle: boolean, message: string }}
 */
export function adjustBedSplitGroupTotal(roomLines, targetRooms, { groupId = null } = {}) {
  if (!Array.isArray(roomLines) || roomLines.length === 0) {
    return { lines: [], adjusted: false, collapsedToSingle: false, message: '' };
  }
  if (targetRooms === null || targetRooms === undefined || typeof targetRooms === 'boolean') {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }
  const target = Number(targetRooms);
  if (!Number.isSafeInteger(target) || target < 1) {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }

  const groupIndices = getBedSplitGroupIndices(roomLines, groupId);
  if (groupIndices.length === 0) {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }

  const groupTotal = sumBedSplitGroupRooms(roomLines, groupId);
  if (target === 1 || target < groupTotal) {
    return reconcileBedSplitLines(roomLines, target, { groupId });
  }
  if (target === groupTotal) {
    return { lines: roomLines.slice(), adjusted: false, collapsedToSingle: false, message: '' };
  }

  const delta = target - groupTotal;
  const firstIdx = groupIndices[0];
  const firstQty = normalizeValidLineQty(roomLines[firstIdx]);
  const nextLines = roomLines.map((ln, idx) => (
    idx === firstIdx ? cloneLineWithQty(ln, firstQty + delta) : ln
  ));
  return {
    lines: nextLines,
    adjusted: true,
    collapsedToSingle: false,
    message: ''
  };
}

/**
 * v6.10.6 (T25-M03 [3.1 A]) — Nested bedConfigs helpers (1 category block = N sub-rows).
 * Strictly additive: legacy roomLines without bedConfigs continue working identically.
 */

export function normalizeBedConfigRow(cfg = {}, fallbackBedType = 'Double') {
  const rawQty = Number(cfg?.qty ?? cfg?.rooms ?? 1);
  const qty = Number.isSafeInteger(rawQty) && rawQty >= 1 ? rawQty : 1;
  const rawBed = String(cfg?.bedType ?? fallbackBedType ?? 'Double').trim();
  const low = rawBed.toLowerCase();
  let bedType = rawBed || 'Double';
  if (low === 'twin' || low === 'twn') bedType = 'Twin';
  else if (low === 'double' || low === 'dbl' || low === 'king' || low === 'queen') {
    bedType = low === 'double' || low === 'dbl' ? 'Double' : rawBed;
  }
  const extraBed = cfg?.extraBed === true
    || String(cfg?.extraBed || '').trim().toLowerCase() === 'yes'
    || String(cfg?.extraBed || '').trim().toLowerCase() === 'có'
    || String(cfg?.extraBed || '').trim().toLowerCase() === 'co'
    || Number(cfg?.extraBedCount || 0) > 0;
  return { qty, bedType, extraBed };
}

export function normalizeBedConfigsForRoomLine(line = {}) {
  const safeTotal = Math.max(1, normalizeValidLineQty(line) || 1);
  if (Array.isArray(line?.bedConfigs) && line.bedConfigs.length > 0) {
    return line.bedConfigs
      .filter((c) => c && typeof c === 'object')
      .map((c) => normalizeBedConfigRow(c, line?.bedType || 'Double'));
  }
  return [
    normalizeBedConfigRow({
      qty: safeTotal,
      bedType: line?.bedType || 'Double',
      extraBed: Boolean(line?.extraBed || Number(line?.extraBedCount || 0) > 0)
    })
  ];
}

export function collapseLegacyFlatRoomLinesToCategoryBlocks(roomLines = []) {
  if (!Array.isArray(roomLines) || !roomLines.length) return [];
  const out = [];
  const groupIdxById = new Map();
  for (const rawLine of roomLines) {
    if (!rawLine || typeof rawLine !== 'object') continue;
    const gid = String(rawLine.bedSplitGroupId || '').trim();
    if (gid && groupIdxById.has(gid)) {
      const targetIdx = groupIdxById.get(gid);
      const host = out[targetIdx];
      const existingConfigs = normalizeBedConfigsForRoomLine(host);
      const addedConfigs = normalizeBedConfigsForRoomLine(rawLine);
      const mergedConfigs = [...existingConfigs, ...addedConfigs];
      const nextTotal = mergedConfigs.reduce((acc, c) => acc + (Number(c.qty) || 0), 0);
      out[targetIdx] = cloneLineWithQty(
        {
          ...host,
          bedConfigs: mergedConfigs,
          bedType: mergedConfigs[0]?.bedType || host.bedType || 'Double',
          extraBed: mergedConfigs.some((c) => c.extraBed === true)
        },
        nextTotal
      );
      continue;
    }
    const configs = normalizeBedConfigsForRoomLine(rawLine);
    const totalQty = normalizeValidLineQty(rawLine) || configs.reduce((acc, c) => acc + c.qty, 0) || 1;
    const normalizedBlock = {
      ...rawLine,
      qty: totalQty,
      bedConfigs: configs,
      bedType: configs[0]?.bedType || rawLine.bedType || 'Double',
      extraBed: configs.some((c) => c.extraBed === true)
    };
    if (Object.prototype.hasOwnProperty.call(rawLine, 'qtyRaw')) {
      normalizedBlock.qtyRaw = String(totalQty);
    }
    if (gid) groupIdxById.set(gid, out.length);
    out.push(normalizedBlock);
  }
  return out;
}

export function canAddBedConfigRow(line = {}) {
  if (!line || line.qtyInvalid === true) return false;
  const total = normalizeValidLineQty(line);
  if (!canShowAddBedButton(total)) return false;
  const configs = normalizeBedConfigsForRoomLine(line);
  return configs.length < total;
}

export function addBedConfigRowToLine(line = {}) {
  const total = normalizeValidLineQty(line);
  if (!canShowAddBedButton(total)) return line;
  const configs = normalizeBedConfigsForRoomLine(line).map((c) => ({ ...c }));
  if (configs.length >= total) return line;
  const donorIdx = configs.findIndex((c) => c.qty >= 2);
  if (donorIdx < 0) return line;
  configs[donorIdx] = { ...configs[donorIdx], qty: configs[donorIdx].qty - 1 };
  const lastBed = configs[configs.length - 1]?.bedType || 'Double';
  configs.push({
    qty: 1,
    bedType: getOppositeBedType(lastBed),
    extraBed: false
  });
  return {
    ...line,
    qty: total,
    bedConfigs: configs,
    bedType: configs[0]?.bedType || line.bedType || 'Double',
    extraBed: configs.some((c) => c.extraBed === true)
  };
}

export function removeBedConfigRowFromLine(line = {}, removeIndex = -1) {
  const configs = normalizeBedConfigsForRoomLine(line).map((c) => ({ ...c }));
  if (configs.length <= 1 || removeIndex < 0 || removeIndex >= configs.length) {
    return line;
  }
  const [removed] = configs.splice(removeIndex, 1);
  const reclaimed = Math.max(0, Number(removed?.qty) || 0);
  const targetTotal = Math.max(1, normalizeValidLineQty(line) || configs.reduce((a, c) => a + c.qty, 0) + reclaimed);
  configs[0] = { ...configs[0], qty: configs[0].qty + reclaimed };
  return {
    ...line,
    qty: targetTotal,
    bedConfigs: configs,
    bedType: configs[0]?.bedType || line.bedType || 'Double',
    extraBed: configs.some((c) => c.extraBed === true)
  };
}

export function reconcileBedConfigsToTotalRooms(line = {}, nextTotalRooms) {
  if (!line || typeof line !== 'object') {
    return { line, adjusted: false, collapsedToSingle: false, message: '' };
  }
  if (nextTotalRooms === null || nextTotalRooms === undefined || typeof nextTotalRooms === 'boolean') {
    return { line, adjusted: false, collapsedToSingle: false, message: '' };
  }
  const target = Number(nextTotalRooms);
  if (!Number.isSafeInteger(target) || target < 1) {
    return { line, adjusted: false, collapsedToSingle: false, message: '' };
  }
  const configs = normalizeBedConfigsForRoomLine(line).map((c) => ({ ...c }));
  const sum = configs.reduce((acc, c) => acc + c.qty, 0);

  if (target === 1) {
    const hadMultiple = configs.length > 1 || sum !== 1;
    const single = [{
      qty: 1,
      bedType: configs[0]?.bedType || line.bedType || 'Double',
      extraBed: Boolean(configs[0]?.extraBed)
    }];
    const nextLine = cloneLineWithQty(
      { ...line, bedConfigs: single, bedType: single[0].bedType, extraBed: single[0].extraBed },
      1,
      { clearGroup: true }
    );
    return {
      line: nextLine,
      adjusted: hadMultiple,
      collapsedToSingle: hadMultiple,
      message: hadMultiple ? 'Đã gộp cấu hình giường về 1 phòng' : ''
    };
  }

  if (target === sum) {
    const nextLine = cloneLineWithQty({ ...line, bedConfigs: configs }, target);
    return { line: nextLine, adjusted: false, collapsedToSingle: false, message: '' };
  }

  if (target > sum) {
    const delta = target - sum;
    configs[0] = { ...configs[0], qty: configs[0].qty + delta };
    const nextLine = cloneLineWithQty(
      {
        ...line,
        bedConfigs: configs,
        bedType: configs[0].bedType,
        extraBed: configs.some((c) => c.extraBed === true)
      },
      target
    );
    return { line: nextLine, adjusted: true, collapsedToSingle: false, message: '' };
  }

  let excess = sum - target;
  for (let i = configs.length - 1; i >= 0 && excess > 0; i -= 1) {
    if (configs[i].qty <= excess) {
      excess -= configs[i].qty;
      configs.splice(i, 1);
    } else {
      configs[i] = { ...configs[i], qty: configs[i].qty - excess };
      excess = 0;
    }
  }
  if (!configs.length) {
    configs.push({ qty: target, bedType: line.bedType || 'Double', extraBed: false });
  }
  const nextLine = cloneLineWithQty(
    {
      ...line,
      bedConfigs: configs,
      bedType: configs[0].bedType,
      extraBed: configs.some((c) => c.extraBed === true)
    },
    target
  );
  return {
    line: nextLine,
    adjusted: true,
    collapsedToSingle: false,
    message: `Đã điều chỉnh cấu hình giường khớp ${target} phòng`
  };
}

export function validateBedConfigsSum(line = {}) {
  const totalRooms = normalizeValidLineQty(line);
  if (totalRooms < 1) {
    return {
      ok: false,
      totalRooms: 0,
      allocatedRooms: 0,
      diff: 0,
      error: 'Tổng số phòng phải tối thiểu là 1'
    };
  }
  const configs = Array.isArray(line?.bedConfigs) && line.bedConfigs.length > 0
    ? line.bedConfigs
    : normalizeBedConfigsForRoomLine(line);
  let allocatedRooms = 0;
  for (const c of configs) {
    const q = Number(c?.qty);
    if (!Number.isSafeInteger(q) || q < 1) {
      return {
        ok: false,
        totalRooms,
        allocatedRooms,
        diff: totalRooms - allocatedRooms,
        error: 'Số phòng ở mỗi dòng giường phải >= 1'
      };
    }
    allocatedRooms += q;
  }
  if (allocatedRooms > totalRooms) {
    return {
      ok: false,
      totalRooms,
      allocatedRooms,
      diff: totalRooms - allocatedRooms,
      error: `Tổng phân bổ giường (${allocatedRooms}) vượt tổng số phòng (${totalRooms})`
    };
  }
  if (allocatedRooms < totalRooms) {
    return {
      ok: false,
      totalRooms,
      allocatedRooms,
      diff: totalRooms - allocatedRooms,
      error: `Chưa phân bổ đủ giường (${allocatedRooms}/${totalRooms} phòng)`
    };
  }
  return { ok: true, totalRooms, allocatedRooms, diff: 0, error: '' };
}

export function formatBedConfigsSummaryVi(line = {}) {
  const configs = normalizeBedConfigsForRoomLine(line);
  if (!configs.length) return '';
  return configs
    .map((c) => `${c.qty} ${c.bedType}${c.extraBed ? ' (có giường phụ)' : ''}`)
    .join(' + ');
}
