/**
 * Times Travel CTV v6.8.1 — Ops System Config & Sharded Index Rebuild API (functions/api/ops-config.js)
 * Actions:
 *   - bootstrap: returns { ok: true, actor, config, indexStamp, allowedMailboxes }
 *   - rebuild_order_index: SuperAdmin/Manager paginated cursor rebuild of ops_order_index (<= 50 subrequests)
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  encodeOrderIndexEntry,
  hashOrderCode,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';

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

function canActorSendFromMailbox(actor, credDoc) {
  if (!credDoc || typeof credDoc !== 'object') return false;
  if (credDoc.active === false || credDoc.verified === false) return false;
  const status = String(credDoc.status || 'active').trim().toLowerCase();
  if (status === 'revoked' || status === 'disabled' || status === 'disconnected') return false;
  if (actor?.permissions?.ops_email_send === false) return false;

  const boxEmail = String(credDoc.companyEmail || credDoc.email || '').trim().toLowerCase();
  if (!boxEmail || !boxEmail.endsWith('@timestravel.vn')) return false;

  const scope = String(credDoc.mailboxScope || 'personal').trim().toLowerCase();
  if (scope !== 'personal' && scope !== 'shared_desk') return false;

  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  if (!actorEmail) return false;

  const allowedLoginEmails = Array.isArray(credDoc.allowedLoginEmails)
    ? credDoc.allowedLoginEmails.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [];
  const allowedSenders = Array.isArray(credDoc.allowedSenders)
    ? credDoc.allowedSenders.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (allowedLoginEmails.includes(actorEmail) || allowedSenders.includes(actorEmail)) return true;

  if (scope === 'personal') {
    const ownerLogin = String(credDoc.ownerLoginEmail || credDoc.ownerEmail || boxEmail).trim().toLowerCase();
    if (ownerLogin === actorEmail) return true;
  }
  return false;
}

function toSafeMailboxView(docId, credDoc, actor) {
  const email = String(credDoc.companyEmail || credDoc.email || docId || '').trim().toLowerCase();
  const isShared = credDoc.isShared === true || String(credDoc.mailboxScope || '').toLowerCase() === 'shared_desk';
  const ownerLogin = String(credDoc.ownerLoginEmail || credDoc.ownerEmail || email).trim().toLowerCase();
  return {
    mailboxId: docId,
    email,
    displayName: sanitizeOpsText(credDoc.displayName || credDoc.label || email, 120),
    mailboxScope: String(credDoc.mailboxScope || (isShared ? 'shared_desk' : 'personal')),
    isShared,
    isOwn: email === actor.email || ownerLogin === actor.email,
    status: String(credDoc.status || 'active').trim().toLowerCase(),
    connectedAt: credDoc.connectedAt || credDoc.createdAt || '',
    lastSyncedAt: credDoc.lastSyncedAt || ''
  };
}

async function handleBootstrap(env, saToken, actor, fetcher, corsHeaders) {
  const [config, stampDoc, mailList] = await Promise.all([
    loadOpsSystemConfig(env, saToken, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'index_stamp', fetcher).catch(() => null),
    fsListCollection(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const stampData = stampDoc?.data || {};
  const indexStamp = {
    pilotRev: Number(stampData.pilotRev || 0),
    liveRev: Number(stampData.liveRev || 0),
    updatedAt: String(stampData.updatedAt || '')
  };

  const allowedMailboxes = [];
  const seenEmails = new Set();
  for (const row of (mailList?.docs || [])) {
    const d = row?.data || {};
    const merged = { ...d, email: d.email || d.companyEmail || row.id };
    if (!canActorSendFromMailbox(actor, merged)) continue;
    const view = toSafeMailboxView(row.id, merged, actor);
    if (!view.email || seenEmails.has(view.email)) continue;
    seenEmails.add(view.email);
    allowedMailboxes.push(view);
  }
  allowedMailboxes.sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || a.email.localeCompare(b.email));

  return jsonResponse({
    ok: true,
    actor,
    config,
    indexStamp,
    allowedMailboxes
  }, 200, corsHeaders);
}

async function handleRebuildOrderIndex(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!actor.isSuperAdmin && !actor.isManager) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi SuperAdmin hoac Quan ly moi co quyen tai dung chi muc don hang.' },
      403,
      corsHeaders
    );
  }

  const config = await loadOpsSystemConfig(env, saToken, fetcher);
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const pageSize = Math.min(300, Math.max(10, Math.floor(Number(body?.pageSize) || 200)));
  // Keep subrequest count safely under Cloudflare Workers 50-subrequest limit:
  // Auth + config (~3) + list pages (<=5) + 1 transaction (3) = <= 11 subrequests per call.
  const maxPages = Math.min(5, Math.max(1, Math.floor(Number(body?.maxPages) || 2)));
  const startCursor = String(body?.pageToken || '').trim();
  const isFirstBatch = !startCursor && body?.resetManifest !== false;

  const matchedOrders = [];
  let scannedOrders = 0;
  let cursor = startCursor;
  let pagesRead = 0;
  let hasMore = false;

  while (pagesRead < maxPages) {
    const page = await fsListCollection(
      env,
      saToken,
      OPS_COLLECTIONS.ORDERS,
      { pageSize, pageToken: cursor },
      fetcher
    );
    pagesRead += 1;
    const docs = Array.isArray(page?.docs) ? page.docs : [];
    scannedOrders += docs.length;
    for (const d of docs) {
      const order = d?.data || {};
      const orderCode = String(order.orderCode || d.id || '').trim().toUpperCase();
      if (!orderCode) continue;
      const orderEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
      if (orderEnv !== targetEnv) continue;
      matchedOrders.push({ ...order, orderCode, dataEnv: targetEnv });
    }
    cursor = String(page?.nextPageToken || '').trim();
    if (!cursor) {
      hasMore = false;
      break;
    }
    hasMore = true;
  }

  const nowIso = new Date().toISOString();
  const manifestId = `${targetEnv}_manifest`;
  const activeBucketIds = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketIds.push(`${targetEnv}_active_${i}`);
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const manifestName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, manifestId);
    const activeNames = activeBucketIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, id));

    // Pre-collect known month shards from orders so we can batch-read when merging
    const preKnownMonthShards = new Set();
    for (const o of matchedOrders) {
      if (o.indexMonthShard && String(o.indexMonthShard).startsWith(`${targetEnv}_m_`)) {
        preKnownMonthShards.add(String(o.indexMonthShard));
      } else {
        const ym = String(o.createdAt || nowIso).slice(0, 7).replace('-', '');
        if (/^\d{6}$/.test(ym)) preKnownMonthShards.add(`${targetEnv}_m_${ym}_p1`);
      }
    }

    const toRead = [manifestName, ...activeNames];
    if (!isFirstBatch) {
      for (const sId of preKnownMonthShards) {
        toRead.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, sId));
      }
    }
    const snapMap = await tx.batchGet(toRead);

    const prevManifest = !isFirstBatch ? (snapMap.get(manifestName)?.data || {}) : {};
    const monthParts = !isFirstBatch && prevManifest.monthParts && typeof prevManifest.monthParts === 'object'
      ? JSON.parse(JSON.stringify(prevManifest.monthParts))
      : {};

    const monthShardMap = new Map();
    if (!isFirstBatch) {
      for (const sId of preKnownMonthShards) {
        const d = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, sId))?.data;
        if (d && d.entries && typeof d.entries === 'object') {
          monthShardMap.set(sId, { ...d.entries });
        }
      }
    }

    const activeMap = new Map();
    for (const bId of activeBucketIds) {
      if (isFirstBatch) {
        activeMap.set(bId, {});
      } else {
        const d = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, bId))?.data;
        activeMap.set(bId, d && d.entries && typeof d.entries === 'object' ? { ...d.entries } : {});
      }
    }

    let indexedCount = 0;
    for (const o of matchedOrders) {
      const orderCode = o.orderCode;
      const ymRaw = String(o.createdAt || nowIso).slice(0, 7).replace('-', '');
      const ym = /^\d{6}$/.test(ymRaw) ? ymRaw : nowIso.slice(0, 7).replace('-', '');

      let monthShard = o.indexMonthShard && String(o.indexMonthShard).startsWith(`${targetEnv}_m_`)
        ? String(o.indexMonthShard)
        : '';

      if (!monthShard) {
        let part = Math.max(1, Number(monthParts[ym]?.activePart) || 1);
        let candidateId = `${targetEnv}_m_${ym}_p${part}`;
        let entries = monthShardMap.get(candidateId) || {};
        if (!entries[orderCode] && Object.keys(entries).length >= OPS_CONSTANTS.MAX_ORDERS_PER_SHARD_PART) {
          part += 1;
          candidateId = `${targetEnv}_m_${ym}_p${part}`;
          entries = monthShardMap.get(candidateId) || {};
        }
        monthShard = candidateId;
      }

      if (!monthShardMap.has(monthShard)) monthShardMap.set(monthShard, {});
      const encoded = encodeOrderIndexEntry(o);
      const mEntries = monthShardMap.get(monthShard);
      mEntries[orderCode] = encoded;

      const partMatch = /_p(\d+)$/.exec(monthShard);
      const partNum = partMatch ? Math.max(1, Number(partMatch[1])) : 1;
      const prevMeta = monthParts[ym] || { activePart: 1, activeCount: 0, totalParts: 1 };
      monthParts[ym] = {
        activePart: Math.max(partNum, Number(prevMeta.activePart) || 1),
        activeCount: Object.keys(mEntries).length,
        totalParts: Math.max(partNum, Number(prevMeta.totalParts) || 1)
      };

      const activeBucket = o.indexActiveBucket && activeMap.has(o.indexActiveBucket)
        ? o.indexActiveBucket
        : `${targetEnv}_active_${hashOrderCode(orderCode)}`;
      const isArchived = o.isLocked === true && (
        o.status === OPS_ITEM_STATUSES.COMPLETED || o.status === OPS_ITEM_STATUSES.CANCELLED
      );
      const bEntries = activeMap.get(activeBucket);
      if (isArchived) {
        delete bEntries[orderCode];
      } else {
        bEntries[orderCode] = encoded;
      }
      indexedCount += 1;
    }

    // Write month shards (guard Firestore 500 writes/tx cap)
    let shardsUpdated = 0;
    for (const [shardId, entries] of monthShardMap.entries()) {
      const ymMatch = /_m_(\d{6})_p\d+$/.exec(shardId);
      tx.set(OPS_COLLECTIONS.ORDER_INDEX, shardId, {
        shardId,
        dataEnv: targetEnv,
        ym: ymMatch ? ymMatch[1] : '',
        count: Object.keys(entries).length,
        entries,
        updatedAt: nowIso
      });
      shardsUpdated += 1;
    }

    // Write all 4 active buckets
    for (const [bucketId, entries] of activeMap.entries()) {
      tx.set(OPS_COLLECTIONS.ORDER_INDEX, bucketId, {
        shardId: bucketId,
        dataEnv: targetEnv,
        count: Object.keys(entries).length,
        entries,
        updatedAt: nowIso
      });
      shardsUpdated += 1;
    }

    const totalOrders = isFirstBatch
      ? indexedCount
      : Math.max(0, Number(prevManifest.totalOrders) || 0) + indexedCount;

    const manifestOut = {
      dataEnv: targetEnv,
      monthParts,
      totalOrders,
      lastRebuiltAt: nowIso,
      lastRebuiltBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ORDER_INDEX, manifestId, manifestOut);

    const rev = Date.now();
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'index_stamp', {
      [`${targetEnv}Rev`]: rev,
      updatedAt: nowIso
    }, { updateMask: [`${targetEnv}Rev`, 'updatedAt'] });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'rebuild_order_index',
      entityType: 'order_index',
      entityId: manifestId,
      dataEnv: targetEnv,
      detail: { scannedOrders, indexedCount, pagesRead, shardsUpdated, hasMore }
    });

    return { indexedCount, shardsUpdated, manifest: manifestOut, rev };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    done: !hasMore,
    nextPageToken: hasMore ? cursor : '',
    pagesRead,
    scannedOrders,
    indexedOrders: txResult.indexedCount,
    shardsUpdated: txResult.shardsUpdated,
    manifest: txResult.manifest,
    indexRev: txResult.rev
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

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    if (action === 'bootstrap') {
      return await handleBootstrap(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'rebuild_order_index') {
      return await handleRebuildOrderIndex(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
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
