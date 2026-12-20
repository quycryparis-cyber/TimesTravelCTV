/**
 * Times Travel CTV v6.8.2 — Ops System Config, Sharded Index Rebuild & Go-Live 7-Gate API (functions/api/ops-config.js)
 * Actions:
 *   - bootstrap: returns { ok: true, actor, config, indexStamp, allowedMailboxes }
 *   - rebuild_order_index: SuperAdmin/Manager paginated cursor rebuild of ops_order_index (<= 50 subrequests)
 *   - save_finance_live_config: SuperAdmin/Accountant saves dynamic financeLiveConfig to ops_system_config/default
 *   - update_counter_seed: SuperAdmin/Accountant sets startNumber & isLockedByAccountant for live counters
 *   - golive_status: aggregates live counters, suppliers, mailboxes & config and evaluates Go-Live 7 Gates
 *   - promote_pilot_to_live: enforces 7/7 gates (412 PRECONDITION_FAILED if any fails), promotes pilot -> live preserving 100% suppliers
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_ORDER_TYPES,
  cleanOpsDocId,
  encodeOrderIndexEntry,
  getVnDateParts,
  hashOrderCode,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  VOUCHER_SCOPES,
  VOUCHER_TYPES,
  evaluateGoLive7Gates
} from '../_lib/opsFinanceSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  syncOrderAndIndexInTx,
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

function canManageFinanceConfig(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isAccountant);
}

function sanitizePrefix(raw, fallback) {
  const clean = sanitizeOpsText(raw || '', 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || fallback;
}

function normalizeEmailList(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,;\n]/);
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const clean = String(item || '').trim().toLowerCase();
    if (!clean || !clean.includes('@') || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeBankAccounts(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.forEach((item, idx) => {
    if (typeof item === 'string') {
      const label = sanitizeOpsText(item, 160);
      if (!label) return;
      out.push({
        id: cleanOpsDocId(`ba_${idx + 1}`, 48),
        label,
        bankName: label,
        accountNumber: '',
        accountHolder: '',
        branch: '',
        currency: 'VND',
        active: true
      });
      return;
    }
    if (!item || typeof item !== 'object') return;
    const bankName = sanitizeOpsText(item.bankName || item.label || item.name || '', 120);
    const accountNumber = sanitizeOpsText(item.accountNumber || item.accountNo || '', 64);
    const label = sanitizeOpsText(item.label || `${bankName}${accountNumber ? ` - ${accountNumber}` : ''}`, 180);
    if (!label && !bankName && !accountNumber) return;
    out.push({
      id: cleanOpsDocId(item.id || `ba_${idx + 1}`, 48) || `ba_${idx + 1}`,
      label,
      bankName,
      accountNumber,
      accountHolder: sanitizeOpsText(item.accountHolder || item.ownerName || '', 120),
      branch: sanitizeOpsText(item.branch || '', 80),
      currency: sanitizeOpsText(item.currency || 'VND', 12).toUpperCase() || 'VND',
      active: item.active !== false
    });
  });
  return out;
}

function normalizeExpenseCategories(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,;\n]/);
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const label = sanitizeOpsText(item, 120);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

function normalizeFinanceLiveConfig(prevCfg = {}, patch = {}) {
  const merged = { ...(prevCfg && typeof prevCfg === 'object' ? prevCfg : {}), ...(patch && typeof patch === 'object' ? patch : {}) };
  const rawVat = Number(merged.vatRate);
  let vatRate = 0;
  if (Number.isFinite(rawVat) && rawVat > 0) {
    vatRate = rawVat > 1 && rawVat <= 30
      ? Math.round(rawVat * 100) / 10000
      : Math.max(0, Math.min(0.3, rawVat));
  }

  const rawVatMethod = String(merged.vatMethod || 'margin_included').trim().toLowerCase();
  const vatMethod = ['margin_included', 'gross_included', 'excluded'].includes(rawVatMethod)
    ? rawVatMethod
    : 'margin_included';

  const rawSalesPct = merged.salesCommissionRatePct;
  const salesCommissionRatePct = (rawSalesPct === null || rawSalesPct === undefined || rawSalesPct === '')
    ? null
    : (Number.isFinite(Number(rawSalesPct)) ? Math.max(0, Math.min(100, Number(rawSalesPct))) : null);

  const rawRetainPct = merged.companyRetainPct;
  let companyRetainPct = null;
  if (rawRetainPct !== null && rawRetainPct !== undefined && rawRetainPct !== '' && Number.isFinite(Number(rawRetainPct))) {
    companyRetainPct = Math.max(0, Math.min(100, Number(rawRetainPct)));
  } else if (salesCommissionRatePct !== null) {
    companyRetainPct = Math.round((100 - salesCommissionRatePct) * 100) / 100;
  }

  const approvers = normalizeEmailList(merged.lockApproverEmails);
  if (!approvers.length) approvers.push(SUPER_ADMIN_EMAIL);

  return {
    voucherPrefixPt: sanitizePrefix(merged.voucherPrefixPt, 'PT'),
    voucherPrefixPc: sanitizePrefix(merged.voucherPrefixPc, 'PC'),
    voucherTemplateApproved: merged.voucherTemplateApproved === true,
    bankAccounts: normalizeBankAccounts(merged.bankAccounts),
    vatRuleConfigured: merged.vatRuleConfigured === true,
    vatRate,
    vatMethod,
    commissionRuleConfigured: merged.commissionRuleConfigured === true,
    salesCommissionRatePct,
    companyRetainPct,
    lockApproverEmails: approvers,
    expenseCategories: normalizeExpenseCategories(merged.expenseCategories),
    mstLookupUrl: sanitizeOpsText(merged.mstLookupUrl || '', 300),
    allowPreviewOnlyOnGoLive: merged.allowPreviewOnlyOnGoLive === true
  };
}

function validateAllowedMstLookupUrl(rawUrl, env = null) {
  const raw = sanitizeOpsText(rawUrl || '', 300);
  if (!raw) return { ok: true, value: '' };
  if (raw.toLowerCase() === 'disabled' || raw.toLowerCase() === 'off') {
    return { ok: true, value: raw.toLowerCase() };
  }
  const allowedHosts = new Set(['api.vietqr.io']);
  const extra = String(env?.OPS_MST_ALLOWED_HOSTS || '').trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const h = part.trim().toLowerCase();
      if (h && /^[a-z0-9.-]+$/.test(h) && !/^\d+\.\d+\.\d+\.\d+$/.test(h)) allowedHosts.add(h);
    }
  }
  try {
    const probe = raw.replace(/\{taxCode\}/g, '0100100100').replace(/\{mst\}/g, '0100100100');
    const parsed = new URL(probe);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return { ok: false, value: '' };
    if (parsed.port && parsed.port !== '443') return { ok: false, value: '' };
    const host = parsed.hostname.toLowerCase();
    if (/^\[.*\]$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return { ok: false, value: '' };
    if (!allowedHosts.has(host)) return { ok: false, value: '' };
    return { ok: true, value: raw };
  } catch {
    return { ok: false, value: '' };
  }
}

async function handleSaveFinanceLiveConfig(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'FINANCE_CONFIG_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen cap nhat cau hinh tai chinh.' },
      403,
      corsHeaders
    );
  }

  const patch = (body?.financeLiveConfig && typeof body.financeLiveConfig === 'object')
    ? body.financeLiveConfig
    : (body || {});
  if (patch.mstLookupUrl !== undefined) {
    const check = validateAllowedMstLookupUrl(patch.mstLookupUrl, env);
    if (!check.ok) {
      return jsonResponse(
        { ok: false, error: 'INVALID_MST_LOOKUP_URL', message: 'URL tra cuu MST chi cho phep HTTPS tren mien duoc phe duyet (mac dinh api.vietqr.io).' },
        400,
        corsHeaders
      );
    }
  }
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};
    const nextFinanceCfg = normalizeFinanceLiveConfig(existing.financeLiveConfig, patch);

    tx.set(
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      'default',
      {
        ...existing,
        financeLiveConfig: nextFinanceCfg,
        updatedBy: actor.email,
        updatedAt: nowIso
      }
    );

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_finance_live_config',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        voucherPrefixPt: nextFinanceCfg.voucherPrefixPt,
        voucherPrefixPc: nextFinanceCfg.voucherPrefixPc,
        voucherTemplateApproved: nextFinanceCfg.voucherTemplateApproved,
        bankAccountsCount: nextFinanceCfg.bankAccounts.length,
        vatRuleConfigured: nextFinanceCfg.vatRuleConfigured,
        commissionRuleConfigured: nextFinanceCfg.commissionRuleConfigured,
        lockApproversCount: nextFinanceCfg.lockApproverEmails.length
      }
    });

    return nextFinanceCfg;
  }, { fetcher });

  return jsonResponse({ ok: true, financeLiveConfig: saved }, 200, corsHeaders);
}

async function handleUpdateCounterSeed(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'FINANCE_CONFIG_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen dat so bat dau bo dem.' },
      403,
      corsHeaders
    );
  }

  const config = await loadOpsSystemConfig(env, saToken, fetcher);
  const allowedPrefixes = new Set([
    'TIMESBK',
    'TIMESDVL',
    'TIMESTD',
    'PT',
    'PC',
    sanitizePrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT'),
    sanitizePrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC')
  ]);

  const prefix = sanitizePrefix(body?.prefix || '', '');
  if (!prefix || !allowedPrefixes.has(prefix)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_COUNTER_PREFIX', allowedPrefixes: Array.from(allowedPrefixes) },
      400,
      corsHeaders
    );
  }

  const startNumber = Math.floor(Number(body?.startNumber) || 0);
  if (!Number.isFinite(startNumber) || startNumber < 1) {
    return jsonResponse(
      { ok: false, error: 'INVALID_START_NUMBER', message: 'So bat dau bo dem phai la so nguyen >= 1.' },
      400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'pilot' ? 'pilot' : 'live';
  const lockFlag = body?.isLockedByAccountant !== undefined
    ? Boolean(body.isLockedByAccountant)
    : Boolean(body?.lockByAccountant);
  const counterId = `${targetEnv}_${prefix}`;
  const nowIso = new Date().toISOString();

  const counterDoc = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName)?.data || {};
    const prevSeq = Number(existing.currentSeq);

    if (
      targetEnv === 'live'
      && existing.isLockedByAccountant === true
      && Number.isFinite(prevSeq)
      && prevSeq >= startNumber
      && !actor.isSuperAdmin
    ) {
      throw Object.assign(
        new Error('Bo dem live da khoa va da phat sinh so lon hon hoac bang startNumber.'),
        { status: 409, code: 'COUNTER_ALREADY_ADVANCED' }
      );
    }

    const nextDoc = {
      counterId,
      dataEnv: targetEnv,
      prefix,
      startNumber,
      currentSeq: Number.isFinite(prevSeq) && prevSeq >= 0 ? prevSeq : 0,
      isLockedByAccountant: lockFlag,
      lockedBy: lockFlag ? actor.email : '',
      lockedAt: lockFlag ? nowIso : '',
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COUNTERS, counterId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_counter_seed',
      entityType: 'counter',
      entityId: counterId,
      dataEnv: targetEnv,
      detail: { prefix, startNumber, isLockedByAccountant: lockFlag }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({ ok: true, counterId, counter: counterDoc }, 200, corsHeaders);
}

async function gatherGoLiveStatus(env, saToken, fetcher, { allowPreviewOnlyOnGoLive = false } = {}) {
  const [config, counterList, supplierList, mailList] = await Promise.all([
    loadOpsSystemConfig(env, saToken, fetcher),
    fsListCollection(env, saToken, OPS_COLLECTIONS.COUNTERS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 1000 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const liveCounters = [];
  for (const row of (counterList?.docs || [])) {
    const d = row?.data || {};
    const id = String(d.counterId || row.id || '');
    const isLive = d.dataEnv === 'live' || id.startsWith('live_');
    if (!isLive) continue;
    const prefix = String(d.prefix || id.replace(/^live_/i, '')).toUpperCase();
    liveCounters.push({
      counterId: id,
      dataEnv: 'live',
      prefix,
      startNumber: Number(d.startNumber) || 0,
      currentSeq: Number(d.currentSeq) || 0,
      isLockedByAccountant: d.isLockedByAccountant === true
    });
  }

  const supplierDocs = Array.isArray(supplierList?.docs) ? supplierList.docs : [];
  const suppliersCount = supplierDocs.length;
  let verifiedSupplierEmailsCount = 0;
  for (const row of supplierDocs) {
    const s = row?.data || {};
    if (s.emailVerified === true) {
      verifiedSupplierEmailsCount += 1;
    }
  }

  let activeCompanyMailboxesCount = 0;
  for (const row of (mailList?.docs || [])) {
    const m = row?.data || {};
    const email = String(m.companyEmail || m.email || row.id || '').trim().toLowerCase();
    const status = String(m.status || 'active').trim().toLowerCase();
    if (
      email.endsWith('@timestravel.vn')
      && m.active !== false
      && m.verified !== false
      && status !== 'revoked'
      && status !== 'disabled'
      && status !== 'disconnected'
    ) {
      activeCompanyMailboxesCount += 1;
    }
  }

  const effectiveAllowPreview = Boolean(
    allowPreviewOnlyOnGoLive === true
    || config.financeLiveConfig?.allowPreviewOnlyOnGoLive === true
  );

  const evaluation = evaluateGoLive7Gates({
    counters: liveCounters,
    financeLiveConfig: config.financeLiveConfig,
    suppliersCount,
    verifiedSupplierEmailsCount,
    hasOauthMasterKey: config.hasOauthMasterKey,
    activeCompanyMailboxesCount,
    allowPreviewOnlyOnGoLive: effectiveAllowPreview
  });

  return {
    config,
    liveCounters,
    metrics: {
      suppliersCount,
      verifiedSupplierEmailsCount,
      hasOauthMasterKey: config.hasOauthMasterKey,
      activeCompanyMailboxesCount,
      allowPreviewOnlyOnGoLive: effectiveAllowPreview
    },
    evaluation
  };
}

async function handleGoLiveStatus(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'FINANCE_CONFIG_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen xem bang kiem Go-Live.' },
      403,
      corsHeaders
    );
  }

  const status = await gatherGoLiveStatus(env, saToken, fetcher, {
    allowPreviewOnlyOnGoLive: body?.allowPreviewOnlyOnGoLive === true
  });

  return jsonResponse({
    ok: true,
    activeDataEnv: status.config.activeDataEnv,
    counterMode: status.config.counterMode,
    goLiveVerifiedAt: status.config.goLiveVerifiedAt,
    metrics: status.metrics,
    counters: status.liveCounters,
    financeLiveConfig: status.config.financeLiveConfig,
    evaluation: status.evaluation,
    ...status.evaluation
  }, 200, corsHeaders);
}

async function handlePromotePilotToLive(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'FINANCE_CONFIG_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen chuyen moi truong Go-Live.' },
      403,
      corsHeaders
    );
  }

  const status = await gatherGoLiveStatus(env, saToken, fetcher, {
    allowPreviewOnlyOnGoLive: body?.allowPreviewOnlyOnGoLive === true
  });

  if (!status.evaluation.allPassed) {
    return jsonResponse(
      {
        ok: false,
        error: 'PRECONDITION_FAILED',
        message: `Chua dat du ${status.evaluation.totalGates}/${status.evaluation.totalGates} cong Go-Live (${status.evaluation.passedCount}/${status.evaluation.totalGates}).`,
        passedCount: status.evaluation.passedCount,
        totalGates: status.evaluation.totalGates,
        gates: status.evaluation.gates,
        failedGates: status.evaluation.failedGates
      },
      412,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const canSendLiveMail = Boolean(status.metrics.hasOauthMasterKey && status.metrics.activeCompanyMailboxesCount >= 1);

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};

    // Strictly update ops_system_config/default ONLY — 100% of ops_suppliers (328 NCC + emailVerified) remain untouched!
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', {
      ...existing,
      activeDataEnv: 'live',
      counterMode: 'live_locked',
      gmailSendMode: canSendLiveMail ? (existing.gmailSendMode || 'preview_only') : 'preview_only',
      goLiveVerifiedAt: nowIso,
      goLivePromotedBy: actor.email,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'promote_pilot_to_live',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: 'live',
      detail: {
        suppliersPreserved: status.metrics.suppliersCount,
        verifiedSupplierEmailsCount: status.metrics.verifiedSupplierEmailsCount,
        passedCount: status.evaluation.passedCount,
        totalGates: status.evaluation.totalGates,
        canSendLiveMail
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    activeDataEnv: 'live',
    counterMode: 'live_locked',
    goLiveVerifiedAt: nowIso,
    suppliersPreserved: status.metrics.suppliersCount,
    verifiedSupplierEmailsCount: status.metrics.verifiedSupplierEmailsCount,
    gates: status.evaluation.gates,
    failedGates: []
  }, 200, corsHeaders);
}

async function handleSeedPilotV684Demo(env, saToken, actor, fetcher, corsHeaders) {
  const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher);
  if (sysCfg.activeDataEnv !== 'pilot') {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_ONLY_ACTION',
        message: 'Chi cho phep khoi tao du lieu mau v6.8.4 khi moi truong dang la Pilot.'
      },
      403,
      corsHeaders
    );
  }

  if (!actor.isSuperAdmin && !actor.isManager && !actor.isAccountant) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chi SuperAdmin, Quan ly hoac Ke toan moi duoc tao du lieu mau Pilot.'
      },
      403,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const vn = getVnDateParts();
  const ym = vn.ym;
  const commitDocId = 'pilot_KS0001';
  const kpiDocId = `pilot_${ym}`;
  const orderCode = `TIMESBK9901${vn.yy}`;
  const itemId = 'item_pilot_demo_missing_net_1';

  const opexSpecs = [
    {
      voucherNo: 'PC_PILOT_OPEX_SALARY',
      opexGroup: OPEX_GROUPS.SALARY,
      amount: 45000000,
      note: 'Chi phí lương & phụ cấp tháng hiện tại (Pilot Demo)'
    },
    {
      voucherNo: 'PC_PILOT_OPEX_OFFICE',
      opexGroup: OPEX_GROUPS.OFFICE,
      amount: 18000000,
      note: 'Thuê văn phòng & điện nước tháng hiện tại (Pilot Demo)'
    },
    {
      voucherNo: 'PC_PILOT_OPEX_MARKETING',
      opexGroup: OPEX_GROUPS.MARKETING,
      amount: 12000000,
      note: 'Chạy quảng cáo & truyền thông tháng hiện tại (Pilot Demo)'
    },
    {
      voucherNo: 'PC_PILOT_OPEX_OTHER',
      opexGroup: OPEX_GROUPS.OTHER,
      amount: 6500000,
      note: 'Chi phí vận hành & phần mềm khác (Pilot Demo)'
    }
  ];

  const dummyStaffSpecs = [
    {
      staffId: 'NV901',
      fullName: 'Nguyễn Minh Thử (Pilot)',
      role: 'sales',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      email: 'nv901.sales@pilot.timestravel.test',
      referralCode: 'NV901SA'
    },
    {
      staffId: 'NV902',
      fullName: 'Trần Thu Thảo (Pilot)',
      role: 'ops_operator',
      branch: 'Phú Thọ',
      branchCode: 'VPPT',
      email: 'nv902.ops@pilot.timestravel.test',
      referralCode: 'NV902OP'
    },
    {
      staffId: 'NV903',
      fullName: 'Lê Hoàng Nam (Pilot)',
      role: 'ops_manager',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      email: 'nv903.mgr@pilot.timestravel.test',
      referralCode: 'NV903MG'
    }
  ];

  const seeded = await runFirestoreTransaction(env, saToken, async (tx) => {
    const existingNames = [
      fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, commitDocId),
      fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, kpiDocId),
      fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode),
      fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, itemId),
      ...opexSpecs.map((o) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, o.voucherNo)),
      ...dummyStaffSpecs.map((s) => fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, s.staffId))
    ];
    const snapMap = await tx.batchGet(existingNames);

    // 1. Hotel Commit contract + 1 LOCK batch in ops_supplier_commits
    const prevCommit = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, commitDocId))?.data || null;
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, commitDocId, {
      commitId: commitDocId,
      supplierCode: 'KS0001',
      supplierName: 'Shilla Monogram Đà Nẵng',
      dataEnv: 'pilot',
      hasCommitContract: true,
      totalCommitQuota: 120,
      unit: 'phòng',
      contractTitle: 'Hợp đồng Commit Pilot Demo — Shilla Monogram Đà Nẵng',
      approvalStatus: 'approved',
      approvedBy: actor.email,
      approvedAt: prevCommit?.approvedAt || nowIso,
      lockBatches: [
        {
          lockId: 'LOCK_PILOT_DEMO_01',
          codeRef: 'LOCKSHILLA01',
          supplierCodeRef: 'LOCKSHILLA01',
          roomName: 'Superior Garden View',
          rooms: 10,
          checkIn: `${ym}-15`,
          checkOut: `${ym}-18`,
          status: 'active',
          confirmed: true,
          note: 'Lô phòng LOCK mẫu nghiệm thu v6.8.4 (Pilot)'
        }
      ],
      isDemoSeed: true,
      createdAt: prevCommit?.createdAt || nowIso,
      createdBy: prevCommit?.createdBy || actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    });

    // 2. Current-month KPI targets in ops_kpi_targets
    const prevKpi = snapMap.get(fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, kpiDocId))?.data || null;
    tx.set(OPS_COLLECTIONS.KPI_TARGETS, kpiDocId, {
      targetId: kpiDocId,
      dataEnv: 'pilot',
      periodYm: ym,
      ym,
      companyRevenueTarget: 1500000000,
      companyProfitTarget: 240000000,
      companyOrdersTarget: 120,
      byBranch: {
        'VPĐN': { revenueTarget: 600000000, profitTarget: 96000000, ordersTarget: 48 },
        VPPT: { revenueTarget: 350000000, profitTarget: 56000000, ordersTarget: 28 },
        VPHN: { revenueTarget: 400000000, profitTarget: 64000000, ordersTarget: 32 },
        ONLINE: { revenueTarget: 150000000, profitTarget: 24000000, ordersTarget: 12 }
      },
      isDemoSeed: true,
      createdAt: prevKpi?.createdAt || nowIso,
      createdBy: prevKpi?.createdBy || actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    });

    // 3. 4 sample OpEx PC vouchers (strictly voucherScope='operating_expense' & orderCode='')
    for (const spec of opexSpecs) {
      const prevV = snapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, spec.voucherNo))?.data || null;
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, spec.voucherNo, {
        voucherNo: spec.voucherNo,
        voucherType: VOUCHER_TYPES.PAYMENT,
        voucherScope: VOUCHER_SCOPES.OPERATING_EXPENSE,
        opexGroup: spec.opexGroup,
        category: OPEX_GROUP_LABELS[spec.opexGroup] || 'Chi phí vận hành',
        orderCode: '',
        amount: spec.amount,
        voucherDate: vn.isoDate,
        periodYm: ym,
        paymentMethod: 'bank_transfer',
        payerOrReceiver: 'Quỹ vận hành Times Travel (Pilot)',
        branch: 'Đà Nẵng',
        branchCode: 'VPĐN',
        note: spec.note,
        status: 'active',
        dataEnv: 'pilot',
        isDemoSeed: true,
        createdAt: prevV?.createdAt || nowIso,
        createdBy: prevV?.createdBy || actor.email,
        updatedAt: nowIso,
        updatedBy: actor.email
      });
    }

    // 4. 3 dummy staff profiles (isPilotDummy: true, @pilot.timestravel.test)
    for (const st of dummyStaffSpecs) {
      const prevS = snapMap.get(fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, st.staffId))?.data || null;
      tx.set(OPS_COLLECTIONS.STAFF_PROFILES, st.staffId, {
        ...(prevS || {}),
        staffId: st.staffId,
        dataEnv: 'pilot',
        fullName: st.fullName,
        role: st.role,
        staffRole: st.role,
        branch: st.branch,
        office: st.branch,
        branchCode: st.branchCode,
        email: st.email,
        linkedEmails: [st.email],
        linkedUids: Array.isArray(prevS?.linkedUids) ? prevS.linkedUids : [],
        referralCode: st.referralCode,
        status: 'active',
        emailVerified: true,
        isSharedMailbox: false,
        isPilotDummy: true,
        isDemoSeed: true,
        createdAt: prevS?.createdAt || nowIso,
        createdBy: prevS?.createdBy || actor.email,
        updatedAt: nowIso,
        updatedBy: actor.email
      });
    }

    // 5. 1 sample missing-NET Pilot order for testing Lan Anh's 1-click commission approval
    const prevOrderSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    const prevOrder = prevOrderSnap?.exists ? (prevOrderSnap.data || {}) : null;
    const prevItem = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, itemId))?.data || null;

    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, {
      itemId,
      orderCode,
      dataEnv: 'pilot',
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Shilla Monogram Đà Nẵng',
      title: 'Shilla Monogram Đà Nẵng',
      checkIn: `${ym}-20`,
      checkOut: `${ym}-22`,
      nights: 2,
      roomsCount: 2,
      totalRooms: 2,
      totalRoomNights: 4,
      adults: 4,
      children: 0,
      infants: 0,
      roomSummary: 'Superior Garden View (2 phòng)',
      roomLines: [
        {
          label: 'Superior Garden View',
          roomName: 'Superior Garden View',
          qty: 2,
          nights: 2,
          unitNet: null,
          netStatus: 'missing',
          lineTotal: null
        }
      ],
      surcharges: [],
      itemNetTotal: 0,
      netMissingCount: 1,
      missingLines: ['Shilla Monogram Đà Nẵng · Superior Garden View'],
      supplierCodeRef: 'SHILLA-DEMO-01',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isDemoSeed: true,
      createdAt: prevItem?.createdAt || nowIso,
      updatedAt: nowIso
    });

    const demoOrder = {
      ...(prevOrder || {}),
      orderCode,
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv: 'pilot',
      status: OPS_ITEM_STATUSES.CONFIRMED,
      guestRepName: 'Khách Demo Thiếu NET (Pilot)',
      guestPhone: '0905000901',
      ctvName: 'CTV Pilot Demo',
      salesEmail: 'nv901.sales@pilot.timestravel.test',
      salesName: 'Nguyễn Minh Thử (Pilot)',
      salesStaffId: 'NV901',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      primaryServiceName: 'Shilla Monogram Đà Nẵng',
      primarySupplierCodeRef: 'SHILLA-DEMO-01',
      itemIds: [itemId],
      itemCount: 1,
      checkIn: `${ym}-20`,
      checkOut: `${ym}-22`,
      totalRooms: 2,
      totalRoomNights: 4,
      totalReceivable: 18500000,
      actualReceived: 18500000,
      remainingReceivable: 0,
      totalNet: 0,
      totalPayable: 0,
      actualPaid: 0,
      netMissingCount: 1,
      hasCompleteNet: false,
      orderProfit: null,
      isLocked: false,
      commissionStatus: 'pending',
      loyaltySyncState: 'NONE',
      isDemoSeed: true,
      createdAt: prevOrder?.createdAt || nowIso,
      createdBy: prevOrder?.createdBy || actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    };

    await syncOrderAndIndexInTx(tx, env, demoOrder, { isNew: !prevOrder });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'seed_pilot_v684_demo',
      entityType: 'system_config',
      entityId: 'pilot_v684_demo',
      dataEnv: 'pilot',
      detail: {
        commitDocId,
        kpiDocId,
        opexVoucherNos: opexSpecs.map((o) => o.voucherNo),
        dummyStaffIds: dummyStaffSpecs.map((s) => s.staffId),
        missingNetOrderCode: orderCode
      }
    });

    return {
      commitDocId,
      kpiDocId,
      opexVoucherNos: opexSpecs.map((o) => o.voucherNo),
      dummyStaffIds: dummyStaffSpecs.map((s) => s.staffId),
      missingNetOrderCode: orderCode
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv: 'pilot',
    idempotent: true,
    seeded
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
    const errHeaders = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    if (action === 'bootstrap') {
      return await handleBootstrap(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'rebuild_order_index') {
      return await handleRebuildOrderIndex(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'save_finance_live_config') {
      return await handleSaveFinanceLiveConfig(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'update_counter_seed') {
      return await handleUpdateCounterSeed(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'golive_status') {
      return await handleGoLiveStatus(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'promote_pilot_to_live') {
      return await handlePromotePilotToLive(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'seed_pilot_v684_demo') {
      return await handleSeedPilotV684Demo(env, auth.saToken, auth.actor, fetcher, corsHeaders);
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
