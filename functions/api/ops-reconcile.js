/**
 * Times Travel CTV v6.8.2 — Bank Statement Reconciliation, N-N Payment Allocation & Bounded Loyalty Sync API
 * (functions/api/ops-reconcile.js)
 * Actions (Accountant / SuperAdmin only):
 *   - list_transactions: list ops_bank_transactions, recent allocations & grace-review orders
 *   - import_transactions: import bank statement rows (IN / OUT) with txRef deduplication
 *   - allocate: N-N allocation (hard cap MAX_RECONCILE_ORDERS_PER_CALL = 10)
 *       Phase 1: 1 ACID tx (lock check, remaining check, allocations, order totals, auto-complete, syncOrderAndIndexInTx)
 *       Phase 2: Bounded inline loyalty credit (MAX_INLINE_CTV_LOYALTY_GROUPS = 4, live env ONLY — Pilot Firewall 3 layers)
 *   - drain_pending_loyalty: process next up to 4 CTV groups in PENDING_CREDIT / ADJUSTMENT_PENDING until remaining === 0
 *   - reverse_allocation: Confirm-Gated Reversal (KEEP_GRACE_24H vs REVERSE_NOW)
 *   - resolve_grace_order: resolve REVERSAL_PENDING_REVIEW order (REVERSE_NOW | KEEP_CREDITED, mandatory reason)
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_LOYALTY_STATES,
  cleanOpsDocId,
  sanitizeOpsText,
  hashOrderCode,
  decodeOrderIndexEntry
} from '../_lib/opsSchema.js';
import {
  BANK_TX_DIRECTIONS,
  ALLOCATION_STATUSES,
  REVERSAL_MODES
} from '../_lib/opsFinanceSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked
} from '../_lib/opsFirestore.js';
import {
  DEFAULT_TIERS,
  cleanLoyaltyDocId,
  buildCanonicalLoyaltyKey,
  creditCtvLoyaltyBatchForSingleCtvInTx,
  reverseCtvLoyaltyInTx,
  adjustCtvLoyaltyDeltaInTx
} from '../_lib/loyaltyCore.js';

const MAX_IMPORT_TX_PER_CALL = 100;

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function canReconcile(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isAccountant);
}

/**
 * Read-through, write-coalescing transaction proxy.
 * Allows calling syncOrderAndIndexInTx & loyaltyCore helpers multiple times inside 1 ACID Firestore tx
 * without issuing redundant batchGet HTTP subrequests or duplicate writes to the same document path.
 */
function createCoalescingTxProxy(rawTx, env) {
  const readCache = new Map();
  const pendingWrites = new Map();

  return {
    id: rawTx.id,
    async batchGet(docNames = []) {
      const uniqueMissing = [];
      const seen = new Set();
      for (const dn of docNames) {
        if (!dn || readCache.has(dn) || seen.has(dn)) continue;
        seen.add(dn);
        uniqueMissing.push(dn);
      }
      if (uniqueMissing.length > 0) {
        const fetched = await rawTx.batchGet(uniqueMissing);
        for (const dn of uniqueMissing) {
          const snap = fetched.get(dn) || { exists: false, data: null, updateTime: '' };
          readCache.set(dn, snap);
        }
      }
      const out = new Map();
      for (const dn of docNames) {
        const snap = readCache.get(dn);
        out.set(
          dn,
          snap
            ? { ...snap, data: snap.data ? { ...snap.data } : null }
            : { exists: false, data: null, updateTime: '' }
        );
      }
      return out;
    },
    set(collection, docId, dataObj, opts = {}) {
      const dn = fsDocName(env, collection, docId);
      const prev = readCache.get(dn);
      const prevData = prev?.exists && prev.data ? prev.data : {};
      const updateMask = Array.isArray(opts?.updateMask) && opts.updateMask.length ? opts.updateMask : null;
      const nextData = updateMask ? { ...prevData, ...dataObj } : { ...dataObj };
      readCache.set(dn, { exists: true, data: nextData, updateTime: prev?.updateTime || '' });

      const prevPending = pendingWrites.get(dn);
      if (prevPending && prevPending.kind === 'set') {
        if (prevPending.updateMask && updateMask) {
          const mergedMask = Array.from(new Set([...prevPending.updateMask, ...updateMask]));
          pendingWrites.set(dn, {
            kind: 'set',
            collection,
            docId,
            dataObj: { ...prevPending.dataObj, ...dataObj },
            updateMask: mergedMask
          });
        } else if (!prevPending.updateMask && updateMask) {
          pendingWrites.set(dn, {
            kind: 'set',
            collection,
            docId,
            dataObj: { ...prevPending.dataObj, ...dataObj },
            updateMask: null
          });
        } else {
          pendingWrites.set(dn, { kind: 'set', collection, docId, dataObj: { ...dataObj }, updateMask });
        }
      } else {
        pendingWrites.set(dn, { kind: 'set', collection, docId, dataObj: { ...dataObj }, updateMask });
      }
    },
    delete(collection, docId) {
      const dn = fsDocName(env, collection, docId);
      readCache.set(dn, { exists: false, data: null, updateTime: '' });
      pendingWrites.set(dn, { kind: 'delete', collection, docId });
    },
    flush() {
      for (const op of pendingWrites.values()) {
        if (op.kind === 'delete') {
          rawTx.delete(op.collection, op.docId);
        } else {
          rawTx.set(op.collection, op.docId, op.dataObj, op.updateMask ? { updateMask: op.updateMask } : {});
        }
      }
      pendingWrites.clear();
    }
  };
}

function collectOrderIndexDocNames(env, orders = []) {
  const names = new Set();
  for (const o of orders) {
    if (!o || !o.orderCode) continue;
    const dataEnv = o.dataEnv === 'live' ? 'live' : 'pilot';
    names.add(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_manifest`));
    const activeBucket = o.indexActiveBucket || `${dataEnv}_active_${hashOrderCode(o.orderCode)}`;
    names.add(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, activeBucket));
    if (o.indexMonthShard) {
      names.add(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, o.indexMonthShard));
    }
  }
  return Array.from(names);
}

async function loadLoyaltyConfig(env, saToken, fetcher) {
  const snap = await fsGetDoc(env, saToken, 'portal_loyalty_config', 'default', fetcher).catch(() => null);
  const d = snap?.data || {};
  const pointsPerRoomNight = Number(d.pointsPerRoomNight) > 0 ? Number(d.pointsPerRoomNight) : 1;
  const tiers = Array.isArray(d.tiers) && d.tiers.length ? d.tiers : DEFAULT_TIERS;
  return { pointsPerRoomNight, tiers };
}

function isEligibleCtvUid(rawUid) {
  const uid = cleanLoyaltyDocId(rawUid);
  return Boolean(uid && !uid.startsWith('ctv_code_'));
}

function getOrderRoomNights(order) {
  return Math.max(0, Math.floor(Number(order?.totalRoomNights ?? order?.verifiedRoomNights) || 0));
}

function normalizeDirection(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === BANK_TX_DIRECTIONS.OUT || u === 'DEBIT' || u === 'CHI') return BANK_TX_DIRECTIONS.OUT;
  return BANK_TX_DIRECTIONS.IN;
}

/**
 * Process all PENDING_CREDIT / ADJUSTMENT_PENDING live orders belonging to a SINGLE CTV in 1 atomic tx.
 * Hard Pilot Firewall: ONLY runs for dataEnv === 'live'.
 */
async function processSingleCtvLoyaltyGroup(env, saToken, actor, { ctvUid, orderCodes = [] }, loyaltyCfg, nowIso, fetcher, auditAction) {
  if (!isEligibleCtvUid(ctvUid) || !orderCodes.length) {
    return { ctvUid, creditedOrders: [], adjustedOrders: [], updatedOrders: [] };
  }

  return runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const ordNames = orderCodes.map((code) => fsDocName(env, OPS_COLLECTIONS.ORDERS, code));
    const ordMap = await tx.batchGet(ordNames);

    const liveOrders = [];
    for (const code of orderCodes) {
      const snap = ordMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, code));
      if (!snap?.exists || !snap.data) continue;
      const o = { ...snap.data, orderCode: snap.data.orderCode || code };
      // Pilot Firewall layer 3: never credit live loyalty for pilot orders
      if (o.dataEnv !== 'live') continue;
      if (cleanLoyaltyDocId(o.ctvUid) !== cleanLoyaltyDocId(ctvUid)) continue;
      liveOrders.push(o);
    }

    if (!liveOrders.length) {
      tx.flush();
      return { ctvUid, creditedOrders: [], adjustedOrders: [], updatedOrders: [] };
    }

    // Pre-warm order index docs in 1 batchGet
    const idxNames = collectOrderIndexDocNames(env, liveOrders);
    if (idxNames.length) await tx.batchGet(idxNames);

    const pendingCreditOrders = [];
    const adjustmentOrders = [];
    for (const o of liveOrders) {
      const state = o.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
      const rn = getOrderRoomNights(o);
      const creditedRn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
      if (state === OPS_LOYALTY_STATES.PENDING_CREDIT && rn > 0) {
        pendingCreditOrders.push(o);
      } else if (state === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== creditedRn) {
        adjustmentOrders.push(o);
      }
    }

    const creditedOrders = [];
    const adjustedOrders = [];
    const updatedOrders = [];

    if (pendingCreditOrders.length > 0) {
      const creditRes = await creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
        ctvUid,
        orders: pendingCreditOrders.map((o) => ({
          orderCode: o.orderCode,
          sourceCtvRequestId: o.sourceCtvRequestId || '',
          loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
          roomNights: getOrderRoomNights(o)
        })),
        pointsPerRoomNight: loyaltyCfg.pointsPerRoomNight,
        tiers: loyaltyCfg.tiers,
        actorEmail: actor.email,
        dataEnv: 'live'
      });

      const creditedByCode = new Map((creditRes.credited || []).map((c) => [c.orderCode, c]));
      for (const o of pendingCreditOrders) {
        const rn = getOrderRoomNights(o);
        const rec = creditedByCode.get(o.orderCode);
        const nextOrder = {
          ...o,
          loyaltySyncState: OPS_LOYALTY_STATES.CREDITED,
          creditedRoomNights: rn,
          loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
          canonicalLoyaltyKey: o.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(o.sourceCtvRequestId, o.orderCode),
          loyaltyCreditedAt: nowIso,
          loyaltyLastEntryId: rec?.entryId || o.loyaltyLastEntryId || ''
        };
        const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
        updatedOrders.push(synced);
        if (rec) {
          creditedOrders.push(rec);
        } else {
          creditedOrders.push({ orderCode: o.orderCode, roomNights: rn, idempotent: true });
        }
      }
    }

    for (const o of adjustmentOrders) {
      const rn = getOrderRoomNights(o);
      const creditedRn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
      const deltaNights = rn - creditedRn;
      if (deltaNights === 0) continue;
      const nextAdjSeq = Math.max(0, Math.floor(Number(o.loyaltyAdjSeq) || 0)) + 1;
      const adjRes = await adjustCtvLoyaltyDeltaInTx(tx, env, {
        ctvUid,
        orderCode: o.orderCode,
        sourceCtvRequestId: o.sourceCtvRequestId || '',
        adjSeq: nextAdjSeq,
        deltaNights,
        pointsPerRoomNight: loyaltyCfg.pointsPerRoomNight,
        tiers: loyaltyCfg.tiers,
        reason: 'Dieu chinh so dem phong sau doi soat',
        actorEmail: actor.email,
        dataEnv: 'live'
      });

      const nextOrder = {
        ...o,
        loyaltySyncState: OPS_LOYALTY_STATES.CREDITED,
        creditedRoomNights: rn,
        loyaltyAdjSeq: nextAdjSeq,
        loyaltyCreditedAt: nowIso,
        loyaltyLastEntryId: adjRes?.entryId || o.loyaltyLastEntryId || ''
      };
      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      updatedOrders.push(synced);
      adjustedOrders.push({
        orderCode: o.orderCode,
        deltaNights,
        entryId: adjRes?.entryId || '',
        adjusted: Boolean(adjRes?.adjusted)
      });
    }

    if (updatedOrders.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: auditAction,
        entityType: 'loyalty',
        entityId: cleanLoyaltyDocId(ctvUid),
        dataEnv: 'live',
        detail: {
          ctvUid,
          creditedCount: creditedOrders.length,
          adjustedCount: adjustedOrders.length,
          orderCodes: updatedOrders.map((u) => u.orderCode)
        }
      });
    }

    tx.flush();
    return { ctvUid, creditedOrders, adjustedOrders, updatedOrders };
  }, { fetcher });
}

async function handleListTransactions(env, saToken, config, body, nowMs, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterDir = body?.direction ? normalizeDirection(body.direction) : '';
  const unallocatedOnly = body?.unallocatedOnly === true;
  const filterBank = sanitizeOpsText(body?.bankAccount || '', 120).toLowerCase();
  const q = sanitizeOpsText(body?.q || '', 120).toLowerCase();

  const activeBucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${i}`));
  }

  const [txListRes, allocListRes, activeMap] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsBatchGetDocs(env, saToken, activeBucketNames, null, fetcher).catch(() => new Map())
  ]);

  const transactions = [];
  for (const row of (txListRes?.docs || [])) {
    const t = { ...(row.data || {}), txId: String(row.data?.txId || row.id || '') };
    const tEnv = t.dataEnv === 'live' ? 'live' : 'pilot';
    if (tEnv !== targetEnv) continue;
    const amount = Math.max(0, Math.round(Number(t.amount) || 0));
    const allocatedAmount = Math.max(0, Math.round(Number(t.allocatedAmount) || 0));
    const remainingAmount = Math.max(0, amount - allocatedAmount);
    t.amount = amount;
    t.allocatedAmount = allocatedAmount;
    t.remainingAmount = remainingAmount;
    if (filterDir && t.direction !== filterDir) continue;
    if (unallocatedOnly && remainingAmount <= 0) continue;
    if (filterBank && !String(t.bankAccount || '').toLowerCase().includes(filterBank)) continue;
    if (q) {
      const hay = `${t.txId} ${t.txRef || ''} ${t.bankAccount || ''} ${t.description || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    transactions.push(t);
  }
  transactions.sort((a, b) => String(b.txDate || b.createdAt || '').localeCompare(String(a.txDate || a.createdAt || '')));

  const allocations = [];
  for (const row of (allocListRes?.docs || [])) {
    const a = { ...(row.data || {}), allocationId: String(row.data?.allocationId || row.id || '') };
    const aEnv = a.dataEnv === 'live' ? 'live' : 'pilot';
    if (aEnv !== targetEnv) continue;
    allocations.push(a);
  }
  allocations.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  // Discover grace-review orders & pending loyalty count from active buckets
  const graceOrderCodes = [];
  let pendingLoyaltyOrdersCount = 0;
  for (const bName of activeBucketNames) {
    const entries = activeMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec) continue;
      if (dec.loyaltySyncState === OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW) {
        graceOrderCodes.push(dec.orderCode);
      } else if (
        dec.loyaltySyncState === OPS_LOYALTY_STATES.PENDING_CREDIT
        || dec.loyaltySyncState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
      ) {
        pendingLoyaltyOrdersCount += 1;
      }
    }
  }

  const graceOrders = [];
  if (graceOrderCodes.length > 0) {
    const nowSec = Math.floor(nowMs / 1000);
    const toFetch = graceOrderCodes.slice(0, 30).map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
    const graceMap = await fsBatchGetDocs(env, saToken, toFetch, null, fetcher).catch(() => new Map());
    for (const c of graceOrderCodes.slice(0, 30)) {
      const snap = graceMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      if (!snap?.exists || !snap.data) continue;
      const o = snap.data;
      const graceUntilEpochSec = Number(o.graceUntilEpochSec || 0);
      graceOrders.push({
        orderCode: o.orderCode || c,
        guestRepName: o.guestRepName || '',
        ctvUid: o.ctvUid || '',
        ctvName: o.ctvName || '',
        totalReceivable: Number(o.totalReceivable) || 0,
        actualReceived: Number(o.actualReceived) || 0,
        creditedRoomNights: Number(o.creditedRoomNights) || 0,
        loyaltySyncState: o.loyaltySyncState || '',
        graceUntilEpochSec,
        isOverdue: graceUntilEpochSec > 0 && nowSec >= graceUntilEpochSec,
        loyaltyGraceReason: o.loyaltyGraceReason || ''
      });
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    transactions,
    allocations,
    graceOrders,
    pendingLoyaltyOrdersCount
  }, 200, corsHeaders);
}

async function handleImportTransactions(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const rawList = Array.isArray(body?.transactions)
    ? body.transactions
    : (body?.transaction && typeof body.transaction === 'object' ? [body.transaction] : []);
  if (!rawList.length) {
    return jsonResponse(
      { ok: false, error: 'TRANSACTIONS_REQUIRED', message: 'Can truyen danh sach giao dich sao ke.' },
      400,
      corsHeaders
    );
  }
  if (rawList.length > MAX_IMPORT_TX_PER_CALL) {
    return jsonResponse(
      { ok: false, error: 'IMPORT_LIMIT_EXCEEDED', maxPerCall: MAX_IMPORT_TX_PER_CALL },
      400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const normalized = [];
  const invalidRows = [];
  rawList.forEach((row, idx) => {
    const amount = Math.round(Math.abs(Number(row?.amount) || 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      invalidRows.push({ index: idx, error: 'INVALID_AMOUNT' });
      return;
    }
    const direction = normalizeDirection(row?.direction);
    const bankAccount = sanitizeOpsText(row?.bankAccount || '', 160);
    const txRef = sanitizeOpsText(row?.txRef || row?.reference || '', 120);
    const txDate = sanitizeOpsText(row?.txDate || nowIso.slice(0, 10), 32);
    const description = sanitizeOpsText(row?.description || row?.memo || '', 500);
    let txId = cleanOpsDocId(row?.txId || '', 96);
    if (!txId) {
      if (txRef) {
        txId = cleanOpsDocId(`tx_${targetEnv}_${txRef}`, 96);
      } else {
        const rand = Math.random().toString(36).slice(2, 7);
        txId = cleanOpsDocId(`tx_${targetEnv}_${Date.now()}_${idx}_${rand}`, 96);
      }
    }
    normalized.push({
      txId,
      dataEnv: targetEnv,
      direction,
      amount,
      allocatedAmount: 0,
      remainingAmount: amount,
      status: 'unallocated',
      bankAccount,
      txRef,
      txDate,
      description,
      importedBy: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });
  });

  if (!normalized.length) {
    return jsonResponse(
      { ok: false, error: 'NO_VALID_TRANSACTIONS', invalidRows },
      400,
      corsHeaders
    );
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docNames = normalized.map((t) => fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, t.txId));
    const existingMap = await tx.batchGet(docNames);

    const imported = [];
    const skippedDuplicates = [];
    const seenInBatch = new Set();

    for (const item of normalized) {
      if (seenInBatch.has(item.txId)) {
        skippedDuplicates.push(item.txId);
        continue;
      }
      seenInBatch.add(item.txId);
      const existing = existingMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, item.txId));
      if (existing?.exists) {
        skippedDuplicates.push(item.txId);
        continue;
      }
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, item.txId, item);
      imported.push(item);
    }

    if (imported.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'bank_tx_import',
        entityType: 'bank_tx',
        entityId: imported[0].txId,
        dataEnv: targetEnv,
        detail: {
          importedCount: imported.length,
          skippedCount: skippedDuplicates.length
        }
      });
    }

    return { imported, skippedDuplicates };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    importedCount: txResult.imported.length,
    skippedCount: txResult.skippedDuplicates.length,
    skippedDuplicates: txResult.skippedDuplicates,
    invalidRows,
    transactions: txResult.imported
  }, 200, corsHeaders);
}

async function handleAllocate(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const txId = cleanOpsDocId(body?.txId || '', 96);
  if (!txId) {
    return jsonResponse({ ok: false, error: 'MISSING_TX_ID', message: 'Thieu ma giao dich sao ke (txId).' }, 400, corsHeaders);
  }

  const rawAllocations = Array.isArray(body?.allocations) ? body.allocations : [];
  if (!rawAllocations.length) {
    return jsonResponse({ ok: false, error: 'EMPTY_ALLOCATIONS', message: 'Can chon it nhat 1 don hang de phan bo.' }, 400, corsHeaders);
  }

  // Hard Cloudflare Free 50-subrequest limit guard: max 10 orders per allocate call
  if (rawAllocations.length > OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL) {
    return jsonResponse(
      {
        ok: false,
        error: 'BATCH_LIMIT_EXCEEDED',
        maxOrdersPerCall: OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL,
        received: rawAllocations.length,
        message: `Toi da phan bo ${OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL} don moi luot de dam bao gioi han Cloudflare Edge.`
      },
      400,
      corsHeaders
    );
  }

  // Merge duplicate orderCodes in same request safely while validating every entry
  const allocByOrder = new Map();
  for (const item of rawAllocations) {
    const orderCode = cleanOpsDocId(item?.orderCode || '', 48).toUpperCase();
    const amount = Math.round(Number(item?.amount) || 0);
    if (!orderCode || !Number.isFinite(amount) || amount <= 0) {
      return jsonResponse(
        { ok: false, error: 'INVALID_ALLOCATION', message: 'Moi dong phan bo phai co orderCode hop le va so tien > 0.' },
        400,
        corsHeaders
      );
    }
    const note = sanitizeOpsText(item?.note || '', 300);
    const prev = allocByOrder.get(orderCode);
    if (prev) {
      prev.amount += amount;
      if (note) prev.note = prev.note ? `${prev.note}; ${note}` : note;
    } else {
      allocByOrder.set(orderCode, { orderCode, amount, note });
    }
  }
  const mergedAllocations = Array.from(allocByOrder.values());

  // Phase 1: 1 ACID Firestore Transaction for bank tx + allocations + all orders + sharded index
  const phase1 = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId);
    const orderDocNames = mergedAllocations.map((a) => fsDocName(env, OPS_COLLECTIONS.ORDERS, a.orderCode));

    const snapMap = await tx.batchGet([txDocName, ...orderDocNames]);
    const txSnap = snapMap.get(txDocName);
    if (!txSnap?.exists || !txSnap.data) {
      throw Object.assign(new Error('BANK_TX_NOT_FOUND'), { status: 404, code: 'BANK_TX_NOT_FOUND' });
    }
    const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
    const txEnv = bankTx.dataEnv === 'live' ? 'live' : 'pilot';
    const direction = normalizeDirection(bankTx.direction);
    const txAmount = Math.max(0, Math.round(Number(bankTx.amount) || 0));
    const prevAllocated = Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0));
    const remainingAmount = Math.max(0, txAmount - prevAllocated);
    const batchTotal = mergedAllocations.reduce((s, a) => s + a.amount, 0);

    if (batchTotal > remainingAmount) {
      throw Object.assign(
        new Error(`So tien phan bo (${batchTotal}) vuot qua so du chua phan bo (${remainingAmount}).`),
        { status: 409, code: 'ALLOCATION_EXCEEDS_REMAINING' }
      );
    }

    const loadedOrders = [];
    for (const item of mergedAllocations) {
      const ordSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, item.orderCode));
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error(`Khong tim thay don ${item.orderCode}.`), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || item.orderCode };
      const ordEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv !== txEnv) {
        throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
      }
      enforceOrderNotLocked(order);
      loadedOrders.push({ item, order });
    }

    // Pre-warm order index docs in 1 single batchGet
    const idxNames = collectOrderIndexDocNames(env, loadedOrders.map((x) => x.order));
    if (idxNames.length) await tx.batchGet(idxNames);

    const createdAllocations = [];
    const syncedOrders = [];
    const loyaltyCandidates = [];
    const stamp = Date.now();

    for (let i = 0; i < loadedOrders.length; i++) {
      const { item, order } = loadedOrders[i];
      const allocId = cleanOpsDocId(`alloc_${txId}_${order.orderCode}_${stamp}_${i}`, 120);
      const allocDoc = {
        allocationId: allocId,
        txId,
        orderCode: order.orderCode,
        dataEnv: txEnv,
        direction,
        amount: item.amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        bankAccount: bankTx.bankAccount || '',
        txRef: bankTx.txRef || '',
        txDate: bankTx.txDate || '',
        note: item.note || '',
        allocatedBy: actor.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);
      createdAllocations.push(allocDoc);

      const nextOrder = { ...order };
      if (direction === BANK_TX_DIRECTIONS.IN) {
        const totalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + item.amount;
        nextOrder.actualReceived = nextReceived;
        nextOrder.remainingReceivable = Math.max(0, totalRec - nextReceived);

        // Auto-complete immediately when totalReceivable > 0 && actualReceived >= totalReceivable (does NOT wait for actualPaid)
        if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && totalRec > 0 && nextReceived >= totalRec) {
          nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;

          if (isEligibleCtvUid(nextOrder.ctvUid)) {
            const rn = getOrderRoomNights(nextOrder);
            const curState = nextOrder.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
            const creditedRn = Math.max(0, Math.floor(Number(nextOrder.creditedRoomNights) || 0));
            nextOrder.loyaltyCycle = Math.max(1, Math.floor(Number(nextOrder.loyaltyCycle) || 1));
            nextOrder.canonicalLoyaltyKey = nextOrder.canonicalLoyaltyKey
              || buildCanonicalLoyaltyKey(nextOrder.sourceCtvRequestId, nextOrder.orderCode);

            if (rn > 0 && (curState === OPS_LOYALTY_STATES.NONE || curState === OPS_LOYALTY_STATES.PENDING_CREDIT)) {
              nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.PENDING_CREDIT;
            } else if (curState === OPS_LOYALTY_STATES.CREDITED && rn !== creditedRn) {
              nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.ADJUSTMENT_PENDING;
            } else if (curState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== creditedRn) {
              nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.ADJUSTMENT_PENDING;
            } else if (curState === OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW) {
              nextOrder.graceUntilEpochSec = 0;
              nextOrder.loyaltySyncState = rn !== creditedRn
                ? OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
                : OPS_LOYALTY_STATES.CREDITED;
            }

            if (
              nextOrder.loyaltySyncState === OPS_LOYALTY_STATES.PENDING_CREDIT
              || nextOrder.loyaltySyncState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
            ) {
              loyaltyCandidates.push({
                ctvUid: cleanLoyaltyDocId(nextOrder.ctvUid),
                orderCode: nextOrder.orderCode
              });
            }
          }
        }
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + item.amount;
      }

      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      syncedOrders.push(synced);
    }

    const nextAllocated = prevAllocated + batchTotal;
    const nextRemaining = Math.max(0, txAmount - nextAllocated);
    const updatedTx = {
      ...bankTx,
      allocatedAmount: nextAllocated,
      remainingAmount: nextRemaining,
      status: nextRemaining === 0 ? 'allocated' : (nextAllocated > 0 ? 'partial' : 'unallocated'),
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, updatedTx);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_allocate',
      entityType: 'bank_tx',
      entityId: txId,
      dataEnv: txEnv,
      detail: {
        direction,
        batchTotal,
        orderCodes: mergedAllocations.map((a) => a.orderCode),
        pendingLoyaltyOrders: loyaltyCandidates.length
      }
    });

    tx.flush();
    return { txEnv, transaction: updatedTx, allocations: createdAllocations, orders: syncedOrders, loyaltyCandidates };
  }, { fetcher });

  // Phase 2: Bounded inline loyalty credit (MAX_INLINE_CTV_LOYALTY_GROUPS = 4) — STRICT LIVE ENV ONLY!
  const finalOrdersByCode = new Map(phase1.orders.map((o) => [o.orderCode, o]));
  if (phase1.txEnv === 'pilot' || phase1.loyaltyCandidates.length === 0) {
    return jsonResponse({
      ok: true,
      dataEnv: phase1.txEnv,
      transaction: phase1.transaction,
      allocations: phase1.allocations,
      orders: phase1.orders,
      loyalty: {
        pilotFirewallSkipped: phase1.txEnv === 'pilot' && phase1.loyaltyCandidates.length > 0,
        processedGroups: 0,
        creditedOrders: [],
        adjustedOrders: []
      },
      needsDrain: false,
      remainingLoyaltyGroups: 0,
      remaining: 0
    }, 200, corsHeaders);
  }

  // Group eligible orders by ctvUid
  const groupMap = new Map();
  for (const cand of phase1.loyaltyCandidates) {
    if (!groupMap.has(cand.ctvUid)) groupMap.set(cand.ctvUid, []);
    groupMap.get(cand.ctvUid).push(cand.orderCode);
  }
  const allGroups = Array.from(groupMap.entries()).map(([ctvUid, orderCodes]) => ({ ctvUid, orderCodes }));
  const inlineGroups = allGroups.slice(0, OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);
  const remainingGroups = allGroups.slice(OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);

  const loyaltyCfg = await loadLoyaltyConfig(env, saToken, fetcher);
  const creditedOrders = [];
  const adjustedOrders = [];
  const groupErrors = [];
  let processedGroups = 0;

  for (const grp of inlineGroups) {
    try {
      const res = await processSingleCtvLoyaltyGroup(
        env,
        saToken,
        actor,
        grp,
        loyaltyCfg,
        nowIso,
        fetcher,
        'loyalty_credit_inline'
      );
      processedGroups += 1;
      creditedOrders.push(...res.creditedOrders);
      adjustedOrders.push(...res.adjustedOrders);
      for (const uo of res.updatedOrders) {
        finalOrdersByCode.set(uo.orderCode, uo);
      }
    } catch (err) {
      groupErrors.push({ ctvUid: grp.ctvUid, error: err?.code || err?.message || 'LOYALTY_GROUP_FAILED' });
    }
  }

  const remainingCount = remainingGroups.length + groupErrors.length;
  return jsonResponse({
    ok: true,
    dataEnv: phase1.txEnv,
    transaction: phase1.transaction,
    allocations: phase1.allocations,
    orders: Array.from(finalOrdersByCode.values()),
    loyalty: {
      processedGroups,
      creditedOrders,
      adjustedOrders,
      errors: groupErrors
    },
    needsDrain: remainingCount > 0,
    remainingLoyaltyGroups: remainingCount,
    remaining: remainingCount
  }, 200, corsHeaders);
}

async function handleDrainPendingLoyalty(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'pilot'
    ? 'pilot'
    : (body?.dataEnv === 'live' ? 'live' : config.activeDataEnv);

  // Pilot Firewall Layer 3: pilot NEVER writes portal_ctv_rewards / portal_loyalty_ledger
  if (targetEnv === 'pilot') {
    return jsonResponse({
      ok: true,
      dataEnv: 'pilot',
      pilotFirewallSkipped: true,
      processedGroups: 0,
      creditedOrders: [],
      adjustedOrders: [],
      remaining: 0,
      remainingLoyaltyGroups: 0,
      needsDrain: false
    }, 200, corsHeaders);
  }

  const candidateCodes = new Set();
  if (Array.isArray(body?.orderCodes)) {
    for (const c of body.orderCodes) {
      const clean = cleanOpsDocId(c, 48).toUpperCase();
      if (clean) candidateCodes.add(clean);
    }
  }

  // Read the 4 active buckets in 1 batchGet to find PENDING_CREDIT / ADJUSTMENT_PENDING orders
  const activeBucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `live_active_${i}`));
  }
  const activeMap = await fsBatchGetDocs(env, saToken, activeBucketNames, null, fetcher).catch(() => new Map());
  for (const bName of activeBucketNames) {
    const entries = activeMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec) continue;
      if (
        dec.loyaltySyncState === OPS_LOYALTY_STATES.PENDING_CREDIT
        || dec.loyaltySyncState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
      ) {
        candidateCodes.add(dec.orderCode);
      }
    }
  }

  // Fallback scan when index buckets have no pending entries (e.g., direct order records)
  let pendingOrders = [];
  if (candidateCodes.size > 0) {
    const codesArr = Array.from(candidateCodes).slice(0, 60);
    const ordMap = await fsBatchGetDocs(
      env,
      saToken,
      codesArr.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)),
      null,
      fetcher
    ).catch(() => new Map());
    for (const c of codesArr) {
      const snap = ordMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      if (!snap?.exists || !snap.data) continue;
      const o = { ...snap.data, orderCode: snap.data.orderCode || c };
      if (o.dataEnv !== 'live' || !isEligibleCtvUid(o.ctvUid)) continue;
      const st = o.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
      const rn = getOrderRoomNights(o);
      const crn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
      if ((st === OPS_LOYALTY_STATES.PENDING_CREDIT && rn > 0) || (st === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== crn)) {
        pendingOrders.push(o);
      }
    }
  } else {
    const listRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 200 }, fetcher).catch(() => ({ docs: [] }));
    for (const row of (listRes?.docs || [])) {
      const o = { ...(row.data || {}), orderCode: String(row.data?.orderCode || row.id || '') };
      if (o.dataEnv !== 'live' || !isEligibleCtvUid(o.ctvUid)) continue;
      const st = o.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
      const rn = getOrderRoomNights(o);
      const crn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
      if ((st === OPS_LOYALTY_STATES.PENDING_CREDIT && rn > 0) || (st === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== crn)) {
        pendingOrders.push(o);
      }
    }
  }

  if (!pendingOrders.length) {
    return jsonResponse({
      ok: true,
      dataEnv: 'live',
      processedGroups: 0,
      creditedOrders: [],
      adjustedOrders: [],
      remaining: 0,
      remainingLoyaltyGroups: 0,
      needsDrain: false
    }, 200, corsHeaders);
  }

  const groupMap = new Map();
  for (const o of pendingOrders) {
    const uid = cleanLoyaltyDocId(o.ctvUid);
    if (!groupMap.has(uid)) groupMap.set(uid, []);
    groupMap.get(uid).push(o.orderCode);
  }
  const allGroups = Array.from(groupMap.entries()).map(([ctvUid, orderCodes]) => ({ ctvUid, orderCodes }));
  const batchGroups = allGroups.slice(0, OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);
  const leftoverGroups = allGroups.slice(OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);

  const loyaltyCfg = await loadLoyaltyConfig(env, saToken, fetcher);
  const creditedOrders = [];
  const adjustedOrders = [];
  const groupErrors = [];
  let processedGroups = 0;

  for (const grp of batchGroups) {
    try {
      const res = await processSingleCtvLoyaltyGroup(
        env,
        saToken,
        actor,
        grp,
        loyaltyCfg,
        nowIso,
        fetcher,
        'loyalty_credit_drain'
      );
      processedGroups += 1;
      creditedOrders.push(...res.creditedOrders);
      adjustedOrders.push(...res.adjustedOrders);
    } catch (err) {
      groupErrors.push({ ctvUid: grp.ctvUid, error: err?.code || err?.message || 'LOYALTY_DRAIN_FAILED' });
    }
  }

  const remaining = leftoverGroups.length + groupErrors.length;
  return jsonResponse({
    ok: true,
    dataEnv: 'live',
    processedGroups,
    creditedOrders,
    adjustedOrders,
    errors: groupErrors,
    remaining,
    remainingLoyaltyGroups: remaining,
    needsDrain: remaining > 0
  }, 200, corsHeaders);
}

async function handleReverseAllocation(env, saToken, actor, body, nowMs, nowIso, fetcher, corsHeaders) {
  const allocationId = cleanOpsDocId(body?.allocationId || body?.allocId || '', 120);
  if (!allocationId) {
    return jsonResponse({ ok: false, error: 'MISSING_ALLOCATION_ID', message: 'Thieu ma phan bo (allocationId).' }, 400, corsHeaders);
  }

  const reversalMode = String(body?.reversalMode || '').trim().toUpperCase();
  if (reversalMode !== REVERSAL_MODES.KEEP_GRACE_24H && reversalMode !== REVERSAL_MODES.REVERSE_NOW) {
    return jsonResponse(
      { ok: false, error: 'INVALID_REVERSAL_MODE', message: 'reversalMode bat buoc la KEEP_GRACE_24H hoac REVERSE_NOW.' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(body?.reason || 'Dao phan bo giao dich sao ke', 400);
  const loyaltyCfg = reversalMode === REVERSAL_MODES.REVERSE_NOW
    ? await loadLoyaltyConfig(env, saToken, fetcher)
    : { pointsPerRoomNight: 1, tiers: DEFAULT_TIERS };

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const allocDocName = fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocationId);
    const allocMap = await tx.batchGet([allocDocName]);
    const allocSnap = allocMap.get(allocDocName);
    if (!allocSnap?.exists || !allocSnap.data) {
      throw Object.assign(new Error('ALLOCATION_NOT_FOUND'), { status: 404, code: 'ALLOCATION_NOT_FOUND' });
    }
    const alloc = { ...allocSnap.data, allocationId: allocSnap.data.allocationId || allocationId };
    if (alloc.status === ALLOCATION_STATUSES.REVERSED) {
      throw Object.assign(new Error('ALLOCATION_ALREADY_REVERSED'), { status: 409, code: 'ALLOCATION_ALREADY_REVERSED' });
    }

    const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, alloc.txId);
    const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, alloc.orderCode);
    const pairMap = await tx.batchGet([txDocName, ordDocName]);
    const ordSnap = pairMap.get(ordDocName);
    if (!ordSnap?.exists || !ordSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || alloc.orderCode };
    enforceOrderNotLocked(order);

    const orderEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const allocAmount = Math.max(0, Math.round(Number(alloc.amount) || 0));
    const direction = normalizeDirection(alloc.direction);

    const updatedAlloc = {
      ...alloc,
      status: ALLOCATION_STATUSES.REVERSED,
      reversalMode,
      reversalReason: reason,
      reversedBy: actor.email,
      reversedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocationId, updatedAlloc);

    let updatedTx = null;
    const bankSnap = pairMap.get(txDocName);
    if (bankSnap?.exists && bankSnap.data) {
      const bt = bankSnap.data;
      const btAmount = Math.max(0, Math.round(Number(bt.amount) || 0));
      const nextAllocated = Math.max(0, Math.round(Number(bt.allocatedAmount) || 0) - allocAmount);
      const nextRemaining = Math.max(0, btAmount - nextAllocated);
      updatedTx = {
        ...bt,
        allocatedAmount: nextAllocated,
        remainingAmount: nextRemaining,
        status: nextAllocated === 0 ? 'unallocated' : (nextRemaining === 0 ? 'allocated' : 'partial'),
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, alloc.txId, updatedTx);
    }

    const nextOrder = { ...order };
    let loyaltyReversal = null;

    if (direction === BANK_TX_DIRECTIONS.IN) {
      const totalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0) - allocAmount);
      nextOrder.actualReceived = nextReceived;
      nextOrder.remainingReceivable = Math.max(0, totalRec - nextReceived);

      if (nextOrder.status === OPS_ITEM_STATUSES.COMPLETED && nextReceived < totalRec) {
        nextOrder.status = OPS_ITEM_STATUSES.CONFIRMED;
      }

      if (nextReceived < totalRec) {
        const curState = nextOrder.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
        if (curState === OPS_LOYALTY_STATES.CREDITED) {
          if (reversalMode === REVERSAL_MODES.KEEP_GRACE_24H) {
            const nowSec = Math.floor(nowMs / 1000);
            nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW;
            nextOrder.graceUntilEpochSec = nowSec + OPS_CONSTANTS.GRACE_PERIOD_SEC;
            nextOrder.loyaltyGraceStartedAt = nowIso;
            nextOrder.loyaltyGraceReason = reason;
            loyaltyReversal = { mode: REVERSAL_MODES.KEEP_GRACE_24H, graceUntilEpochSec: nextOrder.graceUntilEpochSec };
          } else {
            // REVERSE_NOW
            const curCycle = Math.max(1, Math.floor(Number(nextOrder.loyaltyCycle) || 1));
            const creditedNights = Math.max(0, Math.floor(Number(nextOrder.creditedRoomNights ?? getOrderRoomNights(nextOrder)) || 0));
            const pointsToReverse = Math.round(creditedNights * loyaltyCfg.pointsPerRoomNight);

            if (orderEnv === 'live' && isEligibleCtvUid(nextOrder.ctvUid)) {
              loyaltyReversal = await reverseCtvLoyaltyInTx(tx, env, {
                ctvUid: nextOrder.ctvUid,
                orderCode: nextOrder.orderCode,
                sourceCtvRequestId: nextOrder.sourceCtvRequestId || '',
                loyaltyCycle: curCycle,
                roomNights: creditedNights,
                pointsToReverse,
                tiers: loyaltyCfg.tiers,
                reason,
                actorEmail: actor.email,
                dataEnv: 'live'
              });
            } else {
              loyaltyReversal = { mode: REVERSAL_MODES.REVERSE_NOW, pilotFirewallSkipped: orderEnv === 'pilot' };
            }
            nextOrder.loyaltyCycle = curCycle + 1;
            nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.NONE;
            nextOrder.creditedRoomNights = 0;
            nextOrder.graceUntilEpochSec = 0;
          }
        } else if (curState === OPS_LOYALTY_STATES.PENDING_CREDIT) {
          nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.NONE;
        }
      }
    } else {
      nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0) - allocAmount);
    }

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_reverse_allocation',
      entityType: 'allocation',
      entityId: allocationId,
      dataEnv: orderEnv,
      detail: {
        txId: alloc.txId,
        orderCode: alloc.orderCode,
        amount: allocAmount,
        direction,
        reversalMode,
        reason,
        nextLoyaltySyncState: syncedOrder.loyaltySyncState
      }
    });

    tx.flush();
    return { allocation: updatedAlloc, transaction: updatedTx, order: syncedOrder, loyaltyReversal };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    allocation: txResult.allocation,
    transaction: txResult.transaction,
    order: txResult.order,
    loyaltyReversal: txResult.loyaltyReversal
  }, 200, corsHeaders);
}

async function handleResolveGraceOrder(env, saToken, actor, body, nowIso, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'MISSING_ORDER_CODE', message: 'Thieu ma don hang (orderCode).' }, 400, corsHeaders);
  }

  const decision = String(body?.decision || '').trim().toUpperCase();
  if (decision !== 'REVERSE_NOW' && decision !== 'KEEP_CREDITED') {
    return jsonResponse(
      { ok: false, error: 'INVALID_DECISION', message: 'decision bat buoc la REVERSE_NOW hoac KEEP_CREDITED.' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(body?.reason || '', 400);
  if (reason.length < 3) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Bat buoc nhap ly do xu ly an han (toi thieu 3 ky tu).' },
      400,
      corsHeaders
    );
  }

  const loyaltyCfg = decision === 'REVERSE_NOW'
    ? await loadLoyaltyConfig(env, saToken, fetcher)
    : { pointsPerRoomNight: 1, tiers: DEFAULT_TIERS };

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const ordMap = await tx.batchGet([ordDocName]);
    const ordSnap = ordMap.get(ordDocName);
    if (!ordSnap?.exists || !ordSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    enforceOrderNotLocked(order);

    if (order.loyaltySyncState !== OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW) {
      throw Object.assign(
        new Error('Don hang khong o trang thai REVERSAL_PENDING_REVIEW.'),
        { status: 409, code: 'ORDER_NOT_IN_GRACE_REVIEW' }
      );
    }

    const orderEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const nextOrder = { ...order };
    let loyaltyReversal = null;

    if (decision === 'REVERSE_NOW') {
      const curCycle = Math.max(1, Math.floor(Number(nextOrder.loyaltyCycle) || 1));
      const creditedNights = Math.max(0, Math.floor(Number(nextOrder.creditedRoomNights ?? getOrderRoomNights(nextOrder)) || 0));
      const pointsToReverse = Math.round(creditedNights * loyaltyCfg.pointsPerRoomNight);

      if (orderEnv === 'live' && isEligibleCtvUid(nextOrder.ctvUid)) {
        loyaltyReversal = await reverseCtvLoyaltyInTx(tx, env, {
          ctvUid: nextOrder.ctvUid,
          orderCode: nextOrder.orderCode,
          sourceCtvRequestId: nextOrder.sourceCtvRequestId || '',
          loyaltyCycle: curCycle,
          roomNights: creditedNights,
          pointsToReverse,
          tiers: loyaltyCfg.tiers,
          reason,
          actorEmail: actor.email,
          dataEnv: 'live'
        });
      } else {
        loyaltyReversal = { decision: 'REVERSE_NOW', pilotFirewallSkipped: orderEnv === 'pilot' };
      }

      nextOrder.loyaltyCycle = curCycle + 1;
      nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.NONE;
      nextOrder.creditedRoomNights = 0;
      nextOrder.graceUntilEpochSec = 0;
    } else {
      // KEEP_CREDITED
      nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.CREDITED;
      nextOrder.graceUntilEpochSec = 0;
    }

    nextOrder.graceResolvedAt = nowIso;
    nextOrder.graceResolvedBy = actor.email;
    nextOrder.graceResolution = decision;
    nextOrder.graceResolutionReason = reason;

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_resolve_grace',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: orderEnv,
      detail: {
        decision,
        reason,
        nextLoyaltySyncState: syncedOrder.loyaltySyncState,
        nextLoyaltyCycle: syncedOrder.loyaltyCycle
      }
    });

    tx.flush();
    return { order: syncedOrder, loyaltyReversal };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    decision,
    loyaltyReversal: txResult.loyaltyReversal
  }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  if (!canReconcile(auth.actor)) {
    return jsonResponse(
      { ok: false, error: 'RECONCILE_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen doi soat sao ke.' },
      403,
      corsHeaders
    );
  }

  const action = String(body?.action || '').trim().toLowerCase();
  const nowMs = Number(context.nowMs || Date.now());
  const nowIso = new Date(nowMs).toISOString();

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'list_transactions') {
      return await handleListTransactions(env, auth.saToken, config, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'import_transactions') {
      return await handleImportTransactions(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'allocate') {
      return await handleAllocate(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'drain_pending_loyalty') {
      return await handleDrainPendingLoyalty(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'reverse_allocation') {
      return await handleReverseAllocation(env, auth.saToken, auth.actor, body, nowMs, nowIso, fetcher, corsHeaders);
    }
    if (action === 'resolve_grace_order') {
      return await handleResolveGraceOrder(env, auth.saToken, auth.actor, body, nowIso, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
