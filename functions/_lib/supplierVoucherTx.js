/**
 * Times Travel CTV v6.11.9 (T28-M06 — Batch 2 Wave 0)
 * Pure atomic Firestore Transaction helpers for Supplier Vouchers & Supplier Catalog RBAC.
 *
 * Guarantees:
 * - Zero race conditions when 2 Sales pick the same supplier voucher concurrently (409 SUPPLIER_VOUCHER_CONFLICT).
 * - Shares the exact Firestore transaction (`tx`) of `ops-orders.js` (0 new Firestore collections).
 * - Preserves leading zeros in voucher codes verbatim.
 * - Never inflates order receivable (`addsToReceivable: false`) and never double-debits bank (`createsBankStatement: false`).
 * - Cancelling an order atomically transitions attached vouchers to `CANCELLED_PENDING_REFUND_REVIEW`
 *   ("Đơn đã hủy – Chờ kiểm tra hoàn kho") instead of auto-restoring them to stock.
 * - Only Founder / Phòng Sản phẩm / Kế toán can review cancelled vouchers (restore or forfeit).
 * - Only Founder / Phòng Sản phẩm can create/edit/delete suppliers and supplier sub-products.
 */

import {
  OPS_COLLECTIONS,
  SUPPLIER_VOUCHER_STATUSES,
  SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
  SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL,
  SUPPLIER_VOUCHER_HOLD_TTL_MS,
  PAYMENT_DISBURSEMENT_METHODS,
  cleanOpsDocId,
  sanitizeOpsText,
  normalizeSupplierVoucherCode,
  buildSupplierVoucherKey,
  formatSupplierVoucherDisplay,
  canAutoReleaseSupplierVoucher,
  buildSupplierVoucherEmailLine
} from './opsSchema.js';
import {
  fsDocName,
  appendOpsAuditInTx,
  isPilotPersonaReadOnly
} from './opsFirestore.js';

export const SUPPLIER_CATALOG_ALLOWED_ROLES = Object.freeze([
  'super_admin',
  'admin',
  'founder',
  'director',
  'agm',
  'product',
  'ops_product'
]);

export const SUPPLIER_VOUCHER_REFUND_REVIEW_ROLES = Object.freeze([
  ...SUPPLIER_CATALOG_ALLOWED_ROLES,
  'accountant',
  'ketoan',
  'chief_accountant'
]);

/**
 * [6.1] ONLY Founder/Admin & Phòng Sản phẩm can create/edit/delete NCC and NCC sub-products.
 * Explicitly blocks Sales, Accountant, Operator, CTV, and read-only personas.
 */
export function canActorManageSupplierCatalog(actor) {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'collaborator') return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isAdmin === true
    || actor.isProduct === true
    || SUPPLIER_CATALOG_ALLOWED_ROLES.includes(role)
  );
}

/**
 * [6.2] ONLY Founder/Admin, Phòng Sản phẩm, or Kế toán can restore/forfeit cancelled supplier vouchers.
 * Explicitly blocks Sales, Operator, CTV, and read-only personas.
 */
export function canActorReviewSupplierVoucherRefund(actor) {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  if (canActorManageSupplierCatalog(actor)) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'collaborator') return false;
  return Boolean(
    actor.isAccountant === true
    || SUPPLIER_VOUCHER_REFUND_REVIEW_ROLES.includes(role)
  );
}

/**
 * Normalizes a list of attached supplier vouchers into unique `{ voucherKey, voucherCode, supplierCode }` records.
 */
export function normalizeAttachedSupplierVoucherList(rawVouchers = [], fallbackSupplierCode = '') {
  const arr = Array.isArray(rawVouchers) ? rawVouchers : [];
  const cleanFallbackSup = cleanOpsDocId(String(fallbackSupplierCode || '').trim().toUpperCase(), 48).toUpperCase();
  const seen = new Set();
  const out = [];

  for (const entry of arr) {
    if (!entry) continue;
    let voucherKey = '';
    let voucherCode = '';
    let supplierCode = cleanFallbackSup;
    let conditionNote = '';

    if (typeof entry === 'string') {
      const s = entry.trim();
      if (s.startsWith('SVCH__')) {
        voucherKey = cleanOpsDocId(s, 128);
        const parts = s.split('__');
        if (parts.length >= 3) {
          supplierCode = cleanOpsDocId(parts[1].toUpperCase(), 48).toUpperCase() || supplierCode;
          voucherCode = normalizeSupplierVoucherCode(parts.slice(2).join('__'));
        }
      } else {
        voucherCode = normalizeSupplierVoucherCode(s);
        if (supplierCode && voucherCode) {
          voucherKey = buildSupplierVoucherKey(supplierCode, voucherCode);
        }
      }
    } else if (typeof entry === 'object') {
      supplierCode = cleanOpsDocId(
        String(entry.supplierCode || entry.supplierId || cleanFallbackSup || '').trim().toUpperCase(),
        48
      ).toUpperCase();
      voucherCode = normalizeSupplierVoucherCode(entry.voucherCode ?? entry.code ?? '');
      voucherKey = cleanOpsDocId(
        String(entry.voucherKey || (supplierCode && voucherCode ? buildSupplierVoucherKey(supplierCode, voucherCode) : '')),
        128
      );
      conditionNote = sanitizeOpsText(entry.conditionNote || entry.note || '', 240);
    }

    if (!voucherKey || seen.has(voucherKey)) continue;
    seen.add(voucherKey);
    out.push({
      voucherKey,
      voucherCode,
      supplierCode,
      conditionNote
    });
  }

  return out;
}

/**
 * Atomically attaches (holds) supplier vouchers to an order item inside the caller's Firestore transaction.
 * Releases any previously held (unissued) vouchers removed from this item.
 * Throws HTTP 409 SUPPLIER_VOUCHER_CONFLICT on any concurrent double-pick.
 */
export async function attachSupplierVouchersInTx(tx, env, {
  orderCode = '',
  itemId = '',
  supplierCode = '',
  vouchers = [],
  prevVouchers = [],
  actor = {},
  dataEnv = 'pilot',
  nowMs = Date.now(),
  nowIso = new Date(nowMs).toISOString()
} = {}) {
  const cleanOrderCode = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  const cleanItemId = cleanOpsDocId(String(itemId || ''), 64);
  const cleanSupplierCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 48).toUpperCase();

  const nextList = normalizeAttachedSupplierVoucherList(vouchers, cleanSupplierCode);
  const prevList = normalizeAttachedSupplierVoucherList(prevVouchers, cleanSupplierCode);
  const nextKeys = new Set(nextList.map((v) => v.voucherKey));
  const removedList = prevList.filter((v) => !nextKeys.has(v.voucherKey));

  if (nextList.length === 0 && removedList.length === 0) {
    return {
      attachedVouchers: [],
      voucherKeys: [],
      voucherCodes: [],
      releasedVoucherKeys: [],
      voucherEmailLine: '',
      disbursementMethod: '',
      createsBankStatement: false,
      addsToReceivable: false
    };
  }

  const allKeys = Array.from(new Set([
    ...nextList.map((v) => v.voucherKey),
    ...removedList.map((v) => v.voucherKey)
  ]));

  const docNames = [];
  for (const vk of allKeys) {
    docNames.push(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk));
    docNames.push(fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, cleanOpsDocId(`SVHOLD__${vk}`, 140)));
  }

  const snapMap = await tx.batchGet(docNames);
  const envSafe = dataEnv === 'live' ? 'live' : 'pilot';
  const holdExpiresAtMs = nowMs + SUPPLIER_VOUCHER_HOLD_TTL_MS;
  const holdExpiresAt = new Date(holdExpiresAtMs).toISOString();

  // 1. Validate & hold every requested voucher atomically
  const attachedVouchers = [];
  for (const req of nextList) {
    const vk = req.voucherKey;
    const vDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk);
    const holdDocId = cleanOpsDocId(`SVHOLD__${vk}`, 140);
    const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);

    const vSnap = snapMap.get(vDocName);
    if (!vSnap?.exists || !vSnap.data) {
      throw Object.assign(
        new Error(`Không tìm thấy mã Voucher NCC (${req.voucherCode || vk}) trong kho.`),
        { status: 404, code: 'SUPPLIER_VOUCHER_NOT_FOUND', payload: { voucherKey: vk } }
      );
    }

    const vData = { ...vSnap.data, voucherKey: vSnap.data.voucherKey || vk };
    const holdSnap = snapMap.get(holdDocName);
    const holdData = holdSnap?.exists && holdSnap.data ? holdSnap.data : null;

    const vSupplierCode = cleanOpsDocId(String(vData.supplierCode || vData.supplierId || '').trim().toUpperCase(), 48).toUpperCase();
    if (cleanSupplierCode && vSupplierCode && vSupplierCode !== cleanSupplierCode) {
      throw Object.assign(
        new Error(`Voucher ${vData.voucherCode || vk} thuộc NCC ${vSupplierCode}, không khớp NCC đang chọn (${cleanSupplierCode}).`),
        { status: 400, code: 'SUPPLIER_VOUCHER_SUPPLIER_MISMATCH', payload: { voucherKey: vk, expected: cleanSupplierCode, actual: vSupplierCode } }
      );
    }

    const rawStatus = String(vData.status || SUPPLIER_VOUCHER_STATUSES.AVAILABLE).trim().toUpperCase();
    const existingIssuedOrder = String(vData.issuedToOrderCode || '').trim().toUpperCase();
    const existingHeldOrder = String(vData.heldByOrderCode || holdData?.orderCode || '').trim().toUpperCase();

    // Already attached to THIS SAME order -> idempotent keep
    const alreadyOwnedBySameOrder = Boolean(
      cleanOrderCode
      && (existingIssuedOrder === cleanOrderCode || (rawStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H && existingHeldOrder === cleanOrderCode))
    );

    if (!alreadyOwnedBySameOrder) {
      if (
        rawStatus === SUPPLIER_VOUCHER_STATUSES.ISSUED
        || rawStatus === SUPPLIER_VOUCHER_STATUSES.USED
        || Boolean(existingIssuedOrder)
        || Boolean(vData.sentToSupplierAt)
      ) {
        throw Object.assign(
          new Error(`Mã Voucher ${vData.voucherCode || vk} đã được cấp/sử dụng cho đơn khác (${existingIssuedOrder || 'N/A'}).`),
          { status: 409, code: 'SUPPLIER_VOUCHER_CONFLICT', payload: { voucherKey: vk, status: rawStatus, issuedToOrderCode: existingIssuedOrder } }
        );
      }

      if (
        rawStatus === SUPPLIER_VOUCHER_STATUSES.EXPIRED
        || rawStatus === SUPPLIER_VOUCHER_STATUSES.CANCELLED
        || rawStatus === SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS
      ) {
        throw Object.assign(
          new Error(`Mã Voucher ${vData.voucherCode || vk} không ở trạng thái khả dụng (${rawStatus}).`),
          { status: 409, code: 'SUPPLIER_VOUCHER_CONFLICT', payload: { voucherKey: vk, status: rawStatus } }
        );
      }

      if (
        (rawStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H || (holdData && String(holdData.status || '').toUpperCase() === 'ACTIVE'))
        && existingHeldOrder
        && existingHeldOrder !== cleanOrderCode
      ) {
        const mergedForExpiry = {
          ...vData,
          status: SUPPLIER_VOUCHER_STATUSES.HELD_24H,
          holdExpiresAtMs: Number(vData.holdExpiresAtMs || holdData?.holdExpiresAtMs || 0),
          holdExpiresAt: vData.holdExpiresAt || holdData?.holdExpiresAt || ''
        };
        if (!canAutoReleaseSupplierVoucher(mergedForExpiry, nowMs)) {
          throw Object.assign(
            new Error(`Mã Voucher ${vData.voucherCode || vk} đang được giữ cho đơn khác (${existingHeldOrder}). Vui lòng chọn mã khác.`),
            { status: 409, code: 'SUPPLIER_VOUCHER_CONFLICT', payload: { voucherKey: vk, heldByOrderCode: existingHeldOrder } }
          );
        }
      }

      // Transition to HELD_24H atomically in this transaction
      const nextVoucherDoc = {
        ...vData,
        status: SUPPLIER_VOUCHER_STATUSES.HELD_24H,
        heldByOrderCode: cleanOrderCode,
        heldByItemId: cleanItemId,
        heldByEmail: String(actor.email || ''),
        heldByUid: String(actor.uid || ''),
        heldByName: String(actor.name || ''),
        holdStartedAt: nowIso,
        holdExpiresAt,
        holdExpiresAtMs,
        updatedBy: String(actor.email || ''),
        updatedAt: nowIso
      };
      const nextHoldDoc = {
        ...(holdData || {}),
        holdId: holdDocId,
        voucherKey: vk,
        dataEnv: vData.dataEnv === 'live' ? 'live' : envSafe,
        orderCode: cleanOrderCode,
        itemId: cleanItemId,
        supplierId: vSupplierCode,
        status: 'ACTIVE',
        heldByEmail: String(actor.email || ''),
        heldByUid: String(actor.uid || ''),
        heldByName: String(actor.name || ''),
        holdStartedAt: nowIso,
        holdExpiresAt,
        holdExpiresAtMs,
        updatedAt: nowIso
      };

      tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, vk, nextVoucherDoc);
      tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, nextHoldDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'attach_supplier_voucher_to_order',
        entityType: 'supplier_voucher',
        entityId: vk,
        dataEnv: vData.dataEnv === 'live' ? 'live' : envSafe,
        detail: { voucherKey: vk, voucherCode: vData.voucherCode || req.voucherCode, orderCode: cleanOrderCode, itemId: cleanItemId }
      });
    }

    const code = normalizeSupplierVoucherCode(vData.voucherCode || req.voucherCode);
    attachedVouchers.push({
      voucherKey: vk,
      voucherCode: code,
      displayLabel: formatSupplierVoucherDisplay(code, vData.supplierName || ''),
      supplierCode: vSupplierCode || cleanSupplierCode,
      supplierName: sanitizeOpsText(vData.supplierName || '', 160),
      expiryDate: String(vData.expiryDate || ''),
      conditionNote: sanitizeOpsText(vData.note || req.conditionNote || '', 240),
      status: alreadyOwnedBySameOrder && existingIssuedOrder === cleanOrderCode
        ? SUPPLIER_VOUCHER_STATUSES.ISSUED
        : SUPPLIER_VOUCHER_STATUSES.HELD_24H
    });
  }

  // 2. Release removed vouchers (ONLY if held by this order and NOT yet issued/sent)
  const releasedVoucherKeys = [];
  for (const rem of removedList) {
    const vk = rem.voucherKey;
    const vDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk);
    const holdDocId = cleanOpsDocId(`SVHOLD__${vk}`, 140);
    const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);
    const vSnap = snapMap.get(vDocName);
    if (!vSnap?.exists || !vSnap.data) continue;

    const vData = { ...vSnap.data, voucherKey: vSnap.data.voucherKey || vk };
    const status = String(vData.status || '').trim().toUpperCase();
    const isIssued = status === SUPPLIER_VOUCHER_STATUSES.ISSUED
      || status === SUPPLIER_VOUCHER_STATUSES.USED
      || Boolean(String(vData.issuedToOrderCode || '').trim())
      || Boolean(vData.sentToSupplierAt);

    if (isIssued) {
      throw Object.assign(
        new Error(`Không thể gỡ Voucher ${vData.voucherCode || vk} đã cấp chính thức / đã gửi NCC.`),
        { status: 409, code: 'SUPPLIER_VOUCHER_ALREADY_ISSUED', payload: { voucherKey: vk } }
      );
    }

    if (status === SUPPLIER_VOUCHER_STATUSES.HELD_24H && String(vData.heldByOrderCode || '').toUpperCase() === cleanOrderCode) {
      tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, vk, {
        ...vData,
        status: SUPPLIER_VOUCHER_STATUSES.AVAILABLE,
        heldByOrderCode: '',
        heldByItemId: '',
        heldByEmail: '',
        heldByUid: '',
        heldByName: '',
        holdStartedAt: '',
        holdExpiresAt: '',
        holdExpiresAtMs: 0,
        updatedBy: String(actor.email || ''),
        updatedAt: nowIso
      });
      const prevHold = snapMap.get(holdDocName)?.exists ? snapMap.get(holdDocName).data : {};
      tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, {
        ...prevHold,
        holdId: holdDocId,
        voucherKey: vk,
        status: 'RELEASED',
        releasedBy: String(actor.email || ''),
        releasedAt: nowIso,
        updatedAt: nowIso
      });
      releasedVoucherKeys.push(vk);
    }
  }

  return {
    attachedVouchers,
    voucherKeys: attachedVouchers.map((v) => v.voucherKey),
    voucherCodes: attachedVouchers.map((v) => v.voucherCode),
    releasedVoucherKeys,
    voucherEmailLine: buildSupplierVoucherEmailLine(attachedVouchers),
    disbursementMethod: attachedVouchers.length > 0 ? PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_VOUCHER : '',
    createsBankStatement: false,
    addsToReceivable: false
  };
}

/**
 * Transitions attached supplier vouchers to ISSUED (locked from auto-release) when booking email is sent to NCC.
 */
export async function issueSupplierVouchersOnSendInTx(tx, env, {
  orderCode = '',
  itemId = '',
  vouchers = [],
  actor = {},
  nowIso = new Date().toISOString()
} = {}) {
  const cleanOrderCode = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  const list = normalizeAttachedSupplierVoucherList(vouchers);
  if (!cleanOrderCode || list.length === 0) return { issuedVoucherKeys: [] };

  const docNames = [];
  for (const v of list) {
    docNames.push(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, v.voucherKey));
    docNames.push(fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, cleanOpsDocId(`SVHOLD__${v.voucherKey}`, 140)));
  }
  const snapMap = await tx.batchGet(docNames);
  const issuedVoucherKeys = [];

  for (const req of list) {
    const vk = req.voucherKey;
    const vSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk));
    if (!vSnap?.exists || !vSnap.data) continue;
    const vData = { ...vSnap.data, voucherKey: vSnap.data.voucherKey || vk };
    const status = String(vData.status || '').trim().toUpperCase();
    if (status === SUPPLIER_VOUCHER_STATUSES.ISSUED && String(vData.issuedToOrderCode || '').toUpperCase() === cleanOrderCode) {
      issuedVoucherKeys.push(vk);
      continue;
    }
    const prevHistory = Array.isArray(vData.issuedHistory) ? vData.issuedHistory : [];
    const holdDocId = cleanOpsDocId(`SVHOLD__${vk}`, 140);
    const holdData = snapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId))?.data || {};

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, vk, {
      ...vData,
      status: SUPPLIER_VOUCHER_STATUSES.ISSUED,
      issuedToOrderCode: cleanOrderCode,
      issuedToItemId: cleanOpsDocId(String(itemId || ''), 64),
      sentToSupplierAt: vData.sentToSupplierAt || nowIso,
      issuedAt: nowIso,
      issuedBy: String(actor.email || ''),
      issuedByName: String(actor.name || ''),
      autoReleaseLocked: true,
      issuedHistory: [
        ...prevHistory,
        {
          orderCode: cleanOrderCode,
          itemId: cleanOpsDocId(String(itemId || ''), 64),
          issuedAt: nowIso,
          sentToSupplierAt: nowIso,
          issuedBy: String(actor.email || '')
        }
      ],
      updatedBy: String(actor.email || ''),
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, {
      ...holdData,
      holdId: holdDocId,
      voucherKey: vk,
      orderCode: cleanOrderCode,
      status: 'ISSUED',
      issuedAt: nowIso,
      updatedAt: nowIso
    });
    issuedVoucherKeys.push(vk);
  }

  return { issuedVoucherKeys };
}

/**
 * [6.2] Atomically transitions supplier vouchers attached to cancelled items into
 * `CANCELLED_PENDING_REFUND_REVIEW` ("Đơn đã hủy – Chờ kiểm tra hoàn kho").
 * NEVER auto-restores vouchers to AVAILABLE!
 */
export async function transitionSupplierVouchersOnOrderCancelInTx(tx, env, {
  orderCode = '',
  cancelledItems = [],
  actor = {},
  reason = '',
  nowIso = new Date().toISOString()
} = {}) {
  const cleanOrderCode = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  const keysSet = new Set();
  for (const it of (Array.isArray(cancelledItems) ? cancelledItems : [])) {
    if (!it || typeof it !== 'object') continue;
    const norm = normalizeAttachedSupplierVoucherList(
      it.supplierVouchers || it.attachedSupplierVouchers || it.supplierVoucherKeys || [],
      it.supplierCode || ''
    );
    for (const v of norm) keysSet.add(v.voucherKey);
  }

  const keys = Array.from(keysSet);
  if (keys.length === 0) {
    return {
      hasSupplierVouchers: false,
      transitionedKeys: [],
      status: '',
      statusLabel: ''
    };
  }

  const docNames = [];
  for (const vk of keys) {
    docNames.push(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk));
    docNames.push(fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, cleanOpsDocId(`SVHOLD__${vk}`, 140)));
  }
  const snapMap = await tx.batchGet(docNames);
  const transitionedKeys = [];
  const cleanReason = sanitizeOpsText(reason || '', 400);

  for (const vk of keys) {
    const vSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk));
    if (!vSnap?.exists || !vSnap.data) continue;
    const vData = { ...vSnap.data, voucherKey: vSnap.data.voucherKey || vk };
    const status = String(vData.status || '').trim().toUpperCase();
    const issuedOrder = String(vData.issuedToOrderCode || '').trim().toUpperCase();
    const heldOrder = String(vData.heldByOrderCode || '').trim().toUpperCase();
    const cancelledFromOrder = String(vData.cancelledFromOrderCode || '').trim().toUpperCase();

    // Idempotent ONLY if already in pending refund review for THIS SAME order
    if (status === SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS && (!cleanOrderCode || cancelledFromOrder === cleanOrderCode)) {
      transitionedKeys.push(vk);
      continue;
    }

    // Ownership + active-lifecycle guard: NEVER hijack a voucher that was restored to AVAILABLE,
    // forfeited as USED, or re-attached/issued to a DIFFERENT order!
    const belongsToThisOrder = Boolean(cleanOrderCode && (issuedOrder === cleanOrderCode || heldOrder === cleanOrderCode));
    const isActiveForCancel = status === SUPPLIER_VOUCHER_STATUSES.HELD_24H || status === SUPPLIER_VOUCHER_STATUSES.ISSUED;
    if (!belongsToThisOrder || !isActiveForCancel) {
      continue;
    }

    const holdDocId = cleanOpsDocId(`SVHOLD__${vk}`, 140);
    const holdData = snapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId))?.data || {};

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, vk, {
      ...vData,
      previousStatusBeforeCancel: status,
      status: SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
      statusLabel: SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL,
      autoReleaseLocked: true,
      cancelledFromOrderCode: cleanOrderCode,
      cancelledAt: nowIso,
      cancelledBy: String(actor.email || ''),
      cancelReason: cleanReason,
      updatedBy: String(actor.email || ''),
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, {
      ...holdData,
      holdId: holdDocId,
      voucherKey: vk,
      orderCode: cleanOrderCode,
      status: SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
      statusLabel: SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL,
      cancelledAt: nowIso,
      cancelledBy: String(actor.email || ''),
      updatedAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'supplier_voucher_cancelled_pending_refund_review',
      entityType: 'supplier_voucher',
      entityId: vk,
      dataEnv: vData.dataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        voucherKey: vk,
        voucherCode: vData.voucherCode || '',
        orderCode: cleanOrderCode,
        previousStatus: status,
        nextStatus: SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
        reason: cleanReason
      }
    });
    transitionedKeys.push(vk);
  }

  return {
    hasSupplierVouchers: true,
    transitionedKeys,
    status: SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
    statusLabel: SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL
  };
}

/**
 * [6.2] Founder / Phòng SP / Kế toán reviews a cancelled supplier voucher:
 * - `restore_to_stock`: restores to AVAILABLE after verifying NCC refund terms.
 * - `forfeit_used`: marks USED/forfeited per non-refundable NCC policy.
 */
export async function reviewCancelledSupplierVoucherInTx(tx, env, {
  voucherKey = '',
  decision = '',
  note = '',
  actor = {},
  nowIso = new Date().toISOString()
} = {}) {
  if (!canActorReviewSupplierVoucherRefund(actor)) {
    throw Object.assign(
      new Error('Chỉ Founder, Phòng Sản phẩm hoặc Kế toán mới có quyền xác nhận hoàn kho Voucher NCC.'),
      { status: 403, code: 'VOUCHER_REFUND_REVIEW_FORBIDDEN' }
    );
  }

  const vk = cleanOpsDocId(String(voucherKey || ''), 128);
  const cleanDecision = String(decision || '').trim().toLowerCase();
  if (!vk || !['restore_to_stock', 'forfeit_used'].includes(cleanDecision)) {
    throw Object.assign(
      new Error('Quyết định xử lý hoàn kho không hợp lệ (chỉ chấp nhận restore_to_stock hoặc forfeit_used).'),
      { status: 400, code: 'INVALID_VOUCHER_REVIEW_DECISION' }
    );
  }

  const holdDocId = cleanOpsDocId(`SVHOLD__${vk}`, 140);
  const vDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, vk);
  const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);
  const snapMap = await tx.batchGet([vDocName, holdDocName]);

  const vSnap = snapMap.get(vDocName);
  if (!vSnap?.exists || !vSnap.data) {
    throw Object.assign(new Error('Không tìm thấy mã Voucher NCC.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
  }
  const vData = { ...vSnap.data, voucherKey: vSnap.data.voucherKey || vk };
  const curStatus = String(vData.status || '').trim().toUpperCase();
  if (curStatus !== SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS) {
    throw Object.assign(
      new Error(`Mã Voucher đang ở trạng thái ${curStatus}, không phải "${SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL}".`),
      { status: 409, code: 'VOUCHER_NOT_PENDING_REFUND_REVIEW', payload: { voucherKey: vk, status: curStatus } }
    );
  }

  const cleanNote = sanitizeOpsText(note || '', 400);
  const reviewEntry = {
    decision: cleanDecision,
    note: cleanNote,
    reviewedBy: String(actor.email || ''),
    reviewedByName: String(actor.name || ''),
    reviewedAt: nowIso,
    cancelledFromOrderCode: String(vData.cancelledFromOrderCode || '')
  };
  const prevReviews = Array.isArray(vData.refundReviewHistory) ? vData.refundReviewHistory : [];
  const holdData = snapMap.get(holdDocName)?.exists ? snapMap.get(holdDocName).data : {};

  let nextVoucherDoc;
  let nextHoldStatus;

  if (cleanDecision === 'restore_to_stock') {
    nextVoucherDoc = {
      ...vData,
      status: SUPPLIER_VOUCHER_STATUSES.AVAILABLE,
      statusLabel: 'Khả dụng',
      heldByOrderCode: '',
      heldByItemId: '',
      heldByEmail: '',
      heldByUid: '',
      heldByName: '',
      holdStartedAt: '',
      holdExpiresAt: '',
      holdExpiresAtMs: 0,
      issuedToOrderCode: '',
      issuedToItemId: '',
      sentToSupplierAt: '',
      autoReleaseLocked: false,
      refundReviewHistory: [...prevReviews, reviewEntry],
      updatedBy: String(actor.email || ''),
      updatedAt: nowIso
    };
    nextHoldStatus = 'RESTORED_TO_STOCK';
  } else {
    nextVoucherDoc = {
      ...vData,
      status: SUPPLIER_VOUCHER_STATUSES.USED,
      statusLabel: 'Đã sử dụng',
      autoReleaseLocked: true,
      refundReviewHistory: [...prevReviews, reviewEntry],
      updatedBy: String(actor.email || ''),
      updatedAt: nowIso
    };
    nextHoldStatus = 'FORFEITED_USED';
  }

  tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, vk, nextVoucherDoc);
  tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, {
    ...holdData,
    holdId: holdDocId,
    voucherKey: vk,
    status: nextHoldStatus,
    reviewedBy: String(actor.email || ''),
    reviewedAt: nowIso,
    reviewNote: cleanNote,
    updatedAt: nowIso
  });
  appendOpsAuditInTx(tx, {
    actor,
    action: 'review_cancelled_supplier_voucher',
    entityType: 'supplier_voucher',
    entityId: vk,
    dataEnv: vData.dataEnv === 'live' ? 'live' : 'pilot',
    detail: reviewEntry
  });

  return {
    voucherKey: vk,
    decision: cleanDecision,
    nextStatus: nextVoucherDoc.status,
    voucher: nextVoucherDoc
  };
}
