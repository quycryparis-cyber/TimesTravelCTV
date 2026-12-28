/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — Wave 0)
 * Atomic In-Transaction CRM Customer-Sales Link Sync Helper (functions/_lib/crmSyncHelper.js)
 * Guarantees:
 *   - WeakMap<tx, Map<docName, obj>> overlay prevents lost updates when multiple orders for the same
 *     customer+sales mutate inside a single raw Firestore transaction.
 *   - Uses Single Source of Truth `computeCrmOrderContribution` & `aggregateCrmOrdersMetrics` from opsSchema.js
 *     so Danh sách, Hồ sơ, Công nợ, Đơn hàng, and Excel 5-col match with 0đ drift.
 *   - NEVER writes legacy `'outside_web'` into CRM `ops_customer_sales_links.sourceChannel`.
 *   - Pure acyclic dependency on opsSchema.js only (safe for opsFirestore.js to import).
 */
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  sanitizeOpsText,
  getVnDateParts,
  normalizeCrmCustomerSource,
  computeCrmOrderContribution,
  aggregateCrmOrdersMetrics
} from './opsSchema.js';

const TX_LINK_OVERLAY = new WeakMap();
const MAX_CRM_CASH_EVENTS = 60;

function resolveProjectId(env = {}) {
  return String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv').trim() || 'timestravelctv';
}

function buildFsDocName(env, collection, docId) {
  return `projects/${resolveProjectId(env)}/databases/(default)/documents/${collection}/${docId}`;
}

export function cleanSalesEmailKey(email) {
  return cleanOpsDocId(String(email || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'), 64);
}

export function buildCustomerSalesLinkDocId(dataEnv, customerId, salesEmail) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cid = cleanOpsDocId(customerId || '', 64);
  const sk = cleanSalesEmailKey(salesEmail);
  if (!cid || !sk) return '';
  return `${envTag}__${cid}__${sk}`;
}

export function resolveOrderCrmLinkMeta(order, env = {}) {
  if (!order || typeof order !== 'object') {
    return { linkId: '', docName: '', dataEnv: 'pilot', customerId: '', salesEmail: '' };
  }
  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const customerId = cleanOpsDocId(order.customerId || '', 64);
  const salesEmail = String(order.salesEmail || '').trim().toLowerCase();
  const linkId = buildCustomerSalesLinkDocId(dataEnv, customerId, salesEmail);
  const docName = linkId ? buildFsDocName(env, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId) : '';
  return { linkId, docName, dataEnv, customerId, salesEmail };
}

export function resolveOrderCrmLinkDocName(order, env = {}) {
  return resolveOrderCrmLinkMeta(order, env).docName;
}

function getTxOverlayMap(tx) {
  if (!tx || typeof tx !== 'object') return new Map();
  let map = TX_LINK_OVERLAY.get(tx);
  if (!map) {
    map = new Map();
    TX_LINK_OVERLAY.set(tx, map);
  }
  return map;
}

function normalizeEventDateIso(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) return getVnDateParts(ms).isoDate;
  return getVnDateParts().isoDate;
}

/**
 * Append or update a compact cash event `{ id, type: 'RECEIPT'|'REFUND', date: 'YYYY-MM-DD', amountVnd }`
 * on `order.crmCashEvents` (deduped by `id`, sorted by `date` asc then `id` asc, capped at 60 items).
 * Pure helper: returns the new array without mutating the input array.
 */
export function appendCrmCashEvent(orderOrEvents = {}, event = {}) {
  const existingList = Array.isArray(orderOrEvents)
    ? orderOrEvents
    : (Array.isArray(orderOrEvents?.crmCashEvents) ? orderOrEvents.crmCashEvents : []);

  const byId = new Map();
  for (const item of existingList) {
    if (!item || typeof item !== 'object') continue;
    const id = cleanOpsDocId(item.id || '', 80);
    if (!id) continue;
    const type = String(item.type || '').trim().toUpperCase() === 'REFUND' ? 'REFUND' : 'RECEIPT';
    const date = normalizeEventDateIso(item.date || '');
    const amountVnd = Math.max(0, Math.round(Number(item.amountVnd ?? item.amount) || 0));
    if (amountVnd <= 0) continue;
    byId.set(id, { id, type, date, amountVnd });
  }

  if (event && typeof event === 'object') {
    const evId = cleanOpsDocId(event.id || '', 80);
    if (evId) {
      const evType = String(event.type || '').trim().toUpperCase() === 'REFUND' ? 'REFUND' : 'RECEIPT';
      const evDate = normalizeEventDateIso(event.date || '');
      const evAmt = Math.max(0, Math.round(Number(event.amountVnd ?? event.amount) || 0));
      if (evAmt <= 0 || event.voided === true || event.deleted === true) {
        byId.delete(evId);
      } else {
        byId.set(evId, { id: evId, type: evType, date: evDate, amountVnd: evAmt });
      }
    }
  }

  const sorted = Array.from(byId.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );
  if (sorted.length <= MAX_CRM_CASH_EVENTS) return sorted;
  return sorted.slice(sorted.length - MAX_CRM_CASH_EVENTS);
}

/**
 * Recompute an `ops_customer_sales_links` document from its full order list (for self-healing & backfill).
 * Uses `aggregateCrmOrdersMetrics` from opsSchema.js to guarantee 0đ drift.
 */
export function recomputeCustomerLinkFromOrders(orders = [], existingLink = {}) {
  const prev = existingLink && typeof existingLink === 'object' ? existingLink : {};
  const agg = aggregateCrmOrdersMetrics(orders);
  const rawSource = prev.sourceChannel || prev.customerSource || '';
  const sourceChannelKey = normalizeCrmCustomerSource(rawSource, { returnKey: true, defaultKey: 'personal' });
  const sourceChannelLabel = normalizeCrmCustomerSource(sourceChannelKey);

  return {
    ...prev,
    sourceChannel: sourceChannelKey,
    sourceChannelLabel,
    ordersCount: agg.ordersCount,
    validOrdersCount: agg.ordersCount,
    totalRevenueVnd: agg.totalRevenueVnd,
    actualReceivedVnd: agg.actualReceivedVnd,
    customerRefundPaidVnd: agg.customerRefundPaidVnd,
    remainingDebtVnd: agg.remainingDebtVnd,
    pendingRefundVnd: agg.pendingRefundVnd,
    totalProfitVnd: agg.completeNetProfitVnd,
    completeNetProfitVnd: agg.completeNetProfitVnd,
    completeNetOrdersCount: agg.completeNetOrdersCount,
    pendingNetCount: agg.pendingNetCount,
    pendingNetOrdersCount: agg.pendingNetCount,
    lastOrderAt: agg.lastOrderAt || prev.lastOrderAt || '',
    lastOrderCode: agg.lastOrderCode || prev.lastOrderCode || ''
  };
}

function zeroContribution() {
  return {
    counted: false,
    ordersCount: 0,
    totalRevenueVnd: 0,
    actualReceivedVnd: 0,
    customerRefundPaidVnd: 0,
    remainingDebtVnd: 0,
    pendingRefundVnd: 0,
    hasCompleteNet: true,
    pendingNetCount: 0,
    completeNetProfitVnd: 0
  };
}

function resolveDefaultSourceKeyForOrder(order, prevLink) {
  const prevRaw = prevLink?.sourceChannel || prevLink?.customerSource || '';
  if (prevRaw && String(prevRaw).trim().toLowerCase() !== 'outside_web') {
    return normalizeCrmCustomerSource(prevRaw, { returnKey: true, defaultKey: 'personal' });
  }
  if (order?.customerSource) {
    return normalizeCrmCustomerSource(order.customerSource, { returnKey: true, defaultKey: 'personal' });
  }
  if (order?.sourceCtvRequestId) {
    return 'online_web';
  }
  const orderSrc = String(order?.sourceChannel || '').trim().toLowerCase();
  if (orderSrc && orderSrc !== 'outside_web') {
    return normalizeCrmCustomerSource(orderSrc, { returnKey: true, defaultKey: 'personal' });
  }
  return 'personal';
}

function applyContributionDeltaToLink(prevLink, meta, { sub = null, add = null, orderForMeta = null, nowIso = new Date().toISOString() }) {
  const prev = prevLink && typeof prevLink === 'object' ? prevLink : {};
  const s = sub || zeroContribution();
  const a = add || zeroContribution();

  const prevCompleteOrders = prev.completeNetOrdersCount !== undefined
    ? Number(prev.completeNetOrdersCount) || 0
    : Math.max(0, (Number(prev.ordersCount) || 0) - (Number(prev.pendingNetCount ?? prev.pendingNetOrdersCount) || 0));
  const subComplete = s.counted && s.hasCompleteNet ? 1 : 0;
  const addComplete = a.counted && a.hasCompleteNet ? 1 : 0;

  const ordersCount = Math.max(0, Math.round((Number(prev.ordersCount) || 0) - s.ordersCount + a.ordersCount));
  const totalRevenueVnd = Math.max(0, Math.round((Number(prev.totalRevenueVnd) || 0) - s.totalRevenueVnd + a.totalRevenueVnd));
  const actualReceivedVnd = Math.max(0, Math.round((Number(prev.actualReceivedVnd) || 0) - s.actualReceivedVnd + a.actualReceivedVnd));
  const customerRefundPaidVnd = Math.max(0, Math.round((Number(prev.customerRefundPaidVnd) || 0) - s.customerRefundPaidVnd + a.customerRefundPaidVnd));
  const remainingDebtVnd = Math.max(0, Math.round((Number(prev.remainingDebtVnd) || 0) - s.remainingDebtVnd + a.remainingDebtVnd));
  const pendingRefundVnd = Math.max(0, Math.round((Number(prev.pendingRefundVnd) || 0) - s.pendingRefundVnd + a.pendingRefundVnd));
  // Profit can legitimately be negative (loss/incident orders) -> NEVER clamp to 0!
  const prevProfit = Number(prev.completeNetProfitVnd ?? prev.totalProfitVnd) || 0;
  const completeNetProfitVnd = Math.round(prevProfit - s.completeNetProfitVnd + a.completeNetProfitVnd);
  const completeNetOrdersCount = Math.max(0, Math.round(prevCompleteOrders - subComplete + addComplete));
  const pendingNetCount = Math.max(0, Math.round((Number(prev.pendingNetCount ?? prev.pendingNetOrdersCount) || 0) - s.pendingNetCount + a.pendingNetCount));

  const sourceChannelKey = resolveDefaultSourceKeyForOrder(orderForMeta, prev);
  const sourceChannelLabel = normalizeCrmCustomerSource(sourceChannelKey);

  const ordTs = a.counted && orderForMeta
    ? String(orderForMeta.bookedAt || orderForMeta.createdAt || nowIso)
    : '';
  const prevLastAt = String(prev.lastOrderAt || '');
  const nextLastAt = ordTs && (!prevLastAt || ordTs >= prevLastAt) ? ordTs : prevLastAt;
  const nextLastCode = ordTs && (!prevLastAt || ordTs >= prevLastAt)
    ? String(orderForMeta.orderCode || prev.lastOrderCode || '')
    : String(prev.lastOrderCode || '');

  return {
    ...prev,
    linkId: meta.linkId,
    dataEnv: meta.dataEnv,
    customerId: meta.customerId,
    salesEmail: meta.salesEmail,
    salesName: sanitizeOpsText(orderForMeta?.salesName || prev.salesName || '', 80),
    aliasName: sanitizeOpsText(prev.aliasName || orderForMeta?.ctvName || orderForMeta?.guestRepName || '', 120),
    sourceChannel: sourceChannelKey,
    sourceChannelLabel,
    ordersCount,
    validOrdersCount: ordersCount,
    totalRevenueVnd,
    actualReceivedVnd,
    customerRefundPaidVnd,
    remainingDebtVnd,
    pendingRefundVnd,
    totalProfitVnd: completeNetProfitVnd,
    completeNetProfitVnd,
    completeNetOrdersCount,
    pendingNetCount,
    pendingNetOrdersCount: pendingNetCount,
    lastOrderAt: nextLastAt,
    lastOrderCode: nextLastCode,
    linkedAt: prev.linkedAt || nowIso,
    updatedAt: nowIso,
    active: prev.active !== false
  };
}

/**
 * Atomic In-Transaction delta sync for `ops_customer_sales_links`.
 * Called directly from `syncOrderAndIndexInTx` so all 5 order/cash mutation pathways
 * stay 100% synchronized with 0 double-count and 0 extra HTTP subrequests on the common path.
 */
export async function applyOrderDeltaToCustomerLinkInTx(tx, {
  prevOrder = null,
  nextOrder = null,
  env = {},
  nowIso = new Date().toISOString(),
  snapMap = null
} = {}) {
  const prevMeta = resolveOrderCrmLinkMeta(prevOrder, env);
  const nextMeta = resolveOrderCrmLinkMeta(nextOrder, env);

  if (!prevMeta.docName && !nextMeta.docName) {
    return { updated: false, prevLinkId: '', nextLinkId: '', prevLink: null, nextLink: null };
  }

  const overlay = getTxOverlayMap(tx);
  const readLinkDoc = async (docName) => {
    if (!docName) return null;
    if (overlay.has(docName)) return overlay.get(docName);
    if (snapMap && snapMap.has(docName)) {
      const snap = snapMap.get(docName);
      const data = snap?.exists ? (snap.data || {}) : null;
      overlay.set(docName, data);
      return data;
    }
    const fetched = await tx.batchGet([docName]);
    const snap = fetched.get(docName);
    const data = snap?.exists ? (snap.data || {}) : null;
    overlay.set(docName, data);
    return data;
  };

  const prevContrib = prevOrder ? computeCrmOrderContribution(prevOrder) : zeroContribution();
  const nextContrib = nextOrder ? computeCrmOrderContribution(nextOrder) : zeroContribution();

  // Common path: same customer + same sales (0 extra batchGet when nextLinkDocName was bundled in snapMap)
  if (prevMeta.docName && prevMeta.docName === nextMeta.docName) {
    const existing = await readLinkDoc(nextMeta.docName);
    // Skip creating a brand-new link document when both prev and next are completely uncounted (e.g. draft_unsent)
    if (!existing && !prevContrib.counted && !nextContrib.counted && nextContrib.pendingRefundVnd === 0 && prevContrib.pendingRefundVnd === 0) {
      return { updated: false, prevLinkId: prevMeta.linkId, nextLinkId: nextMeta.linkId, prevLink: null, nextLink: null };
    }
    const updatedLink = applyContributionDeltaToLink(existing, nextMeta, {
      sub: prevContrib,
      add: nextContrib,
      orderForMeta: nextOrder,
      nowIso
    });
    overlay.set(nextMeta.docName, updatedLink);
    tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, nextMeta.linkId, updatedLink);
    return {
      updated: true,
      prevLinkId: prevMeta.linkId,
      nextLinkId: nextMeta.linkId,
      prevLink: null,
      nextLink: updatedLink
    };
  }

  // Cross-link path: customerId or salesEmail added, removed, or reassigned
  let updatedPrevLink = null;
  let updatedNextLink = null;

  if (prevMeta.docName && (prevContrib.counted || prevContrib.pendingRefundVnd > 0 || prevContrib.actualReceivedVnd > 0)) {
    const existingPrev = await readLinkDoc(prevMeta.docName);
    if (existingPrev) {
      updatedPrevLink = applyContributionDeltaToLink(existingPrev, prevMeta, {
        sub: prevContrib,
        add: zeroContribution(),
        orderForMeta: prevOrder,
        nowIso
      });
      overlay.set(prevMeta.docName, updatedPrevLink);
      tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, prevMeta.linkId, updatedPrevLink);
    }
  }

  if (nextMeta.docName) {
    const existingNext = await readLinkDoc(nextMeta.docName);
    if (existingNext || nextContrib.counted || nextContrib.pendingRefundVnd > 0) {
      updatedNextLink = applyContributionDeltaToLink(existingNext, nextMeta, {
        sub: zeroContribution(),
        add: nextContrib,
        orderForMeta: nextOrder,
        nowIso
      });
      overlay.set(nextMeta.docName, updatedNextLink);
      tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, nextMeta.linkId, updatedNextLink);
    }
  }

  return {
    updated: Boolean(updatedPrevLink || updatedNextLink),
    prevLinkId: prevMeta.linkId,
    nextLinkId: nextMeta.linkId,
    prevLink: updatedPrevLink,
    nextLink: updatedNextLink
  };
}
