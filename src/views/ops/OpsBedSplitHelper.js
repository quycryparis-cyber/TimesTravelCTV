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
