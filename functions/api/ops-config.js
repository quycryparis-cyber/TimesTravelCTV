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
import { isAllowedOrigin, jsonResponse, sha256HexEdge, timingSafeEqualStr } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_ORDER_TYPES,
  DEFAULT_NOTIFICATION_THRESHOLDS,
  buildCommentDocId,
  buildSenderHistoryDocId,
  buildVatDocId,
  cleanOpsDocId,
  encodeOrderIndexEntry,
  getVnDateParts,
  hashOrderCode,
  isAutoFillEligibleSupplierEmailStatus,
  normalizeNotificationThresholds,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  ACCOUNT_GROUPS,
  BUSINESS_CATEGORIES,
  DEFAULT_FOUNDER_KILL_SWITCHES,
  EXTENDED_VOUCHER_TYPES,
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  VOUCHER_SCOPES,
  VOUCHER_TYPES,
  computeFundLedgerDelta,
  evaluateGoLive7Gates,
  evaluateLiveAccessPolicy,
  normalizeCommissionPolicyPayload,
  normalizeFounderKillSwitches
} from '../_lib/opsFinanceSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  resolveOpsActor,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona,
  loadOpsSystemConfig,
  getSaToken,
  fsGetDoc,
  fsListCollection,
  fsDrainCollection,
  fsDocName,
  runFirestoreTransaction,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';

export const COMPANY_BRAND_LOGO_MAX_BYTES = 250 * 1024;
const ALLOWED_BRAND_LOGO_MIME_RE = /^data:image\/(png|webp|jpeg|jpg|svg\+xml);(base64|utf8|charset=utf-8),([\s\S]+)$/i;
const SVG_DANGEROUS_RE = /<script\b|<iframe\b|<object\b|<embed\b|<foreignObject\b|\bon[a-z]+\s*=|javascript\s*:/i;

function decodeBase64BytesCount(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return -1;
  const padding = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

export function validateCompanyBrandLogoDataUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: true, logoDataUrl: '', bytes: 0, mimeType: '' };
  const m = ALLOWED_BRAND_LOGO_MIME_RE.exec(s);
  if (!m) {
    return {
      ok: false,
      error: 'INVALID_BRAND_LOGO_FORMAT',
      message: 'Logo không hợp lệ. Chỉ chấp nhận PNG, SVG hoặc WebP (Data URL hợp lệ).'
    };
  }
  const subtype = m[1].toLowerCase();
  const encoding = m[2].toLowerCase();
  const payload = m[3];
  let byteLen = 0;

  if (encoding === 'base64') {
    byteLen = decodeBase64BytesCount(payload);
    if (byteLen <= 0) {
      return {
        ok: false,
        error: 'INVALID_BRAND_LOGO_FORMAT',
        message: 'Dữ liệu Base64 của logo không hợp lệ.'
      };
    }
    if (byteLen > COMPANY_BRAND_LOGO_MAX_BYTES) {
      return {
        ok: false,
        error: 'BRAND_LOGO_TOO_LARGE',
        message: 'Logo vượt quá giới hạn tối đa 250KB. Vui lòng nén nhỏ hơn.'
      };
    }
    if (subtype === 'svg+xml') {
      let decodedSvg = '';
      try {
        decodedSvg = atob(payload.replace(/\s+/g, ''));
      } catch {
        return {
          ok: false,
          error: 'INVALID_BRAND_LOGO_FORMAT',
          message: 'Logo SVG không thể giải mã.'
        };
      }
      if (!/<svg[\s>]/i.test(decodedSvg) || SVG_DANGEROUS_RE.test(decodedSvg)) {
        return {
          ok: false,
          error: 'INVALID_BRAND_LOGO_SVG',
          message: 'Logo SVG chứa nội dung không an toàn hoặc không đúng chuẩn SVG.'
        };
      }
    }
    const cleanDataUrl = `data:image/${subtype};base64,${payload.replace(/\s+/g, '')}`;
    return { ok: true, logoDataUrl: cleanDataUrl, bytes: byteLen, mimeType: `image/${subtype}` };
  }

  if (subtype !== 'svg+xml') {
    return {
      ok: false,
      error: 'INVALID_BRAND_LOGO_FORMAT',
      message: 'Ảnh PNG/WebP phải ở định dạng Data URL base64 hợp lệ.'
    };
  }
  let decodedUtf8 = '';
  try {
    decodedUtf8 = decodeURIComponent(payload);
  } catch {
    decodedUtf8 = payload;
  }
  byteLen = new TextEncoder().encode(decodedUtf8).length;
  if (byteLen <= 0 || !/<svg[\s>]/i.test(decodedUtf8) || SVG_DANGEROUS_RE.test(decodedUtf8)) {
    return {
      ok: false,
      error: 'INVALID_BRAND_LOGO_SVG',
      message: 'Logo SVG chứa nội dung không an toàn hoặc không đúng chuẩn SVG.'
    };
  }
  if (byteLen > COMPANY_BRAND_LOGO_MAX_BYTES) {
    return {
      ok: false,
      error: 'BRAND_LOGO_TOO_LARGE',
      message: 'Logo vượt quá giới hạn tối đa 250KB. Vui lòng nén nhỏ hơn.'
    };
  }
  return { ok: true, logoDataUrl: s, bytes: byteLen, mimeType: 'image/svg+xml' };
}

export function canManageCompanyBrandLogo(actor) {
  if (!actor || isPilotPersonaReadOnly(actor) || actor.pilotPersonaActive || actor.isPersonaPreview === true) {
    return false;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
  ) {
    return true;
  }
  const roleStr = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return roleStr === 'super_admin' || roleStr === 'admin' || roleStr === 'founder';
}

export function extractCompanyBrandLogoFromDocs(config = {}, rawDocData = {}) {
  const raw = rawDocData && typeof rawDocData === 'object' ? rawDocData : {};
  const nested = raw.companyBrandLogo && typeof raw.companyBrandLogo === 'object'
    ? raw.companyBrandLogo
    : (config?.companyBrandLogo && typeof config.companyBrandLogo === 'object' ? config.companyBrandLogo : {});
  const rawUrl = String(raw.companyBrandLogoDataUrl ?? nested.logoDataUrl ?? config?.companyBrandLogoDataUrl ?? '').trim();
  const validated = validateCompanyBrandLogoDataUrl(rawUrl);
  return {
    logoDataUrl: validated.ok ? validated.logoDataUrl : '',
    updatedAt: String(raw.companyBrandLogoUpdatedAt || nested.updatedAt || ''),
    updatedBy: String(raw.companyBrandLogoUpdatedBy || nested.updatedBy || '')
  };
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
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

function isStrictFounder(actor) {
  if (!actor || isPilotPersonaReadOnly(actor) || actor.pilotPersonaActive) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || String(actor.staffRole || '').trim().toLowerCase() === 'founder'
  );
}

function assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders = {}) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (actor && (actor.pilotPersonaActive || actor.isPersonaPreview === true)) {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_PERSONA_CONFIG_WRITE_FORBIDDEN',
        reason: 'PERSONA_PREVIEW_READ_ONLY',
        message: 'Chế độ xem thử vai trò (Persona) không được phép thay đổi cấu hình hệ thống.'
      },
      403,
      corsHeaders
    );
  }
  return null;
}

function extractKillSwitchesFromDocs(config = {}, rawDocData = {}) {
  const fin = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object'
    ? config.financeLiveConfig
    : {};
  const raw = rawDocData && typeof rawDocData === 'object' ? rawDocData : {};
  const merged = {
    ...DEFAULT_FOUNDER_KILL_SWITCHES,
    ...fin,
    ...raw
  };
  if (typeof raw.killSwitchFinanceWrite === 'boolean') {
    merged.killSwitchFinanceWrite = raw.killSwitchFinanceWrite;
  } else if (typeof fin.killSwitchFinanceWrite === 'boolean') {
    merged.killSwitchFinanceWrite = fin.killSwitchFinanceWrite;
  }
  if (typeof raw.killSwitchRealEmailSend === 'boolean') {
    merged.killSwitchRealEmailSend = raw.killSwitchRealEmailSend;
  } else if (typeof fin.killSwitchRealEmailSend === 'boolean') {
    merged.killSwitchRealEmailSend = fin.killSwitchRealEmailSend;
  }
  return normalizeFounderKillSwitches(merged);
}

function extractNotificationThresholdsFromDocs(config = {}, rawDocData = {}) {
  const raw = rawDocData && typeof rawDocData === 'object' ? rawDocData : {};
  const fin = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object'
    ? config.financeLiveConfig
    : {};
  const candidate = (raw.notificationThresholds && typeof raw.notificationThresholds === 'object')
    ? raw.notificationThresholds
    : ((config?.notificationThresholds && typeof config.notificationThresholds === 'object')
      ? config.notificationThresholds
      : ((raw.financeLiveConfig?.notificationThresholds && typeof raw.financeLiveConfig.notificationThresholds === 'object')
        ? raw.financeLiveConfig.notificationThresholds
        : ((fin.notificationThresholds && typeof fin.notificationThresholds === 'object')
          ? fin.notificationThresholds
          : DEFAULT_NOTIFICATION_THRESHOLDS)));
  return normalizeNotificationThresholds(candidate);
}

export const DEFAULT_BATCH4_SAFETY_SWITCHES = Object.freeze({
  quyOmMailWatcherEnabled: false,
  mbAutoReceiptLiveEnabled: false
});

export const GOLIVE_ROLE_SIGNOFF_KEYS = Object.freeze([
  'ctv_real',
  'sales',
  'payment_accountant_lan_anh',
  'branch_manager'
]);

export const DEFAULT_GOLIVE_ROLE_SIGNOFFS = Object.freeze({
  ctv_real: false,
  sales: false,
  payment_accountant_lan_anh: false,
  branch_manager: false
});

function normalizeGoLiveRoleSignoffs(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of GOLIVE_ROLE_SIGNOFF_KEYS) {
    const val = src[key];
    out[key] = typeof val === 'object' && val !== null ? val.checked === true : val === true;
  }
  return out;
}

function extractGoLiveRoleSignoffsFromDocs(config = {}, rawDocData = {}) {
  const raw = rawDocData && typeof rawDocData === 'object' ? rawDocData : {};
  const fin = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object'
    ? config.financeLiveConfig
    : {};
  const candidate = (raw.roleSignoffs && typeof raw.roleSignoffs === 'object')
    ? raw.roleSignoffs
    : ((config?.roleSignoffs && typeof config.roleSignoffs === 'object')
      ? config.roleSignoffs
      : ((raw.financeLiveConfig?.roleSignoffs && typeof raw.financeLiveConfig.roleSignoffs === 'object')
        ? raw.financeLiveConfig.roleSignoffs
        : ((fin.roleSignoffs && typeof fin.roleSignoffs === 'object') ? fin.roleSignoffs : {})));
  const metaCandidate = (raw.roleSignoffMeta && typeof raw.roleSignoffMeta === 'object')
    ? raw.roleSignoffMeta
    : ((config?.roleSignoffMeta && typeof config.roleSignoffMeta === 'object') ? config.roleSignoffMeta : {});
  return {
    roleSignoffs: normalizeGoLiveRoleSignoffs(candidate),
    roleSignoffMeta: metaCandidate && typeof metaCandidate === 'object' ? metaCandidate : {}
  };
}

export function buildWebPushClientConfig(env = {}) {
  const rawKey = typeof env?.FCM_WEB_PUSH_VAPID_KEY === 'string'
    ? env.FCM_WEB_PUSH_VAPID_KEY.trim()
    : '';
  // Read-only public Web Push VAPID key strictly from env.FCM_WEB_PUSH_VAPID_KEY (Fail-Closed, 0 private key/secret exposure)
  const isSafePublicKey = Boolean(
    rawKey
    && /^[A-Za-z0-9_=-]{8,256}$/.test(rawKey)
    && !/PRIVATE|BEGIN|SECRET/i.test(rawKey)
  );
  const vapidPublicKey = isSafePublicKey ? rawKey : '';
  return {
    enabled: Boolean(vapidPublicKey),
    vapidPublicKey,
    mode: vapidPublicKey ? 'configured' : 'not_configured'
  };
}

function extractBatch4SafetySwitchesFromDocs(config = {}, rawDocData = {}) {
  const fin = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object'
    ? config.financeLiveConfig
    : {};
  const raw = rawDocData && typeof rawDocData === 'object' ? rawDocData : {};
  const quyOmRaw = raw.quyOmMailWatcherEnabled !== undefined
    ? raw.quyOmMailWatcherEnabled
    : (config?.quyOmMailWatcherEnabled !== undefined
      ? config.quyOmMailWatcherEnabled
      : fin.quyOmMailWatcherEnabled);
  const mbRaw = raw.mbAutoReceiptLiveEnabled !== undefined
    ? raw.mbAutoReceiptLiveEnabled
    : (config?.mbAutoReceiptLiveEnabled !== undefined
      ? config.mbAutoReceiptLiveEnabled
      : fin.mbAutoReceiptLiveEnabled);
  return {
    quyOmMailWatcherEnabled: quyOmRaw === undefined ? DEFAULT_BATCH4_SAFETY_SWITCHES.quyOmMailWatcherEnabled : quyOmRaw === true,
    mbAutoReceiptLiveEnabled: mbRaw === undefined ? DEFAULT_BATCH4_SAFETY_SWITCHES.mbAutoReceiptLiveEnabled : mbRaw === true
  };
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
  const [config, rawCfgDoc, stampDoc, mailList, cutoverDoc] = await Promise.all([
    loadOpsSystemConfig(env, saToken, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'index_stamp', fetcher).catch(() => null),
    fsListCollection(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] })),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AUTO_RESET_2027_DOC_ID, fetcher).catch(() => null)
  ]);

  if (Date.now() >= AUTO_RESET_2027_CUTOFF_MS && cutoverDoc?.data?.status !== 'COMPLETED') {
    await executeAutoReset2027CutoverPass(env, saToken, fetcher, {
      actorEmail: actor?.email || 'system@timestravel.vn',
      maxCollectionsPerPass: 6
    }).catch(() => null);
  }

  const killSwitches = extractKillSwitchesFromDocs(config, rawCfgDoc?.data || {});
  const notificationThresholds = extractNotificationThresholdsFromDocs(config, rawCfgDoc?.data || {});
  const batch4SafetySwitches = extractBatch4SafetySwitchesFromDocs(config, rawCfgDoc?.data || {});
  const { roleSignoffs, roleSignoffMeta } = extractGoLiveRoleSignoffsFromDocs(config, rawCfgDoc?.data || {});
  const companyBrandLogo = extractCompanyBrandLogoFromDocs(config, rawCfgDoc?.data || {});
  const liveAccessPolicy = evaluateLiveAccessPolicy({ ...config, ...killSwitches });
  const webPush = buildWebPushClientConfig(env);
  const enrichedConfig = {
    ...config,
    ...killSwitches,
    ...batch4SafetySwitches,
    killSwitches,
    batch4SafetySwitches,
    roleSignoffs,
    roleSignoffMeta,
    notificationThresholds,
    companyBrandLogo,
    companyBrandLogoDataUrl: companyBrandLogo.logoDataUrl,
    liveAccessPolicy,
    webPush,
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true
  };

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

  const pilotCapabilities = {
    canRunFullOrderFlow: true,
    canSimulateEmailSend: true,
    canAccountantEnterSampleData: Boolean(
      actor?.isSuperAdmin
      || actor?.isAccountant
      || actor?.isPilotAccountant
      || actor?.pilotScopedRole === 'ops_accountant'
    ),
    activeDataEnv: config.activeDataEnv
  };

  return jsonResponse({
    ok: true,
    actor,
    config: enrichedConfig,
    killSwitches,
    ...batch4SafetySwitches,
    batch4SafetySwitches,
    roleSignoffs,
    roleSignoffMeta,
    notificationThresholds,
    companyBrandLogo,
    companyBrandLogoDataUrl: companyBrandLogo.logoDataUrl,
    liveAccessPolicy,
    webPush,
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true,
    indexStamp,
    allowedMailboxes,
    pilotEndToEndReady: true,
    pilotCapabilities
  }, 200, corsHeaders);
}

async function handleGetConfig(env, saToken, actor, fetcher, corsHeaders) {
  const [config, rawCfgDoc] = await Promise.all([
    loadOpsSystemConfig(env, saToken, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null)
  ]);
  const killSwitches = extractKillSwitchesFromDocs(config, rawCfgDoc?.data || {});
  const notificationThresholds = extractNotificationThresholdsFromDocs(config, rawCfgDoc?.data || {});
  const batch4SafetySwitches = extractBatch4SafetySwitchesFromDocs(config, rawCfgDoc?.data || {});
  const { roleSignoffs, roleSignoffMeta } = extractGoLiveRoleSignoffsFromDocs(config, rawCfgDoc?.data || {});
  const companyBrandLogo = extractCompanyBrandLogoFromDocs(config, rawCfgDoc?.data || {});
  const liveAccessPolicy = evaluateLiveAccessPolicy({ ...config, ...killSwitches });
  const webPush = buildWebPushClientConfig(env);
  return jsonResponse({
    ok: true,
    actor,
    config: {
      ...config,
      ...killSwitches,
      ...batch4SafetySwitches,
      killSwitches,
      batch4SafetySwitches,
      roleSignoffs,
      roleSignoffMeta,
      notificationThresholds,
      companyBrandLogo,
      companyBrandLogoDataUrl: companyBrandLogo.logoDataUrl,
      liveAccessPolicy,
      webPush,
      separateCommissionToggleRemoved: true,
      vatIncludedInSalePrice: true
    },
    killSwitches,
    ...batch4SafetySwitches,
    batch4SafetySwitches,
    roleSignoffs,
    roleSignoffMeta,
    notificationThresholds,
    companyBrandLogo,
    companyBrandLogoDataUrl: companyBrandLogo.logoDataUrl,
    liveAccessPolicy,
    webPush,
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true
  }, 200, corsHeaders);
}

async function handleGetPublicBrandLogo(env, fetcher, corsHeaders) {
  try {
    const saToken = await getSaToken(env, fetcher);
    const rawCfgDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
    const brandLogo = extractCompanyBrandLogoFromDocs({}, rawCfgDoc?.data || {});
    return jsonResponse(
      {
        ok: true,
        companyBrandLogo: {
          logoDataUrl: brandLogo.logoDataUrl,
          updatedAt: brandLogo.updatedAt
        },
        companyBrandLogoDataUrl: brandLogo.logoDataUrl
      },
      200,
      { ...corsHeaders, 'Cache-Control': 'no-store' }
    );
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err?.code || 'BRAND_LOGO_LOAD_ERROR', companyBrandLogoDataUrl: '' },
      500,
      corsHeaders
    );
  }
}

async function handleSaveCompanyBrandLogo(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!canManageCompanyBrandLogo(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'BRAND_LOGO_FORBIDDEN',
        message: 'Chỉ Founder / Admin mới có quyền cập nhật hoặc khôi phục Logo Times Travel.'
      },
      403,
      corsHeaders
    );
  }
  const rawInput = body?.reset === true ? '' : String(body?.logoDataUrl ?? body?.companyBrandLogoDataUrl ?? '');
  const validation = validateCompanyBrandLogoDataUrl(rawInput);
  if (!validation.ok) {
    return jsonResponse(
      { ok: false, error: validation.error, message: validation.message },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const logoRecord = {
    logoDataUrl: validation.logoDataUrl,
    updatedAt: nowIso,
    updatedBy: String(actor.email || '')
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', {
      ...existing,
      companyBrandLogoDataUrl: validation.logoDataUrl,
      companyBrandLogoUpdatedAt: nowIso,
      companyBrandLogoUpdatedBy: String(actor.email || ''),
      companyBrandLogo: logoRecord,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_company_brand_logo',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        cleared: !validation.logoDataUrl,
        bytes: validation.bytes,
        mimeType: validation.mimeType
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    companyBrandLogo: logoRecord,
    companyBrandLogoDataUrl: validation.logoDataUrl,
    message: validation.logoDataUrl
      ? 'Đã lưu Logo thương hiệu Times Travel mới cho toàn bộ báo giá gửi khách.'
      : 'Đã khôi phục Logo Times Travel mặc định.'
  }, 200, corsHeaders);
}

function resolveOrderVnBookingInfo(order, nowIso, forceRealign = false) {
  if (!forceRealign && /^\d{4}-\d{2}-\d{2}$/.test(String(order?.bookedDate || ''))) {
    const bookedDate = String(order.bookedDate).slice(0, 10);
    return { bookedDate, ym: bookedDate.slice(0, 7).replace('-', '') };
  }
  const ts = Date.parse(order?.bookedAt || order?.createdAt || nowIso);
  const vn = getVnDateParts(Number.isFinite(ts) ? ts : Date.now());
  return { bookedDate: vn.isoDate, ym: vn.ym.replace('-', '') };
}

async function handleRebuildOrderIndex(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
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
  const realignTimezoneGmt7 = body?.realignTimezoneGmt7 === true;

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

    // Pre-collect known month shards strictly using Vietnam GMT+7 (Asia/Ho_Chi_Minh)
    const preKnownMonthShards = new Set();
    for (const o of matchedOrders) {
      const { ym } = resolveOrderVnBookingInfo(o, nowIso, realignTimezoneGmt7);
      const pinnedShard = o.indexMonthShard && String(o.indexMonthShard).startsWith(`${targetEnv}_m_`)
        ? String(o.indexMonthShard)
        : '';
      const pinnedMatchesYm = pinnedShard && pinnedShard.startsWith(`${targetEnv}_m_${ym}_`);
      if (pinnedShard && (!realignTimezoneGmt7 || pinnedMatchesYm)) {
        preKnownMonthShards.add(pinnedShard);
      } else if (/^\d{6}$/.test(ym)) {
        preKnownMonthShards.add(`${targetEnv}_m_${ym}_p1`);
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
    let realignedCount = 0;
    let excludedDeletedCount = 0;
    for (const o of matchedOrders) {
      const orderCode = o.orderCode;
      const { bookedDate, ym } = resolveOrderVnBookingInfo(o, nowIso, realignTimezoneGmt7);

      const pinnedShard = o.indexMonthShard && String(o.indexMonthShard).startsWith(`${targetEnv}_m_`)
        ? String(o.indexMonthShard)
        : '';
      const pinnedMatchesYm = pinnedShard && pinnedShard.startsWith(`${targetEnv}_m_${ym}_`);
      let monthShard = (pinnedShard && (!realignTimezoneGmt7 || pinnedMatchesYm)) ? pinnedShard : '';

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

      const normalizedOrder = {
        ...o,
        bookedDate,
        indexMonthShard: monthShard
      };

      if (realignTimezoneGmt7 && (o.bookedDate !== bookedDate || o.indexMonthShard !== monthShard)) {
        tx.set(
          OPS_COLLECTIONS.ORDERS,
          orderCode,
          { bookedDate, indexMonthShard: monthShard, updatedAt: nowIso },
          { updateMask: ['bookedDate', 'indexMonthShard', 'updatedAt'] }
        );
        realignedCount += 1;
      }

      if (!monthShardMap.has(monthShard)) monthShardMap.set(monthShard, {});
      const encoded = encodeOrderIndexEntry(normalizedOrder);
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
      const isDeleted = o.isDeleted === true || o.status === 'deleted';
      const isArchived = isDeleted || (o.isLocked === true && (
        o.status === OPS_ITEM_STATUSES.COMPLETED || o.status === OPS_ITEM_STATUSES.CANCELLED
      ));
      const bEntries = activeMap.get(activeBucket);
      if (isArchived) {
        delete bEntries[orderCode];
        if (isDeleted) excludedDeletedCount += 1;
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
      realignedTimezoneGmt7: realignTimezoneGmt7,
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
      detail: {
        scannedOrders,
        indexedCount,
        realignedCount,
        excludedDeletedCount,
        realignTimezoneGmt7,
        pagesRead,
        shardsUpdated,
        hasMore
      }
    });

    return { indexedCount, realignedCount, excludedDeletedCount, shardsUpdated, manifest: manifestOut, rev };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    done: !hasMore,
    nextPageToken: hasMore ? cursor : '',
    pagesRead,
    scannedOrders,
    indexedOrders: txResult.indexedCount,
    realignedCount: txResult.realignedCount,
    excludedDeletedCount: txResult.excludedDeletedCount,
    shardsUpdated: txResult.shardsUpdated,
    manifest: txResult.manifest,
    indexRev: txResult.rev
  }, 200, corsHeaders);
}

function canManageFinanceConfig(actor) {
  if (!actor || isPilotPersonaReadOnly(actor) || actor.pilotPersonaActive) return false;
  if (actor.isSuperAdmin) return true;
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (sub === 'accountant_payment' || sub === 'accountant_tax' || actor.isPaymentAccountant === true || actor.isTaxAccountant === true) {
    return false;
  }
  return Boolean(actor.isAccountant);
}

function canViewFinanceConfig(actor) {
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

export function normalizeFinanceLiveConfig(prevCfg = {}, patch = {}) {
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
    allowPreviewOnlyOnGoLive: merged.allowPreviewOnlyOnGoLive === true,
    commission2027LiveEnabled: merged.commission2027LiveEnabled === true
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
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;

  const patch = (body?.financeLiveConfig && typeof body.financeLiveConfig === 'object')
    ? body.financeLiveConfig
    : (body || {});

  const wantsKillSwitchMutation = (
    body?.killSwitchFinanceWrite !== undefined
    || body?.killSwitchRealEmailSend !== undefined
    || patch?.killSwitchFinanceWrite !== undefined
    || patch?.killSwitchRealEmailSend !== undefined
  );
  if (wantsKillSwitchMutation && !isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FOUNDER_ONLY_KILL_SWITCH',
        message: 'Chi Founder / SuperAdmin moi co quyen bat/tat phanh khan cap.'
      },
      403,
      corsHeaders
    );
  }

  const wantsBatch4SafetyMutation = (
    body?.quyOmMailWatcherEnabled !== undefined
    || body?.mbAutoReceiptLiveEnabled !== undefined
    || patch?.quyOmMailWatcherEnabled !== undefined
    || patch?.mbAutoReceiptLiveEnabled !== undefined
  );
  if (wantsBatch4SafetyMutation && !isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPER_ADMIN_REQUIRED',
        message: 'Chi Founder / SuperAdmin moi co quyen thay doi cong tac an toan Go-Live (Quy Om / MB VietQR).'
      },
      403,
      corsHeaders
    );
  }

  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'FINANCE_CONFIG_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen cap nhat cau hinh tai chinh.' },
      403,
      corsHeaders
    );
  }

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

    const prevKs = extractKillSwitchesFromDocs({ financeLiveConfig: existing.financeLiveConfig }, existing);
    let nextKs = prevKs;
    if (wantsKillSwitchMutation && isStrictFounder(actor)) {
      const rawFinWrite = body?.killSwitchFinanceWrite !== undefined ? body.killSwitchFinanceWrite : patch?.killSwitchFinanceWrite;
      const rawMailSend = body?.killSwitchRealEmailSend !== undefined ? body.killSwitchRealEmailSend : patch?.killSwitchRealEmailSend;
      const rawReason = body?.killSwitchReason !== undefined
        ? body.killSwitchReason
        : (patch?.killSwitchReason !== undefined ? patch.killSwitchReason : prevKs.killSwitchReason);
      nextKs = normalizeFounderKillSwitches({
        killSwitchFinanceWrite: rawFinWrite !== undefined ? Boolean(rawFinWrite) : prevKs.killSwitchFinanceWrite,
        killSwitchRealEmailSend: rawMailSend !== undefined ? Boolean(rawMailSend) : prevKs.killSwitchRealEmailSend,
        killSwitchReason: sanitizeOpsText(rawReason || '', 240),
        killSwitchUpdatedAt: nowIso,
        killSwitchUpdatedBy: actor.email
      });
    }

    const prevBatch4Safety = extractBatch4SafetySwitchesFromDocs({ financeLiveConfig: existing.financeLiveConfig }, existing);
    const nextBatch4Safety = wantsBatch4SafetyMutation && isStrictFounder(actor)
      ? {
          quyOmMailWatcherEnabled: (body?.quyOmMailWatcherEnabled !== undefined
            ? Boolean(body.quyOmMailWatcherEnabled)
            : (patch?.quyOmMailWatcherEnabled !== undefined
              ? Boolean(patch.quyOmMailWatcherEnabled)
              : prevBatch4Safety.quyOmMailWatcherEnabled)),
          mbAutoReceiptLiveEnabled: (body?.mbAutoReceiptLiveEnabled !== undefined
            ? Boolean(body.mbAutoReceiptLiveEnabled)
            : (patch?.mbAutoReceiptLiveEnabled !== undefined
              ? Boolean(patch.mbAutoReceiptLiveEnabled)
              : prevBatch4Safety.mbAutoReceiptLiveEnabled))
        }
      : prevBatch4Safety;

    const nextFinanceWithKs = {
      ...nextFinanceCfg,
      ...nextKs,
      ...nextBatch4Safety,
      separateCommissionToggleRemoved: true
    };
    const rawThresholds = body?.notificationThresholds !== undefined
      ? body.notificationThresholds
      : (patch?.notificationThresholds !== undefined ? patch.notificationThresholds : existing.notificationThresholds);
    const nextNotificationThresholds = normalizeNotificationThresholds(rawThresholds || DEFAULT_NOTIFICATION_THRESHOLDS);

    tx.set(
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      'default',
      {
        ...existing,
        ...nextKs,
        ...nextBatch4Safety,
        notificationThresholds: nextNotificationThresholds,
        financeLiveConfig: nextFinanceWithKs,
        separateCommissionToggleRemoved: true,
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
        lockApproversCount: nextFinanceCfg.lockApproverEmails.length,
        killSwitchFinanceWrite: nextKs.killSwitchFinanceWrite,
        killSwitchRealEmailSend: nextKs.killSwitchRealEmailSend,
        notificationThresholds: nextNotificationThresholds
      }
    });

    return {
      financeLiveConfig: nextFinanceWithKs,
      killSwitches: nextKs,
      batch4SafetySwitches: nextBatch4Safety,
      notificationThresholds: nextNotificationThresholds,
      activeDataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot'
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    financeLiveConfig: saved.financeLiveConfig,
    killSwitches: saved.killSwitches,
    ...saved.batch4SafetySwitches,
    batch4SafetySwitches: saved.batch4SafetySwitches,
    notificationThresholds: saved.notificationThresholds,
    liveAccessPolicy: evaluateLiveAccessPolicy({ activeDataEnv: saved.activeDataEnv, ...saved.killSwitches }),
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true
  }, 200, corsHeaders);
}

async function handleSaveSystemConfig(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;

  const wantsBatch4SafetyMutation = (
    body?.quyOmMailWatcherEnabled !== undefined
    || body?.mbAutoReceiptLiveEnabled !== undefined
    || body?.config?.quyOmMailWatcherEnabled !== undefined
    || body?.config?.mbAutoReceiptLiveEnabled !== undefined
  );
  if (wantsBatch4SafetyMutation && !isStrictFounder(actor)) {
    return jsonResponse(
      { ok: false, error: 'SUPER_ADMIN_REQUIRED', message: 'Chi Founder / SuperAdmin moi co quyen thay doi cong tac an toan Go-Live.' },
      403,
      corsHeaders
    );
  }

  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'SYSTEM_CONFIG_FORBIDDEN', message: 'Chi Quan tri hoac Ke toan moi co quyen cap nhat cau hinh he thong va nguong thong bao.' },
      403,
      corsHeaders
    );
  }

  const rawThresholdsInput = body?.notificationThresholds && typeof body.notificationThresholds === 'object'
    ? body.notificationThresholds
    : (body?.config?.notificationThresholds && typeof body.config.notificationThresholds === 'object'
      ? body.config.notificationThresholds
      : null);

  const nowIso = new Date().toISOString();
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};

    const prevThresholds = extractNotificationThresholdsFromDocs({}, existing);
    const nextNotificationThresholds = rawThresholdsInput
      ? normalizeNotificationThresholds({ ...prevThresholds, ...rawThresholdsInput })
      : prevThresholds;

    const prevSafety = extractBatch4SafetySwitchesFromDocs({}, existing);
    const rawQuyOm = body?.quyOmMailWatcherEnabled !== undefined
      ? body.quyOmMailWatcherEnabled
      : body?.config?.quyOmMailWatcherEnabled;
    const rawMb = body?.mbAutoReceiptLiveEnabled !== undefined
      ? body.mbAutoReceiptLiveEnabled
      : body?.config?.mbAutoReceiptLiveEnabled;
    const nextSafety = {
      quyOmMailWatcherEnabled: rawQuyOm !== undefined ? Boolean(rawQuyOm) : prevSafety.quyOmMailWatcherEnabled,
      mbAutoReceiptLiveEnabled: rawMb !== undefined ? Boolean(rawMb) : prevSafety.mbAutoReceiptLiveEnabled
    };

    const nextDoc = {
      ...existing,
      ...nextSafety,
      notificationThresholds: nextNotificationThresholds,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    if (body?.financeLiveConfig && typeof body.financeLiveConfig === 'object') {
      nextDoc.financeLiveConfig = normalizeFinanceLiveConfig(existing.financeLiveConfig, body.financeLiveConfig);
    }

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_notification_thresholds',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        notificationThresholds: nextNotificationThresholds,
        ...nextSafety
      }
    });

    return {
      doc: nextDoc,
      notificationThresholds: nextNotificationThresholds,
      batch4SafetySwitches: nextSafety,
      activeDataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot'
    };
  }, { fetcher });

  const [config, rawCfgDoc] = await Promise.all([
    loadOpsSystemConfig(env, saToken, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null)
  ]);
  const killSwitches = extractKillSwitchesFromDocs(config, rawCfgDoc?.data || saved.doc);
  const batch4SafetySwitches = extractBatch4SafetySwitchesFromDocs(config, rawCfgDoc?.data || saved.doc);
  const liveAccessPolicy = evaluateLiveAccessPolicy({ ...config, ...killSwitches });

  return jsonResponse({
    ok: true,
    notificationThresholds: saved.notificationThresholds,
    ...batch4SafetySwitches,
    batch4SafetySwitches,
    config: {
      ...config,
      ...killSwitches,
      ...batch4SafetySwitches,
      killSwitches,
      batch4SafetySwitches,
      notificationThresholds: saved.notificationThresholds,
      liveAccessPolicy,
      separateCommissionToggleRemoved: true,
      vatIncludedInSalePrice: true
    },
    killSwitches,
    liveAccessPolicy
  }, 200, corsHeaders);
}

async function handleSetKillSwitches(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FOUNDER_ONLY_KILL_SWITCH',
        message: 'Chi Founder / SuperAdmin moi co quyen bat/tat phanh khan cap.'
      },
      403,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};
    const prevKs = extractKillSwitchesFromDocs({ financeLiveConfig: existing.financeLiveConfig }, existing);

    const nextFinWrite = body?.killSwitchFinanceWrite !== undefined
      ? Boolean(body.killSwitchFinanceWrite)
      : prevKs.killSwitchFinanceWrite;
    const nextRealEmail = body?.killSwitchRealEmailSend !== undefined
      ? Boolean(body.killSwitchRealEmailSend)
      : prevKs.killSwitchRealEmailSend;
    const rawReason = body?.killSwitchReason !== undefined
      ? body.killSwitchReason
      : (body?.reason !== undefined ? body.reason : prevKs.killSwitchReason);

    const nextKs = normalizeFounderKillSwitches({
      killSwitchFinanceWrite: nextFinWrite,
      killSwitchRealEmailSend: nextRealEmail,
      killSwitchReason: sanitizeOpsText(rawReason || '', 240),
      killSwitchUpdatedAt: nowIso,
      killSwitchUpdatedBy: actor.email
    });

    const existingFin = existing.financeLiveConfig && typeof existing.financeLiveConfig === 'object'
      ? existing.financeLiveConfig
      : {};

    tx.set(
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      'default',
      {
        ...existing,
        ...nextKs,
        financeLiveConfig: {
          ...existingFin,
          ...nextKs,
          separateCommissionToggleRemoved: true
        },
        separateCommissionToggleRemoved: true,
        updatedBy: actor.email,
        updatedAt: nowIso
      }
    );

    appendOpsAuditInTx(tx, {
      actor,
      action: 'set_kill_switches',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        killSwitchFinanceWrite: nextKs.killSwitchFinanceWrite,
        killSwitchRealEmailSend: nextKs.killSwitchRealEmailSend,
        killSwitchReason: nextKs.killSwitchReason
      }
    });

    return {
      killSwitches: nextKs,
      activeDataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot'
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    killSwitches: saved.killSwitches,
    liveAccessPolicy: evaluateLiveAccessPolicy({ activeDataEnv: saved.activeDataEnv, ...saved.killSwitches }),
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true
  }, 200, corsHeaders);
}

async function handleUpdateCounterSeed(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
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
  const [config, rawCfgDoc, counterList, supplierList, mailList] = await Promise.all([
    loadOpsSystemConfig(env, saToken, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null),
    fsListCollection(env, saToken, OPS_COLLECTIONS.COUNTERS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 1000 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const killSwitches = extractKillSwitchesFromDocs(config, rawCfgDoc?.data || {});
  const notificationThresholds = extractNotificationThresholdsFromDocs(config, rawCfgDoc?.data || {});
  const batch4SafetySwitches = extractBatch4SafetySwitchesFromDocs(config, rawCfgDoc?.data || {});
  const { roleSignoffs, roleSignoffMeta } = extractGoLiveRoleSignoffsFromDocs(config, rawCfgDoc?.data || {});
  const liveAccessPolicy = evaluateLiveAccessPolicy({ ...config, ...killSwitches });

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
    const rawStatus = s.emailStatus || s.emailVerifiedStatus || s.bookingEmailStatus || '';
    if (s.emailVerified === true || isAutoFillEligibleSupplierEmailStatus(rawStatus)) {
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
    config: {
      ...config,
      ...killSwitches,
      ...batch4SafetySwitches,
      killSwitches,
      batch4SafetySwitches,
      roleSignoffs,
      roleSignoffMeta,
      notificationThresholds,
      liveAccessPolicy
    },
    killSwitches,
    batch4SafetySwitches,
    roleSignoffs,
    roleSignoffMeta,
    notificationThresholds,
    liveAccessPolicy,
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

async function handleSaveGoLiveRoleSignoff(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!canManageFinanceConfig(actor)) {
    return jsonResponse(
      { ok: false, error: 'FINANCE_CONFIG_FORBIDDEN', message: 'Chi Ke toan hoac SuperAdmin moi co quyen xac nhan nghiem thu Go-Live.' },
      403,
      corsHeaders
    );
  }

  const singleKey = String(body?.roleKey || body?.role || '').trim();
  const hasBatchObj = Boolean(body?.roleSignoffs && typeof body.roleSignoffs === 'object' && !Array.isArray(body.roleSignoffs));
  if (singleKey && !GOLIVE_ROLE_SIGNOFF_KEYS.includes(singleKey)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ROLE_SIGNOFF_KEY', allowedKeys: GOLIVE_ROLE_SIGNOFF_KEYS },
      400,
      corsHeaders
    );
  }
  if (!singleKey && !hasBatchObj) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ROLE_SIGNOFF', message: 'Can cung cap roleKey hoac roleSignoffs hop le.' },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};
    const prev = extractGoLiveRoleSignoffsFromDocs({}, existing);
    const nextSignoffs = { ...prev.roleSignoffs };
    const nextMeta = { ...(prev.roleSignoffMeta || {}) };

    if (hasBatchObj) {
      for (const key of GOLIVE_ROLE_SIGNOFF_KEYS) {
        if (Object.prototype.hasOwnProperty.call(body.roleSignoffs, key)) {
          const rawVal = body.roleSignoffs[key];
          const checkedVal = typeof rawVal === 'object' && rawVal !== null ? rawVal.checked === true : rawVal === true;
          nextSignoffs[key] = checkedVal;
          nextMeta[key] = {
            checked: checkedVal,
            updatedBy: actor.email,
            updatedAt: nowIso
          };
        }
      }
    }
    if (singleKey) {
      const checkedVal = body?.checked !== undefined
        ? Boolean(body.checked)
        : (body?.signed !== undefined ? Boolean(body.signed) : Boolean(body?.value));
      nextSignoffs[singleKey] = checkedVal;
      nextMeta[singleKey] = {
        checked: checkedVal,
        updatedBy: actor.email,
        updatedAt: nowIso
      };
    }

    tx.set(
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      'default',
      {
        ...existing,
        roleSignoffs: nextSignoffs,
        roleSignoffMeta: nextMeta,
        updatedBy: actor.email,
        updatedAt: nowIso
      }
    );

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_golive_role_signoff',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot',
      detail: { roleKey: singleKey || 'batch', roleSignoffs: nextSignoffs }
    });

    return { roleSignoffs: nextSignoffs, roleSignoffMeta: nextMeta };
  }, { fetcher });

  const checkedCount = GOLIVE_ROLE_SIGNOFF_KEYS.filter((k) => saved.roleSignoffs[k] === true).length;
  return jsonResponse({
    ok: true,
    roleSignoffs: saved.roleSignoffs,
    roleSignoffMeta: saved.roleSignoffMeta,
    checkedCount,
    totalRoles: GOLIVE_ROLE_SIGNOFF_KEYS.length
  }, 200, corsHeaders);
}

async function handleGoLiveStatus(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canViewFinanceConfig(actor)) {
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
    killSwitches: status.killSwitches,
    ...status.batch4SafetySwitches,
    batch4SafetySwitches: status.batch4SafetySwitches,
    roleSignoffs: status.roleSignoffs,
    roleSignoffMeta: status.roleSignoffMeta,
    notificationThresholds: status.notificationThresholds,
    config: status.config,
    liveAccessPolicy: status.liveAccessPolicy,
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true,
    metrics: status.metrics,
    counters: status.liveCounters,
    financeLiveConfig: status.config.financeLiveConfig,
    evaluation: status.evaluation,
    ...status.evaluation
  }, 200, corsHeaders);
}

async function handlePromotePilotToLive(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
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
    // Batch 4 Go-Live Safety Switches ALWAYS remain OFF unless explicitly enabled by Founder.
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', {
      ...existing,
      activeDataEnv: 'live',
      counterMode: 'live_locked',
      gmailSendMode: canSendLiveMail ? (existing.gmailSendMode || 'preview_only') : 'preview_only',
      quyOmMailWatcherEnabled: existing.quyOmMailWatcherEnabled === true,
      mbAutoReceiptLiveEnabled: existing.mbAutoReceiptLiveEnabled === true,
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
    killSwitches: status.killSwitches,
    ...status.batch4SafetySwitches,
    batch4SafetySwitches: status.batch4SafetySwitches,
    liveAccessPolicy: evaluateLiveAccessPolicy({ activeDataEnv: 'live', ...status.killSwitches }),
    separateCommissionToggleRemoved: true,
    vatIncludedInSalePrice: true,
    suppliersPreserved: status.metrics.suppliersCount,
    verifiedSupplierEmailsCount: status.metrics.verifiedSupplierEmailsCount,
    gates: status.evaluation.gates,
    failedGates: []
  }, 200, corsHeaders);
}

async function handleSeedPilotV684Demo(env, saToken, actor, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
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

/**
 * v6.8.5: Idempotent 14-scenario Pilot Seeder (`seed_pilot_the14`).
 * - Hard Pilot Firewall: returns 403 PILOT_FIREWALL_BLOCKED if activeDataEnv !== 'pilot'
 * - Allowed: isSuperAdmin || isStrictAccountant
 * - Deterministic 9xxx IDs written directly via tx.set (0 calls to nextOpsCounterInTx, 0 duplicate docs across 2-10 runs, < 16 subrequests)
 */
async function handleSeedPilotThe14(env, saToken, actor, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher);
  if (sysCfg.activeDataEnv !== 'pilot') {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_FIREWALL_BLOCKED',
        message: 'Chi cho phep chay seed_pilot_the14 khi moi truong du lieu la Pilot.'
      },
      403,
      corsHeaders
    );
  }

  if (!actor.isSuperAdmin && !actor.isStrictAccountant) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chi SuperAdmin hoac Ke toan nghiep vu moi duoc chay seed_pilot_the14.'
      },
      403,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const dataEnv = 'pilot';
  const targetYm = '202701';
  const monthShardId = `${dataEnv}_m_${targetYm}_p1`;
  const manifestId = `${dataEnv}_manifest`;

  // 1. 5 Suppliers (KS9001..KS9005) & 5 Facilities (fac_pilot_9001..9005):
  //    Covers 4 Email NCC cases + 5 Fund Group cases
  const supplierSpecs = [
    {
      supplierCode: 'KS9001',
      facilityId: 'fac_pilot_9001',
      supplierName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      region: 'Đà Nẵng',
      serviceType: 'hotel',
      bookingEmail: 'booking.ks9001@pilot.timestravel.test',
      bookingCcEmails: ['sales.ks9001@pilot.timestravel.test', 'ops.ks9001@pilot.timestravel.test'],
      invalidCcEmails: [],
      emailStatus: 'Đã xác minh',
      emailVerified: true,
      fundGroups: ['COMMIT_VOUCHER'],
      hasCommitContract: true,
      hasAllotmentPool: false,
      allotmentRemaining: null,
      ambiguousFundSync: false,
      scenarioTag: 'email_1to_multicc_and_fund_commit_only'
    },
    {
      supplierCode: 'KS9002',
      facilityId: 'fac_pilot_9002',
      supplierName: 'Resort Hoàng Hôn Pilot',
      region: 'Phú Quốc',
      serviceType: 'hotel',
      bookingEmail: 'booking.ks9002@pilot.timestravel.test',
      bookingCcEmails: ['rsvn.ks9002@pilot.timestravel.test'],
      invalidCcEmails: ['sai-dinh-dang-cc'],
      duplicateCcRemovedCount: 1,
      emailStatus: 'Đã xác minh',
      emailVerified: true,
      fundGroups: ['QUY_OM'],
      hasCommitContract: false,
      hasAllotmentPool: true,
      allotmentRemaining: 0,
      ambiguousFundSync: false,
      scenarioTag: 'email_dup_invalid_cc_and_fund_quyom_zero_remaining'
    },
    {
      supplierCode: 'KS9003',
      facilityId: 'fac_pilot_9003',
      supplierName: 'Khách Sạn Đồi Thông Pilot',
      region: 'Đà Lạt',
      serviceType: 'hotel',
      bookingEmail: '',
      bookingCcEmails: ['cc.ks9003@pilot.timestravel.test'],
      invalidCcEmails: [],
      emailStatus: 'Chưa xác minh',
      emailVerified: false,
      fundGroups: ['COMMIT_VOUCHER', 'QUY_OM'],
      hasCommitContract: true,
      hasAllotmentPool: true,
      allotmentRemaining: 12,
      ambiguousFundSync: false,
      scenarioTag: 'email_missing_to_and_fund_both_groups'
    },
    {
      supplierCode: 'KS9004',
      facilityId: 'fac_pilot_9004',
      supplierName: 'Khách Sạn Biển Xanh Pilot',
      region: 'Nha Trang',
      serviceType: 'hotel',
      bookingEmail: 'nhatrang.bienxanh@pilot.timestravel.test',
      bookingCcEmails: [],
      invalidCcEmails: [],
      emailStatus: 'Đã xác minh',
      emailVerified: true,
      fundGroups: [],
      hasCommitContract: false,
      hasAllotmentPool: false,
      allotmentRemaining: null,
      ambiguousFundSync: false,
      scenarioTag: 'email_duplicate_name_pair_a_and_fund_none'
    },
    {
      supplierCode: 'KS9005',
      facilityId: 'fac_pilot_9005',
      supplierName: 'Khách Sạn Biển Xanh Pilot',
      region: 'Quy Nhơn',
      serviceType: 'hotel',
      bookingEmail: 'quynhon.bienxanh@pilot.timestravel.test',
      bookingCcEmails: [],
      invalidCcEmails: [],
      emailStatus: 'Chưa xác minh',
      emailVerified: false,
      fundGroups: [],
      hasCommitContract: false,
      hasAllotmentPool: false,
      allotmentRemaining: null,
      ambiguousFundSync: true,
      syncStatus: 'pending_review',
      scenarioTag: 'email_duplicate_name_pair_b_and_fund_pending_review'
    }
  ];

  // 2. 6 Orders (TIMESBK9126..TIMESBK9626) + Items:
  //    Covers GMT+7 boundary (2026-12-31T18:30:00.000Z -> 2027-01-01), 2 KS / 2 CODE on 1 row,
  //    1 GD split 2 orders (7,120,000), locked order with comments, cancel 1 KS refund (10M -> 3M refund),
  //    missing NET ("Cho NET") + VAT request, and other Sales order (RBAC isolation) + CASH mask.
  const orderItems = [
    {
      itemId: 'item_pilot_9126_1',
      orderCode: 'TIMESBK9126',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9001',
      supplierName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      title: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      checkIn: '2027-01-15',
      checkOut: '2027-01-17',
      nights: 2,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 2,
      roomLines: [{ label: 'Deluxe Ocean', roomName: 'Deluxe Ocean', qty: 1, nights: 2, unitNet: 2500000, netStatus: 'set', lineTotal: 5000000 }],
      surcharges: [],
      itemNetTotal: 5000000,
      netMissingCount: 0,
      supplierCodeRef: 'CONF-KS9001-A',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2026-12-31T18:30:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9126_2',
      orderCode: 'TIMESBK9126',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9002',
      supplierName: 'Resort Hoàng Hôn Pilot',
      title: 'Resort Hoàng Hôn Pilot',
      checkIn: '2027-01-17',
      checkOut: '2027-01-19',
      nights: 2,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 2,
      roomLines: [{ label: 'Garden Villa', roomName: 'Garden Villa', qty: 1, nights: 2, unitNet: 2250000, netStatus: 'set', lineTotal: 4500000 }],
      surcharges: [],
      itemNetTotal: 4500000,
      netMissingCount: 0,
      supplierCodeRef: 'CONF-KS9002-B',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2026-12-31T18:30:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9226_1',
      orderCode: 'TIMESBK9226',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9001',
      supplierName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      title: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      checkIn: '2027-01-18',
      checkOut: '2027-01-19',
      nights: 1,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 1,
      roomLines: [{ label: 'Superior', roomName: 'Superior', qty: 1, nights: 1, unitNet: 3500000, netStatus: 'set', lineTotal: 3500000 }],
      surcharges: [],
      itemNetTotal: 3500000,
      netMissingCount: 0,
      supplierCodeRef: 'CONF-9226',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2027-01-05T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9326_1',
      orderCode: 'TIMESBK9326',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9002',
      supplierName: 'Resort Hoàng Hôn Pilot',
      title: 'Resort Hoàng Hôn Pilot',
      checkIn: '2027-01-19',
      checkOut: '2027-01-20',
      nights: 1,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 1,
      roomLines: [{ label: 'Deluxe', roomName: 'Deluxe', qty: 1, nights: 1, unitNet: 2400000, netStatus: 'set', lineTotal: 2400000 }],
      surcharges: [],
      itemNetTotal: 2400000,
      netMissingCount: 0,
      supplierCodeRef: 'CONF-9326',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2027-01-06T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9426_1',
      orderCode: 'TIMESBK9426',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9001',
      supplierName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      title: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      checkIn: '2027-01-20',
      checkOut: '2027-01-22',
      nights: 2,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 2,
      roomLines: [{ label: 'Deluxe Ocean', roomName: 'Deluxe Ocean', qty: 1, nights: 2, unitNet: 2750000, netStatus: 'set', lineTotal: 5500000 }],
      surcharges: [],
      itemNetTotal: 5500000,
      netMissingCount: 0,
      supplierCodeRef: 'CONF-9426-KEEP',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2027-01-10T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9426_2',
      orderCode: 'TIMESBK9426',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9003',
      supplierName: 'Khách Sạn Đồi Thông Pilot',
      title: 'Khách Sạn Đồi Thông Pilot',
      checkIn: '2027-01-25',
      checkOut: '2027-01-26',
      nights: 1,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 1,
      roomLines: [{ label: 'Pine Suite', roomName: 'Pine Suite', qty: 1, nights: 1, unitNet: 2500000, netStatus: 'set', lineTotal: 2500000 }],
      surcharges: [],
      itemNetTotal: 2500000,
      netMissingCount: 0,
      supplierCancelFeeVnd: 0,
      supplierCodeRef: 'CONF-9426-CXL',
      itemStatus: OPS_ITEM_STATUSES.CANCELLED,
      isPilotThe14Seed: true,
      createdAt: '2027-01-10T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9526_1',
      orderCode: 'TIMESBK9526',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9004',
      supplierName: 'Khách Sạn Biển Xanh Pilot',
      title: 'Khách Sạn Biển Xanh Pilot',
      checkIn: '2027-01-22',
      checkOut: '2027-01-24',
      nights: 2,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 2,
      roomLines: [{ label: 'Ocean View', roomName: 'Ocean View', qty: 1, nights: 2, unitNet: null, netStatus: 'missing', lineTotal: null }],
      surcharges: [],
      itemNetTotal: 0,
      netMissingCount: 1,
      missingLines: ['Khách Sạn Biển Xanh Pilot · Ocean View'],
      supplierCodeRef: 'CONF-9526',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2027-01-12T05:00:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'item_pilot_9626_1',
      orderCode: 'TIMESBK9626',
      dataEnv,
      serviceType: 'hotel',
      supplierCode: 'KS9001',
      supplierName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      title: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      checkIn: '2027-01-24',
      checkOut: '2027-01-25',
      nights: 1,
      roomsCount: 1,
      totalRooms: 1,
      totalRoomNights: 1,
      roomLines: [{ label: 'Standard', roomName: 'Standard', qty: 1, nights: 1, unitNet: 4000000, netStatus: 'set', lineTotal: 4000000 }],
      surcharges: [],
      itemNetTotal: 4000000,
      netMissingCount: 0,
      supplierCodeRef: 'CONF-9626',
      itemStatus: OPS_ITEM_STATUSES.CONFIRMED,
      isPilotThe14Seed: true,
      createdAt: '2027-01-14T06:00:00.000Z',
      updatedAt: nowIso
    }
  ];

  const orders = [
    {
      orderCode: 'TIMESBK9126',
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv,
      status: OPS_ITEM_STATUSES.CONFIRMED,
      guestRepName: 'Nguyễn Minh Khang (Pilot 2 KS)',
      guestPhone: '0905119126',
      guestEmail: 'khang.9126@pilot.timestravel.test',
      ctvName: 'CTV Pilot 01',
      salesEmail: 'sales06@timestravel.vn',
      salesName: 'Phùng Đức Toàn',
      salesStaffId: 'NV001',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      primaryServiceName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      primarySupplierCodeRef: 'CONF-KS9001-A',
      itemIds: ['item_pilot_9126_1', 'item_pilot_9126_2'],
      itemCount: 2,
      bookedAt: '2026-12-31T18:30:00.000Z',
      bookedDate: '2027-01-01',
      checkIn: '2027-01-15',
      checkOut: '2027-01-19',
      activeHotelCheckIns: ['2027-01-15', '2027-01-17'],
      cancelledHotelCheckIns: [],
      totalRooms: 2,
      totalRoomNights: 4,
      totalReceivable: 12000000,
      actualReceived: 5000000,
      customerRefundPaid: 0,
      netCustomerReceived: 5000000,
      remainingReceivable: 7000000,
      customerRefundRequired: 0,
      customerRefundRemaining: 0,
      totalNet: 9500000,
      totalPayable: 9500000,
      actualPaid: 4000000,
      confirmedAccountMask: 9,
      netMissingCount: 0,
      hasCompleteNet: true,
      orderProfit: 2500000,
      editRequestState: 'open',
      isLocked: false,
      commissionStatus: 'pending',
      loyaltySyncState: 'NONE',
      indexMonthShard: monthShardId,
      indexActiveBucket: `${dataEnv}_active_${hashOrderCode('TIMESBK9126')}`,
      isPilotThe14Seed: true,
      createdAt: '2026-12-31T18:30:00.000Z',
      createdBy: actor.email,
      updatedAt: nowIso
    },
    {
      orderCode: 'TIMESBK9226',
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv,
      status: OPS_ITEM_STATUSES.COMPLETED,
      guestRepName: 'Trần Lan Chi (Tách GD 7.12M - Đơn 1)',
      guestPhone: '0905119226',
      salesEmail: 'sales06@timestravel.vn',
      salesName: 'Phùng Đức Toàn',
      salesStaffId: 'NV001',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      primaryServiceName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      primarySupplierCodeRef: 'CONF-9226',
      itemIds: ['item_pilot_9226_1'],
      itemCount: 1,
      bookedAt: '2027-01-05T03:00:00.000Z',
      bookedDate: '2027-01-05',
      checkIn: '2027-01-18',
      checkOut: '2027-01-19',
      activeHotelCheckIns: ['2027-01-18'],
      cancelledHotelCheckIns: [],
      totalRooms: 1,
      totalRoomNights: 1,
      totalReceivable: 4120000,
      actualReceived: 4120000,
      customerRefundPaid: 0,
      netCustomerReceived: 4120000,
      remainingReceivable: 0,
      customerRefundRequired: 0,
      customerRefundRemaining: 0,
      totalNet: 3500000,
      totalPayable: 3500000,
      actualPaid: 0,
      confirmedAccountMask: 1,
      netMissingCount: 0,
      hasCompleteNet: true,
      orderProfit: 620000,
      isLocked: false,
      commissionStatus: 'pending',
      loyaltySyncState: 'NONE',
      indexMonthShard: monthShardId,
      indexActiveBucket: `${dataEnv}_active_${hashOrderCode('TIMESBK9226')}`,
      isPilotThe14Seed: true,
      createdAt: '2027-01-05T03:00:00.000Z',
      createdBy: actor.email,
      updatedAt: nowIso
    },
    {
      orderCode: 'TIMESBK9326',
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv,
      status: OPS_ITEM_STATUSES.COMPLETED,
      guestRepName: 'Lê Quang Huy (Tách GD 7.12M - Đơn 2 Khóa)',
      guestPhone: '0905119326',
      salesEmail: 'sales06@timestravel.vn',
      salesName: 'Phùng Đức Toàn',
      salesStaffId: 'NV001',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      primaryServiceName: 'Resort Hoàng Hôn Pilot',
      primarySupplierCodeRef: 'CONF-9326',
      itemIds: ['item_pilot_9326_1'],
      itemCount: 1,
      bookedAt: '2027-01-06T03:00:00.000Z',
      bookedDate: '2027-01-06',
      checkIn: '2027-01-19',
      checkOut: '2027-01-20',
      activeHotelCheckIns: ['2027-01-19'],
      cancelledHotelCheckIns: [],
      totalRooms: 1,
      totalRoomNights: 1,
      totalReceivable: 3000000,
      actualReceived: 3000000,
      customerRefundPaid: 0,
      netCustomerReceived: 3000000,
      remainingReceivable: 0,
      customerRefundRequired: 0,
      customerRefundRemaining: 0,
      totalNet: 2400000,
      totalPayable: 2400000,
      actualPaid: 2400000,
      confirmedAccountMask: 9,
      netMissingCount: 0,
      hasCompleteNet: true,
      orderProfit: 600000,
      isLocked: true,
      lockedBy: actor.email,
      lockedAt: nowIso,
      commissionStatus: 'approved',
      loyaltySyncState: 'NONE',
      indexMonthShard: monthShardId,
      indexActiveBucket: `${dataEnv}_active_${hashOrderCode('TIMESBK9326')}`,
      isPilotThe14Seed: true,
      createdAt: '2027-01-06T03:00:00.000Z',
      createdBy: actor.email,
      updatedAt: nowIso
    },
    {
      orderCode: 'TIMESBK9426',
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv,
      status: OPS_ITEM_STATUSES.CONFIRMED,
      guestRepName: 'Phạm Thu Hà (Hủy 1/2 KS - Hoàn 3M)',
      guestPhone: '0905119426',
      salesEmail: 'sales06@timestravel.vn',
      salesName: 'Phùng Đức Toàn',
      salesStaffId: 'NV001',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      primaryServiceName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      primarySupplierCodeRef: 'CONF-9426-KEEP',
      itemIds: ['item_pilot_9426_1', 'item_pilot_9426_2'],
      itemCount: 2,
      bookedAt: '2027-01-10T04:00:00.000Z',
      bookedDate: '2027-01-10',
      checkIn: '2027-01-20',
      checkOut: '2027-01-22',
      activeHotelCheckIns: ['2027-01-20'],
      cancelledHotelCheckIns: ['2027-01-25'],
      totalRooms: 1,
      totalRoomNights: 2,
      totalReceivable: 7000000,
      actualReceived: 10000000,
      customerRefundPaid: 0,
      netCustomerReceived: 10000000,
      remainingReceivable: 0,
      customerRefundRequired: 3000000,
      customerRefundRemaining: 3000000,
      totalNet: 5500000,
      totalPayable: 5500000,
      actualPaid: 0,
      confirmedAccountMask: 2,
      netMissingCount: 0,
      hasCompleteNet: true,
      orderProfit: 1500000,
      isLocked: false,
      commissionStatus: 'pending',
      loyaltySyncState: 'NONE',
      indexMonthShard: monthShardId,
      indexActiveBucket: `${dataEnv}_active_${hashOrderCode('TIMESBK9426')}`,
      isPilotThe14Seed: true,
      createdAt: '2027-01-10T04:00:00.000Z',
      createdBy: actor.email,
      updatedAt: nowIso
    },
    {
      orderCode: 'TIMESBK9526',
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv,
      status: OPS_ITEM_STATUSES.CONFIRMED,
      guestRepName: 'Hoàng Gia Bảo (Chờ NET + VAT)',
      guestPhone: '0905119526',
      salesEmail: 'sales06@timestravel.vn',
      salesName: 'Phùng Đức Toàn',
      salesStaffId: 'NV001',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      primaryServiceName: 'Khách Sạn Biển Xanh Pilot',
      primarySupplierCodeRef: 'CONF-9526',
      itemIds: ['item_pilot_9526_1'],
      itemCount: 1,
      bookedAt: '2027-01-12T05:00:00.000Z',
      bookedDate: '2027-01-12',
      checkIn: '2027-01-22',
      checkOut: '2027-01-24',
      activeHotelCheckIns: ['2027-01-22'],
      cancelledHotelCheckIns: [],
      totalRooms: 1,
      totalRoomNights: 2,
      totalReceivable: 8500000,
      actualReceived: 0,
      customerRefundPaid: 0,
      netCustomerReceived: 0,
      remainingReceivable: 8500000,
      customerRefundRequired: 0,
      customerRefundRemaining: 0,
      totalNet: 0,
      totalPayable: 0,
      actualPaid: 0,
      confirmedAccountMask: 0,
      netMissingCount: 1,
      hasCompleteNet: false,
      orderProfit: null,
      needsInvoice: true,
      invoiceRequestId: buildVatDocId('TIMESBK9526'),
      invoiceStatus: 'requested',
      isLocked: false,
      commissionStatus: 'pending',
      loyaltySyncState: 'NONE',
      indexMonthShard: monthShardId,
      indexActiveBucket: `${dataEnv}_active_${hashOrderCode('TIMESBK9526')}`,
      isPilotThe14Seed: true,
      createdAt: '2027-01-12T05:00:00.000Z',
      createdBy: actor.email,
      updatedAt: nowIso
    },
    {
      orderCode: 'TIMESBK9626',
      orderType: OPS_ORDER_TYPES.BOOKING,
      dataEnv,
      status: OPS_ITEM_STATUSES.COMPLETED,
      guestRepName: 'Đỗ Hải Yến (Sales khác - Tiền mặt)',
      guestPhone: '0905119626',
      salesEmail: 'nv901.sales@pilot.timestravel.test',
      salesName: 'Nguyễn Minh Thử (Pilot)',
      salesStaffId: 'NV901',
      branch: 'Phú Thọ',
      branchCode: 'VPPT',
      primaryServiceName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      primarySupplierCodeRef: 'CONF-9626',
      itemIds: ['item_pilot_9626_1'],
      itemCount: 1,
      bookedAt: '2027-01-14T06:00:00.000Z',
      bookedDate: '2027-01-14',
      checkIn: '2027-01-24',
      checkOut: '2027-01-25',
      activeHotelCheckIns: ['2027-01-24'],
      cancelledHotelCheckIns: [],
      totalRooms: 1,
      totalRoomNights: 1,
      totalReceivable: 5000000,
      actualReceived: 5000000,
      customerRefundPaid: 0,
      netCustomerReceived: 5000000,
      remainingReceivable: 0,
      customerRefundRequired: 0,
      customerRefundRemaining: 0,
      totalNet: 4000000,
      totalPayable: 4000000,
      actualPaid: 4000000,
      confirmedAccountMask: 36,
      netMissingCount: 0,
      hasCompleteNet: true,
      orderProfit: 1000000,
      isLocked: false,
      commissionStatus: 'pending',
      loyaltySyncState: 'NONE',
      indexMonthShard: monthShardId,
      indexActiveBucket: `${dataEnv}_active_${hashOrderCode('TIMESBK9626')}`,
      isPilotThe14Seed: true,
      createdAt: '2027-01-14T06:00:00.000Z',
      createdBy: actor.email,
      updatedAt: nowIso
    }
  ];

  // 3. Deterministic Vouchers (PTC9001, PT9001, PC9001, CQ9001)
  const vouchers = [
    {
      voucherNo: 'PTC9001',
      voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
      voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
      businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      accountingImpact: 'CASH_ONLY',
      dataEnv,
      orderCode: 'TIMESBK9126',
      salesEmail: 'sales06@timestravel.vn',
      branch: 'Đà Nẵng',
      amount: 7000000,
      signedAmount: 7000000,
      partyName: 'Nguyễn Minh Khang (Pilot 2 KS)',
      payerName: 'Nguyễn Minh Khang (Pilot 2 KS)',
      reason: 'UNC khách gửi chờ Kế toán xác nhận (chưa tính Thực thu)',
      paymentMethod: 'bank_transfer',
      voucherDate: '2027-01-02',
      status: 'pending',
      appliedToOrderCash: false,
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-02T02:00:00.000Z',
      updatedAt: nowIso
    },
    {
      voucherNo: 'PT9001',
      voucherType: VOUCHER_TYPES.RECEIPT,
      voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
      businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      accountingImpact: 'CASH_ONLY',
      dataEnv,
      orderCode: 'TIMESBK9126',
      salesEmail: 'sales06@timestravel.vn',
      branch: 'Đà Nẵng',
      bankTxId: 'GD9001',
      amount: 5000000,
      signedAmount: 5000000,
      partyName: 'Nguyễn Minh Khang (Pilot 2 KS)',
      payerName: 'Nguyễn Minh Khang (Pilot 2 KS)',
      reason: 'Thu cọc đợt 1 đơn TIMESBK9126 qua TK công ty',
      paymentMethod: 'bank_transfer',
      voucherDate: '2027-01-01',
      status: 'active',
      appliedToOrderCash: true,
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-01T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      voucherNo: 'PC9001',
      voucherType: VOUCHER_TYPES.PAYMENT,
      voucherScope: VOUCHER_SCOPES.OPERATING_EXPENSE,
      opexGroup: OPEX_GROUPS.MARKETING,
      businessCategory: BUSINESS_CATEGORIES.OPEX_MARKETING,
      accountGroup: ACCOUNT_GROUPS.PERSONAL,
      accountingImpact: 'CASH_ONLY',
      dataEnv,
      orderCode: '',
      branch: 'Đà Nẵng',
      amount: 2000000,
      signedAmount: -2000000,
      partyName: 'Quảng cáo Facebook Ads (TK cá nhân ứng hộ)',
      receiverName: 'Facebook Ads',
      reason: 'Cá nhân ứng hộ chi phí Marketing 2.000.000đ (đã hoàn ứng qua CQ9001)',
      paymentMethod: 'bank_transfer',
      voucherDate: '2027-01-08',
      status: 'active',
      settledByTransferNo: 'CQ9001',
      settlementStatus: 'settled',
      appliedToOrderCash: false,
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-08T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      voucherNo: 'CQ9001',
      voucherType: EXTENDED_VOUCHER_TYPES.FUND_TRANSFER,
      voucherScope: 'fund_transfer',
      businessCategory: BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE,
      fromAccountGroup: ACCOUNT_GROUPS.COMPANY,
      toAccountGroup: ACCOUNT_GROUPS.PERSONAL,
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      accountingImpact: 'CASH_ONLY',
      excludeFromRevenueAndExpense: true,
      dataEnv,
      orderCode: '',
      refVoucherNo: 'PC9001',
      bankTxId: 'GD9003',
      branch: 'Đà Nẵng',
      amount: 2000000,
      signedAmount: 0,
      partyName: 'Hoàn ứng TK cá nhân cho PC9001',
      reason: 'Chuyển quỹ hoàn ứng 2.000.000đ cho PC9001 (không cộng trùng chi phí)',
      voucherDate: '2027-01-09',
      status: 'active',
      appliedToOrderCash: false,
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-09T04:00:00.000Z',
      updatedAt: nowIso
    }
  ];

  // 4. Deterministic Bank Transactions (GD9001..GD9005) & Allocations
  const bankTxs = [
    {
      txId: 'GD9001',
      canonicalTxCode: 'GD9001',
      dataEnv,
      direction: 'IN',
      amount: 5000000,
      allocatedAmount: 5000000,
      remainingAmount: 0,
      status: 'allocated',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      bankAccount: 'Techcombank CTY - 1900123456',
      txRef: 'PILOT_REF_GD9001',
      txDate: '2027-01-01',
      description: 'Thu coc TIMESBK9126',
      sourceType: 'bank_statement',
      orderCode: 'TIMESBK9126',
      linkedVoucherNo: 'PT9001',
      tier1RefKey: 'ref:PILOT_REF_GD9001',
      tier2BatchKey: 'batch:bank_statement:2027-01-01:IN:5000000:TIMESBK9126:#0',
      tier3CrossSourceKey: 'xsrc:2027-01-01:IN:5000000:TIMESBK9126',
      isPilotThe14Seed: true,
      createdAt: '2027-01-01T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      txId: 'GD9002',
      canonicalTxCode: 'GD9002',
      dataEnv,
      direction: 'IN',
      amount: 7120000,
      allocatedAmount: 7120000,
      remainingAmount: 0,
      status: 'allocated',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      bankAccount: 'Techcombank CTY - 1900123456',
      txRef: 'PILOT_REF_GD9002',
      txDate: '2027-01-06',
      description: 'CTV chuyen gop 2 don TIMESBK9226 (4.12M) + TIMESBK9326 (3.00M)',
      sourceType: 'bank_statement',
      tier1RefKey: 'ref:PILOT_REF_GD9002',
      tier2BatchKey: 'batch:bank_statement:2027-01-06:IN:7120000:NONE:#0',
      tier3CrossSourceKey: 'xsrc:2027-01-06:IN:7120000:NONE',
      isPilotThe14Seed: true,
      createdAt: '2027-01-06T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      txId: 'GD9003',
      canonicalTxCode: 'GD9003',
      dataEnv,
      direction: 'OUT',
      amount: 2000000,
      allocatedAmount: 2000000,
      remainingAmount: 0,
      status: 'allocated',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      bankAccount: 'Techcombank CTY - 1900123456',
      txRef: 'PILOT_REF_GD9003',
      txDate: '2027-01-09',
      description: 'Hoan ung Marketing cho PC9001 qua CQ9001',
      sourceType: 'bank_statement',
      linkedVoucherNo: 'CQ9001',
      tier1RefKey: 'ref:PILOT_REF_GD9003',
      tier2BatchKey: 'batch:bank_statement:2027-01-09:OUT:2000000:NONE:#0',
      tier3CrossSourceKey: 'xsrc:2027-01-09:OUT:2000000:NONE',
      isPilotThe14Seed: true,
      createdAt: '2027-01-09T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      txId: 'GD9004',
      canonicalTxCode: 'GD9004',
      dataEnv,
      direction: 'IN',
      amount: 10000000,
      allocatedAmount: 10000000,
      remainingAmount: 0,
      status: 'allocated',
      accountGroup: ACCOUNT_GROUPS.PERSONAL,
      bankAccount: 'TK Ca nhan thu ho',
      txRef: 'PILOT_REF_GD9004',
      txDate: '2027-01-10',
      description: 'Khach thanh toan 10M don 2 KS TIMESBK9426 (truoc khi huy 1 KS)',
      sourceType: 'reconcile_sheet',
      orderCode: 'TIMESBK9426',
      tier1RefKey: 'ref:PILOT_REF_GD9004',
      tier2BatchKey: 'batch:reconcile_sheet:2027-01-10:IN:10000000:TIMESBK9426:#0',
      tier3CrossSourceKey: 'xsrc:2027-01-10:IN:10000000:TIMESBK9426',
      isPilotThe14Seed: true,
      createdAt: '2027-01-10T05:00:00.000Z',
      updatedAt: nowIso
    },
    {
      txId: 'GD9005',
      canonicalTxCode: 'GD9005',
      dataEnv,
      direction: 'IN',
      amount: 3500000,
      allocatedAmount: 0,
      remainingAmount: 3500000,
      status: 'unallocated',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      bankAccount: 'Techcombank CTY - 1900123456',
      txRef: 'PILOT_REF_GD9005',
      txDate: '2027-01-15',
      description: 'Chuyen khoan khong ghi ma don (cho phan bo)',
      sourceType: 'reconcile_sheet',
      tier1RefKey: 'ref:PILOT_REF_GD9005',
      tier2BatchKey: 'batch:reconcile_sheet:2027-01-15:IN:3500000:NONE:#0',
      tier3CrossSourceKey: 'xsrc:2027-01-15:IN:3500000:NONE',
      isPilotThe14Seed: true,
      createdAt: '2027-01-15T03:00:00.000Z',
      updatedAt: nowIso
    }
  ];

  const allocations = [
    {
      allocationId: 'alloc_GD9001_TIMESBK9126',
      txId: 'GD9001',
      orderCode: 'TIMESBK9126',
      dataEnv,
      direction: 'IN',
      amount: 5000000,
      status: 'ACTIVE',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      txDate: '2027-01-01',
      isPilotThe14Seed: true,
      createdAt: '2027-01-01T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      allocationId: 'alloc_GD9002_TIMESBK9226',
      txId: 'GD9002',
      orderCode: 'TIMESBK9226',
      dataEnv,
      direction: 'IN',
      amount: 4120000,
      status: 'ACTIVE',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      txDate: '2027-01-06',
      isPilotThe14Seed: true,
      createdAt: '2027-01-06T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      allocationId: 'alloc_GD9002_TIMESBK9326',
      txId: 'GD9002',
      orderCode: 'TIMESBK9326',
      dataEnv,
      direction: 'IN',
      amount: 3000000,
      status: 'ACTIVE',
      accountGroup: ACCOUNT_GROUPS.COMPANY,
      txDate: '2027-01-06',
      isPilotThe14Seed: true,
      createdAt: '2027-01-06T04:00:00.000Z',
      updatedAt: nowIso
    },
    {
      allocationId: 'alloc_GD9004_TIMESBK9426',
      txId: 'GD9004',
      orderCode: 'TIMESBK9426',
      dataEnv,
      direction: 'IN',
      amount: 10000000,
      status: 'ACTIVE',
      accountGroup: ACCOUNT_GROUPS.PERSONAL,
      txDate: '2027-01-10',
      isPilotThe14Seed: true,
      createdAt: '2027-01-10T05:00:00.000Z',
      updatedAt: nowIso
    }
  ];

  // 5. Comments (CMT-TIMESBK9126-001..003)
  const comments = [
    {
      commentId: buildCommentDocId('TIMESBK9126', 1),
      orderCode: 'TIMESBK9126',
      dataEnv,
      commentType: 'edit_request',
      editRequestState: 'open',
      authorEmail: 'dieuhanh.timestravel@gmail.com',
      authorName: 'Nguyễn Thị Lan Anh (Kế toán)',
      authorRole: 'ops_accountant',
      body: 'Cần sửa: Nhờ Sales kiểm tra lại tên hạng phòng KS9002 và bổ sung ghi chú phụ thu.',
      isSystem: false,
      isPilotThe14Seed: true,
      createdAt: '2027-01-02T03:00:00.000Z',
      updatedAt: '2027-01-02T03:00:00.000Z'
    },
    {
      commentId: buildCommentDocId('TIMESBK9126', 2),
      orderCode: 'TIMESBK9126',
      dataEnv,
      commentType: 'system_diff',
      editRequestState: '',
      authorEmail: 'sales06@timestravel.vn',
      authorName: 'Phùng Đức Toàn',
      authorRole: 'sales',
      body: 'Đã cập nhật đơn: Giá bán 11.500.000đ -> 12.000.000đ (KS9002 · Garden Villa).',
      isSystem: true,
      isPilotThe14Seed: true,
      createdAt: '2027-01-02T04:00:00.000Z',
      updatedAt: '2027-01-02T04:00:00.000Z'
    },
    {
      commentId: buildCommentDocId('TIMESBK9126', 3),
      orderCode: 'TIMESBK9126',
      dataEnv,
      commentType: 'comment',
      editRequestState: '',
      authorEmail: 'sales06@timestravel.vn',
      authorName: 'Phùng Đức Toàn',
      authorRole: 'sales',
      body: 'Em đã kiểm tra lại xác nhận từ Resort Hoàng Hôn, nhờ chị Lan Anh xem giúp ạ.',
      isSystem: false,
      isPilotThe14Seed: true,
      createdAt: '2027-01-02T04:05:00.000Z',
      updatedAt: '2027-01-02T04:05:00.000Z'
    }
  ];

  // 6. Fund Ledgers (FND_pilot_the14_01..02) — Tinh trang convention: OUT = +amount, IN = -amount
  const fnd1 = computeFundLedgerDelta({ direction: 'OUT', amount: 10000000, statusColumnLabel: 'AG 2027' });
  const fnd2 = computeFundLedgerDelta({ direction: 'IN', amount: 10000000, statusColumnLabel: 'Công nợ Linh Huy' });
  const fundLedgers = [
    {
      ledgerEntryId: 'FND_pilot_the14_01',
      dataEnv,
      fundKey: fnd1.fundKey,
      fundLabel: fnd1.fundLabel,
      direction: fnd1.direction,
      amount: fnd1.amount,
      signedDelta: fnd1.signedDelta,
      sourceType: 'reconcile_sheet',
      entryDate: '2027-01-07',
      note: 'Chi tạm ứng quỹ AG 2027 (+10.000.000đ)',
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-07T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      ledgerEntryId: 'FND_pilot_the14_02',
      dataEnv,
      fundKey: fnd2.fundKey,
      fundLabel: fnd2.fundLabel,
      direction: fnd2.direction,
      amount: fnd2.amount,
      signedDelta: fnd2.signedDelta,
      sourceType: 'reconcile_sheet',
      entryDate: '2027-01-08',
      note: 'Thu hồi công nợ Linh Huy (-10.000.000đ)',
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-08T03:00:00.000Z',
      updatedAt: nowIso
    }
  ];

  // 7. Review Queue (RCQ_pilot_the14_01..02)
  const reviewQueue = [
    {
      itemId: 'RCQ_pilot_the14_01',
      dataEnv,
      status: 'pending',
      reason: 'MISSING_ORDER_CODE',
      sourceType: 'reconcile_sheet',
      txId: 'GD9005',
      direction: 'IN',
      amount: 3500000,
      txDate: '2027-01-15',
      rawOrderCode: '',
      description: 'Dong File Doi soat thieu ma don noi bo (cho Ke toan gan don)',
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-15T03:00:00.000Z',
      updatedAt: nowIso
    },
    {
      itemId: 'RCQ_pilot_the14_02',
      dataEnv,
      status: 'pending',
      reason: 'CROSS_SOURCE_COLLISION',
      sourceType: 'flight_sheet',
      existingTxId: 'GD9001',
      existingSourceType: 'bank_statement',
      direction: 'OUT',
      amount: 1850000,
      txDate: '2027-01-16',
      rawOrderCode: 'TIMESBK9126',
      description: 'Nghi trung giao dich ve may bay giua File Doi soat va File Ve MB',
      isPilotThe14Seed: true,
      createdBy: actor.email,
      createdAt: '2027-01-16T03:00:00.000Z',
      updatedAt: nowIso
    }
  ];

  // 8. Versioned Commission & Mentorship Policy (pilot__v001)
  const policyDoc = {
    ...normalizeCommissionPolicyPayload({
      policyId: 'pilot__v001',
      version: 1,
      effectiveFrom: '2027-01-01',
      staffId: 'ALL',
      kpiBonusPct: 5,
      kpiPenaltyEnabled: false,
      kpiPenaltyPct: 5,
      profitTiers: [
        { label: 'Bậc 1 (Dưới 30 triệu)', minProfitVnd: 0, maxProfitVnd: 30000000, ratePct: 15, customerSource: 'all' },
        { label: 'Bậc 2 (30 - 80 triệu)', minProfitVnd: 30000001, maxProfitVnd: 80000000, ratePct: 20, customerSource: 'all' },
        { label: 'Bậc 3 (Trên 80 triệu)', minProfitVnd: 80000001, maxProfitVnd: null, ratePct: 25, customerSource: 'ctv_direct' }
      ],
      mentorshipConfigs: [
        {
          mentorStaffId: 'NV001',
          menteeStaffId: 'NV901',
          startDate: '2027-01-01',
          firstYearRatePct: 10,
          minMonthlyProfitVnd: 6000000
        }
      ],
      notes: 'Khung cấu hình Pilot Thẻ 14 — Người hướng dẫn ở chế độ lưu tham số (calculationEnabled: false).'
    }),
    dataEnv,
    isPilotThe14Seed: true,
    createdBy: actor.email,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: nowIso
  };

  // 9. Pilot Sheet Mirror (pilot_BOOKING_NV001_2027)
  const pilotMirrorDoc = {
    mirrorId: 'pilot_BOOKING_NV001_2027',
    dataEnv,
    fileName: 'BOOKING_NV001_2027',
    staffId: 'NV001',
    year: '2027',
    tabs: {
      'T01 EXPORT 2027': {
        tabName: 'T01 EXPORT 2027',
        ym: '2027-01',
        manualNotesByOrderCode: {
          TIMESBK9126: 'Ghi chú riêng giữ nguyên khi xuất lại (Pilot Thẻ 14)'
        },
        updatedAt: nowIso
      }
    },
    isPilotThe14Seed: true,
    createdBy: actor.email,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  // 10. VAT Request for TIMESBK9526
  const vatDoc = {
    requestId: buildVatDocId('TIMESBK9526'),
    dataEnv,
    orderCode: 'TIMESBK9526',
    salesEmail: 'sales06@timestravel.vn',
    salesName: 'Phùng Đức Toàn',
    branch: 'Đà Nẵng',
    guestRepName: 'Hoàng Gia Bảo (Chờ NET + VAT)',
    totalReceivable: 8500000,
    taxCode: '0100100100',
    companyName: 'Công ty TNHH Du lịch Thử Nghiệm Pilot',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 'ketoan.pilot@pilot.timestravel.test',
    status: 'requested',
    isPilotThe14Seed: true,
    requestedBy: 'sales06@timestravel.vn',
    requestedAt: '2027-01-12T06:00:00.000Z',
    createdAt: '2027-01-12T06:00:00.000Z',
    updatedAt: nowIso
  };

  // 11. Sender Recipient History for KS9001
  const senderHistoryId = buildSenderHistoryDocId(dataEnv, 'sales06@timestravel.vn', 'KS9001');
  const senderHistoryDoc = {
    historyId: senderHistoryId,
    dataEnv,
    salesEmail: 'sales06@timestravel.vn',
    supplierCode: 'KS9001',
    to: 'last.ks9001@pilot.timestravel.test',
    supplierCcEmails: ['lastcc.ks9001@pilot.timestravel.test'],
    lastSentAt: '2027-01-01T02:00:00.000Z',
    isPilotThe14Seed: true,
    updatedAt: nowIso
  };

  // Execute everything in 1 single ACID transaction (1 batchGet + 1 commit -> ~6 subrequests total!)
  const activeBucketIds = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketIds.push(`${dataEnv}_active_${i}`);
  }

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const manifestName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, manifestId);
    const monthShardName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, monthShardId);
    const activeNames = activeBucketIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, id));
    const idxSnap = await tx.batchGet([manifestName, monthShardName, ...activeNames]);

    // Write suppliers & facilities
    for (const s of supplierSpecs) {
      tx.set(OPS_COLLECTIONS.SUPPLIERS, s.supplierCode, {
        ...s,
        dataEnv,
        isPilotThe14Seed: true,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      tx.set(OPS_COLLECTIONS.FACILITIES, s.facilityId, {
        facilityId: s.facilityId,
        supplierCode: s.supplierCode,
        name: s.supplierName,
        region: s.region,
        serviceType: s.serviceType,
        dataEnv,
        isPilotThe14Seed: true,
        updatedAt: nowIso
      });
    }

    // Write Commit contracts for KS9001 & KS9003
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, 'pilot_KS9001', {
      commitId: 'pilot_KS9001',
      supplierCode: 'KS9001',
      supplierName: 'Khu Nghỉ Dưỡng Sóng Biển Pilot',
      dataEnv,
      hasCommitContract: true,
      totalCommitQuota: 20,
      unit: 'phòng',
      approvalStatus: 'approved',
      isPilotThe14Seed: true,
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, 'pilot_KS9003', {
      commitId: 'pilot_KS9003',
      supplierCode: 'KS9003',
      supplierName: 'Khách Sạn Đồi Thông Pilot',
      dataEnv,
      hasCommitContract: true,
      totalCommitQuota: 15,
      unit: 'phòng',
      approvalStatus: 'approved',
      isPilotThe14Seed: true,
      updatedAt: nowIso
    });

    tx.set(OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, senderHistoryId, senderHistoryDoc);

    // Write items, orders, vouchers, bank txs, allocations, comments, fund ledgers, review queue, policy, vat, mirror
    for (const it of orderItems) tx.set(OPS_COLLECTIONS.ORDER_ITEMS, it.itemId, it);
    for (const ord of orders) tx.set(OPS_COLLECTIONS.ORDERS, ord.orderCode, ord);
    for (const v of vouchers) tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, v.voucherNo, v);
    for (const bt of bankTxs) tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bt.txId, bt);
    for (const al of allocations) tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, al.allocationId, al);
    for (const c of comments) tx.set(OPS_COLLECTIONS.ORDER_COMMENTS, c.commentId, c);
    for (const fl of fundLedgers) tx.set(OPS_COLLECTIONS.FUND_LEDGERS, fl.ledgerEntryId, fl);
    for (const rq of reviewQueue) tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, rq.itemId, rq);
    tx.set(OPS_COLLECTIONS.COMMISSION_POLICIES, policyDoc.policyId, policyDoc);
    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, vatDoc.requestId, vatDoc);
    tx.set(OPS_COLLECTIONS.PILOT_SHEET_MIRRORS, pilotMirrorDoc.mirrorId, pilotMirrorDoc);

    // Merge all 6 orders into ops_order_index shards & active buckets
    const monthEntries = { ...(idxSnap.get(monthShardName)?.data?.entries || {}) };
    const activeByBucket = new Map();
    for (const bId of activeBucketIds) {
      activeByBucket.set(bId, { ...(idxSnap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, bId))?.data?.entries || {}) });
    }

    for (const ord of orders) {
      const encoded = encodeOrderIndexEntry(ord);
      monthEntries[ord.orderCode] = encoded;
      const bEntries = activeByBucket.get(ord.indexActiveBucket);
      const isArchived = ord.isLocked === true && (ord.status === OPS_ITEM_STATUSES.COMPLETED || ord.status === OPS_ITEM_STATUSES.CANCELLED);
      if (isArchived) {
        delete bEntries[ord.orderCode];
      } else {
        bEntries[ord.orderCode] = encoded;
      }
    }

    tx.set(OPS_COLLECTIONS.ORDER_INDEX, monthShardId, {
      shardId: monthShardId,
      dataEnv,
      ym: targetYm,
      count: Object.keys(monthEntries).length,
      entries: monthEntries,
      updatedAt: nowIso
    });
    for (const [bId, entries] of activeByBucket.entries()) {
      tx.set(OPS_COLLECTIONS.ORDER_INDEX, bId, {
        shardId: bId,
        dataEnv,
        count: Object.keys(entries).length,
        entries,
        updatedAt: nowIso
      });
    }

    const prevManifest = idxSnap.get(manifestName)?.data || { dataEnv, monthParts: {}, totalOrders: 0 };
    const nextMonthParts = { ...(prevManifest.monthParts || {}) };
    nextMonthParts[targetYm] = {
      activePart: 1,
      activeCount: Object.keys(monthEntries).length,
      totalParts: Math.max(1, Number(nextMonthParts[targetYm]?.totalParts) || 1)
    };
    tx.set(OPS_COLLECTIONS.ORDER_INDEX, manifestId, {
      ...prevManifest,
      dataEnv,
      monthParts: nextMonthParts,
      totalOrders: Math.max(orders.length, Object.keys(monthEntries).length),
      updatedAt: nowIso
    });

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'index_stamp', {
      pilotRev: Date.now(),
      updatedAt: nowIso
    }, { updateMask: ['pilotRev', 'updatedAt'] });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'seed_pilot_the14',
      entityType: 'system_config',
      entityId: 'pilot_the14_seed',
      dataEnv,
      detail: {
        suppliers: supplierSpecs.map((s) => s.supplierCode),
        orders: orders.map((o) => o.orderCode),
        vouchers: vouchers.map((v) => v.voucherNo),
        bankTxs: bankTxs.map((t) => t.txId),
        comments: comments.map((c) => c.commentId),
        fundLedgers: fundLedgers.map((f) => f.ledgerEntryId),
        reviewQueue: reviewQueue.map((r) => r.itemId),
        policyId: policyDoc.policyId,
        pilotMirrorId: pilotMirrorDoc.mirrorId
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    idempotent: true,
    countersMutated: 0,
    scenariosCount: 14,
    seeded: {
      suppliers: supplierSpecs.map((s) => s.supplierCode),
      facilities: supplierSpecs.map((s) => s.facilityId),
      orders: orders.map((o) => o.orderCode),
      vouchers: vouchers.map((v) => v.voucherNo),
      bankTransactions: bankTxs.map((t) => t.txId),
      comments: comments.map((c) => c.commentId),
      fundLedgers: fundLedgers.map((f) => f.ledgerEntryId),
      reviewQueue: reviewQueue.map((r) => r.itemId),
      policyId: policyDoc.policyId,
      vatRequestId: vatDoc.requestId,
      pilotMirrorId: pilotMirrorDoc.mirrorId
    }
  }, 200, corsHeaders);
}

// ==================== BATCH 4 (v6.8.31): GO-LIVE SAFETY SWITCHES + SHA-256 BACKUP & 100% TEST DATA CLEANUP ====================

const OPERATIONAL_CLEANUP_COLLECTIONS = Object.freeze([
  OPS_COLLECTIONS.ORDERS,
  OPS_COLLECTIONS.ORDER_ITEMS,
  OPS_COLLECTIONS.VOUCHERS_CASH,
  OPS_COLLECTIONS.BANK_TRANSACTIONS,
  OPS_COLLECTIONS.PAYMENT_ALLOCATIONS,
  OPS_COLLECTIONS.INVOICE_REQUESTS,
  OPS_COLLECTIONS.COMMISSIONS,
  OPS_COLLECTIONS.ORDER_COMMENTS,
  OPS_COLLECTIONS.NOTIFICATIONS,
  OPS_COLLECTIONS.ORDER_INDEX,
  OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE,
  OPS_COLLECTIONS.PILOT_SHEET_MIRRORS,
  OPS_COLLECTIONS.STAFF_PROFILES,
  OPS_COLLECTIONS.SALES_POINTS_LEDGER,
  OPS_COLLECTIONS.SALES_POINTS_SUMMARY,
  OPS_COLLECTIONS.SALES_POINTS_PAYOUTS,
  OPS_COLLECTIONS.ALLOTMENT_SPLITS,
  OPS_COLLECTIONS.ALLOTMENT_NIGHTS,
  OPS_COLLECTIONS.ALLOTMENT_EVENTS,
  OPS_COLLECTIONS.QR_WEBHOOK_EVENTS,
  'portal_orders',
  'portal_admins',
  OPS_COLLECTIONS.CTV_VOUCHERS,
  OPS_COLLECTIONS.VOUCHER_HOLDS
]);

const COMMIT_VOUCHER_PROTECTED_COLLECTIONS = new Set([
  OPS_COLLECTIONS.SUPPLIER_COMMITS,
  OPS_COLLECTIONS.FUND_LEDGERS
]);

const TEMPLATE_CONFIG_PROTECTED_COLLECTIONS = new Set([
  OPS_COLLECTIONS.SYSTEM_CONFIG,
  OPS_COLLECTIONS.VOUCHER_CAMPAIGNS,
  OPS_COLLECTIONS.DEAL_PROGRAMS
]);

const NEVER_DELETE_IMMUTABLE_COLLECTIONS = new Set([
  OPS_COLLECTIONS.TEST_CLEANUP_BACKUPS,
  OPS_COLLECTIONS.AUDIT_LOGS,
  OPS_COLLECTIONS.MAIL_CREDENTIALS,
  OPS_COLLECTIONS.SUPPLIERS,
  OPS_COLLECTIONS.FACILITIES,
  OPS_COLLECTIONS.COMMISSION_POLICIES
]);

const PROTECTED_SCAN_COLLECTIONS = Object.freeze([
  OPS_COLLECTIONS.SUPPLIER_COMMITS,
  OPS_COLLECTIONS.FUND_LEDGERS,
  'portal_public',
  OPS_COLLECTIONS.SYSTEM_CONFIG,
  OPS_COLLECTIONS.VOUCHER_CAMPAIGNS,
  OPS_COLLECTIONS.DEAL_PROGRAMS
]);

function isHardProtectedTarget(collection, docId) {
  const col = String(collection || '').trim();
  const id = String(docId || '').trim();
  if (!col || !id) return true;
  if (COMMIT_VOUCHER_PROTECTED_COLLECTIONS.has(col)) return true;
  if (TEMPLATE_CONFIG_PROTECTED_COLLECTIONS.has(col)) return true;
  if (NEVER_DELETE_IMMUTABLE_COLLECTIONS.has(col)) return true;
  if (col === 'portal_public') return true;
  return false;
}

function getDeletableTestReason(collection, docId, data = {}, actor = null) {
  if (isHardProtectedTarget(collection, docId)) return '';
  const col = String(collection || '').trim();
  const idClean = String(docId || '').trim();
  const idLower = idClean.toLowerCase();
  const actorEmailLower = String(actor?.email || '').trim().toLowerCase();
  if (col === 'portal_admins' && (idLower === SUPER_ADMIN_EMAIL || (actorEmailLower && idLower === actorEmailLower))) {
    return '';
  }

  const d = data && typeof data === 'object' ? data : {};
  const envStr = String(d.dataEnv || '').trim().toLowerCase();
  const isTestFlag = d.isTest === true;
  const isTestCtvAdminFlag = d.isTestCtvAdmin === true;
  const isPilotDummyFlag = d.isPilotDummy === true;
  const idUpper = idClean.toUpperCase();
  const orderCodeUpper = String(d.orderCode || '').trim().toUpperCase();
  const isKnownPilotConflict = (idUpper === 'TIMESBK9126' || orderCodeUpper === 'TIMESBK9126') && envStr !== 'live';

  // Real Live operational records are strictly protected unless explicitly flagged as TEST
  if (envStr === 'live' && !isTestFlag && !isTestCtvAdminFlag && !isPilotDummyFlag) {
    return '';
  }

  if (envStr === 'pilot') return 'dataEnv_pilot';
  if (isTestFlag) return 'isTest_true';
  if (isTestCtvAdminFlag) return 'isTestCtvAdmin_true';
  if (isPilotDummyFlag) return 'isPilotDummy_true';
  if (isKnownPilotConflict) return 'pilot_conflict_TIMESBK9126';
  return '';
}

function classifyProtectionCategory(collection, docId) {
  const col = String(collection || '').trim();
  const id = String(docId || '').trim();
  if (COMMIT_VOUCHER_PROTECTED_COLLECTIONS.has(col) || (col === 'portal_public' && /^voucher/i.test(id))) {
    return 'commit_voucher';
  }
  if (TEMPLATE_CONFIG_PROTECTED_COLLECTIONS.has(col) || col === 'portal_public') {
    return 'template_config';
  }
  return 'real_live_data';
}

function canonicalizeForSha256(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeForSha256(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = [];
  for (const k of keys) {
    if (value[k] === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${canonicalizeForSha256(value[k])}`);
  }
  return `{${parts.join(',')}}`;
}

async function scanTestCleanupInventory(env, saToken, actor, fetcher) {
  const allCollections = [...OPERATIONAL_CLEANUP_COLLECTIONS, ...PROTECTED_SCAN_COLLECTIONS];
  const results = await Promise.all(
    allCollections.map(async (col) => {
      const docs = await fsDrainCollection(env, saToken, col, { pageSize: 300, maxDocs: 600, maxPages: 2 }, fetcher).catch(() => []);
      return { col, docs: Array.isArray(docs) ? docs : [] };
    })
  );

  const deletableTestRecords = [];
  const protectedSkippedRecords = [];
  const deletableByCollection = {};
  let realDataProtectedCount = 0;
  let commitVoucherProtectedCount = 0;
  let templatesProtectedCount = 0;

  for (const { col, docs } of results) {
    for (const row of docs) {
      const docId = String(row?.id || '').trim();
      if (!docId) continue;
      const data = row?.data && typeof row.data === 'object' ? row.data : {};
      const pathStr = `${col}/${docId}`;
      const deleteReason = getDeletableTestReason(col, docId, data, actor);
      if (deleteReason) {
        deletableTestRecords.push({
          collection: col,
          docId,
          path: pathStr,
          matchedReason: deleteReason,
          dataEnv: String(data.dataEnv || ''),
          data
        });
        deletableByCollection[col] = (deletableByCollection[col] || 0) + 1;
      } else {
        const protectionCategory = classifyProtectionCategory(col, docId);
        if (protectionCategory === 'commit_voucher') {
          commitVoucherProtectedCount += 1;
        } else if (protectionCategory === 'template_config') {
          templatesProtectedCount += 1;
        } else {
          realDataProtectedCount += 1;
        }
        protectedSkippedRecords.push({
          collection: col,
          docId,
          path: pathStr,
          protectionCategory,
          dataEnv: String(data.dataEnv || '')
        });
      }
    }
  }

  deletableTestRecords.sort((a, b) => a.path.localeCompare(b.path));
  protectedSkippedRecords.sort((a, b) => a.path.localeCompare(b.path));

  return {
    deletableTestRecords,
    deletableByCollection,
    protectedSkippedRecords,
    realDataProtectedCount,
    commitVoucherProtectedCount,
    templatesProtectedCount
  };
}

async function handleSetBatch4SafetySwitches(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPER_ADMIN_REQUIRED',
        message: 'Chi Founder / SuperAdmin moi co quyen bat/tat cong tac an toan Go-Live.'
      },
      403,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};
    const prev = extractBatch4SafetySwitchesFromDocs({ financeLiveConfig: existing.financeLiveConfig }, existing);
    const next = {
      quyOmMailWatcherEnabled: body?.quyOmMailWatcherEnabled !== undefined
        ? Boolean(body.quyOmMailWatcherEnabled)
        : prev.quyOmMailWatcherEnabled,
      mbAutoReceiptLiveEnabled: body?.mbAutoReceiptLiveEnabled !== undefined
        ? Boolean(body.mbAutoReceiptLiveEnabled)
        : prev.mbAutoReceiptLiveEnabled
    };
    const existingFin = existing.financeLiveConfig && typeof existing.financeLiveConfig === 'object'
      ? existing.financeLiveConfig
      : {};
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', {
      ...existing,
      ...next,
      financeLiveConfig: {
        ...existingFin,
        ...next
      },
      updatedBy: actor.email,
      updatedAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'set_batch4_safety_switches',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: existing.activeDataEnv === 'live' ? 'live' : 'pilot',
      detail: { ...next }
    });
    return next;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    ...saved,
    batch4SafetySwitches: saved,
    updatedAt: nowIso,
    updatedBy: actor.email
  }, 200, corsHeaders);
}

async function handleInventoryTestDataDryRun(env, saToken, actor, fetcher, corsHeaders) {
  const personaBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPER_ADMIN_REQUIRED',
        message: 'Chi Founder / SuperAdmin moi co quyen kiem ke du lieu TEST.'
      },
      403,
      corsHeaders
    );
  }

  const inv = await scanTestCleanupInventory(env, saToken, actor, fetcher);
  const deletablePreview = inv.deletableTestRecords.slice(0, 200).map((r) => ({
    collection: r.collection,
    docId: r.docId,
    path: r.path,
    matchedReason: r.matchedReason,
    dataEnv: r.dataEnv
  }));
  const protectedPreview = inv.protectedSkippedRecords.slice(0, 200);

  return jsonResponse({
    ok: true,
    dryRun: true,
    deletableCount: inv.deletableTestRecords.length,
    deletableByCollection: inv.deletableByCollection,
    deletableTestRecords: deletablePreview,
    idsPreview: deletablePreview.map((r) => r.path),
    protectedSkippedCount: inv.protectedSkippedRecords.length,
    protectedSkippedRecords: protectedPreview,
    realDataProtectedCount: inv.realDataProtectedCount,
    commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
    templatesProtectedCount: inv.templatesProtectedCount
  }, 200, corsHeaders);
}

async function handleBackupTestDataSha256(env, saToken, actor, fetcher, corsHeaders) {
  const personaBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPER_ADMIN_REQUIRED',
        message: 'Chi Founder / SuperAdmin moi co quyen sao luu snapshot du lieu TEST.'
      },
      403,
      corsHeaders
    );
  }

  const inv = await scanTestCleanupInventory(env, saToken, actor, fetcher);
  const snapshotPayload = {
    schemaVersion: 'v6.8.31-test-cleanup-backup-v1',
    recordCount: inv.deletableTestRecords.length,
    records: inv.deletableTestRecords.map((r) => ({
      collection: r.collection,
      docId: r.docId,
      path: r.path,
      matchedReason: r.matchedReason,
      data: r.data
    }))
  };
  const canonicalJson = canonicalizeForSha256(snapshotPayload);
  const backupSha256 = await sha256HexEdge(canonicalJson);
  const nowIso = new Date().toISOString();
  const vn = getVnDateParts();
  const backupId = `BKP_TEST_${vn.isoDate.replace(/-/g, '')}_${backupSha256.slice(0, 12).toUpperCase()}`;

  const backupReceipt = {
    backupId,
    backupSha256,
    recordCount: inv.deletableTestRecords.length,
    collectionsSummary: inv.deletableByCollection,
    recordPaths: inv.deletableTestRecords.slice(0, 1000).map((r) => r.path),
    realDataProtectedCount: inv.realDataProtectedCount,
    commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
    templatesProtectedCount: inv.templatesProtectedCount,
    snapshotBytes: canonicalJson.length,
    createdAt: nowIso,
    actorEmail: actor.email,
    immutable: true
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.TEST_CLEANUP_BACKUPS, backupId, backupReceipt);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'backup_test_data_sha256',
      entityType: 'test_cleanup_backup',
      entityId: backupId,
      dataEnv: 'pilot',
      detail: {
        backupId,
        backupSha256,
        recordCount: inv.deletableTestRecords.length,
        realDataProtectedCount: inv.realDataProtectedCount,
        commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
        templatesProtectedCount: inv.templatesProtectedCount
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    backupId,
    backupSha256,
    recordCount: inv.deletableTestRecords.length,
    createdAt: nowIso,
    actorEmail: actor.email,
    collectionsSummary: inv.deletableByCollection,
    realDataProtectedCount: inv.realDataProtectedCount,
    commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
    templatesProtectedCount: inv.templatesProtectedCount
  }, 200, corsHeaders);
}

async function handleExecuteTestDataCleanup(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (personaBlock) return personaBlock;

  // Factor 1: SuperAdmin / Founder RBAC
  if (!isStrictFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPER_ADMIN_REQUIRED',
        message: 'Chi Founder / SuperAdmin moi co quyen don sach du lieu TEST.'
      },
      403,
      corsHeaders
    );
  }

  // Factor 2: Valid backupId in ops_test_cleanup_backups AND exact matching backupSha256
  const backupId = cleanOpsDocId(body?.backupId || '', 96);
  const providedSha256 = String(body?.backupSha256 || '').trim().toLowerCase();
  if (!backupId || !/^[a-f0-9]{64}$/.test(providedSha256)) {
    return jsonResponse(
      {
        ok: false,
        error: 'BACKUP_SHA256_REQUIRED_OR_MISMATCH',
        message: 'Bat buoc phai co backupId va ma kiem dinh SHA-256 hop le truoc khi don du lieu TEST.'
      },
      409,
      corsHeaders
    );
  }

  const backupDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.TEST_CLEANUP_BACKUPS, backupId, fetcher).catch(() => null);
  const storedSha256 = String(backupDoc?.data?.backupSha256 || '').trim().toLowerCase();
  if (!backupDoc || !backupDoc.data || !/^[a-f0-9]{64}$/.test(storedSha256) || !timingSafeEqualStr(storedSha256, providedSha256)) {
    return jsonResponse(
      {
        ok: false,
        error: 'BACKUP_SHA256_REQUIRED_OR_MISMATCH',
        message: 'Ban sao luu SHA-256 khong ton tai hoac khong khop trong ops_test_cleanup_backups.'
      },
      409,
      corsHeaders
    );
  }

  // Factor 3: Explicit confirmPhrase === 'XOA DU LIEU TEST'
  const confirmPhrase = String(body?.confirmPhrase || '').trim();
  if (confirmPhrase !== 'XOA DU LIEU TEST') {
    return jsonResponse(
      {
        ok: false,
        error: 'CONFIRM_PHRASE_REQUIRED',
        message: 'Vui long nhap chinh xac cum tu xac nhan "XOA DU LIEU TEST".'
      },
      400,
      corsHeaders
    );
  }

  const inv = await scanTestCleanupInventory(env, saToken, actor, fetcher);
  const nowIso = new Date().toISOString();
  const verifiedToDelete = [];
  const deletedByCollection = {};

  for (const rec of inv.deletableTestRecords) {
    // Re-check hard protection & strict test predicate before every single delete
    if (isHardProtectedTarget(rec.collection, rec.docId)) continue;
    const verifiedReason = getDeletableTestReason(rec.collection, rec.docId, rec.data, actor);
    if (!verifiedReason) continue;
    verifiedToDelete.push(rec);
    deletedByCollection[rec.collection] = (deletedByCollection[rec.collection] || 0) + 1;
  }

  const CHUNK_SIZE = 180;
  let deletedCount = 0;

  if (verifiedToDelete.length === 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'execute_test_data_cleanup',
        entityType: 'test_cleanup_backup',
        entityId: backupId,
        dataEnv: 'pilot',
        detail: {
          backupId,
          backupSha256: storedSha256,
          deletedCount: 0,
          remainingTestRecords: 0,
          realDataProtectedCount: inv.realDataProtectedCount,
          commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
          templatesProtectedCount: inv.templatesProtectedCount
        }
      });
    }, { fetcher });
  } else {
    for (let i = 0; i < verifiedToDelete.length; i += CHUNK_SIZE) {
      const chunk = verifiedToDelete.slice(i, i + CHUNK_SIZE);
      const isLastChunk = i + CHUNK_SIZE >= verifiedToDelete.length;
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const rec of chunk) {
          if (isHardProtectedTarget(rec.collection, rec.docId)) continue;
          if (!getDeletableTestReason(rec.collection, rec.docId, rec.data, actor)) continue;
          tx.delete(rec.collection, rec.docId);
          deletedCount += 1;
        }
        if (isLastChunk) {
          appendOpsAuditInTx(tx, {
            actor,
            action: 'execute_test_data_cleanup',
            entityType: 'test_cleanup_backup',
            entityId: backupId,
            dataEnv: 'pilot',
            detail: {
              backupId,
              backupSha256: storedSha256,
              deletedCount,
              deletedByCollection,
              remainingTestRecords: Math.max(0, inv.deletableTestRecords.length - deletedCount),
              realDataProtectedCount: inv.realDataProtectedCount,
              commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
              templatesProtectedCount: inv.templatesProtectedCount
            }
          });
        }
      }, { fetcher });
    }
  }

  const remainingTestRecords = Math.max(0, inv.deletableTestRecords.length - deletedCount);

  return jsonResponse({
    ok: true,
    deletedCount,
    deletedByCollection,
    remainingTestRecords,
    realDataUntouched: true,
    commitVoucherUntouched: true,
    templatesUntouched: true,
    realDataProtectedCount: inv.realDataProtectedCount,
    commitVoucherProtectedCount: inv.commitVoucherProtectedCount,
    templatesProtectedCount: inv.templatesProtectedCount,
    backupId,
    backupSha256: storedSha256,
    executedAt: nowIso,
    actorEmail: actor.email
  }, 200, corsHeaders);
}

export const AUTO_RESET_2027_CUTOFF_DATE = '2027-01-01';
export const AUTO_RESET_2027_CUTOFF_ISO = '2026-12-31T17:00:00.000Z'; // 2027-01-01 00:00:00.000 +07:00 (Asia/Ho_Chi_Minh)
export const AUTO_RESET_2027_CUTOFF_MS = Date.parse(AUTO_RESET_2027_CUTOFF_ISO);
export const AUTO_RESET_2027_DOC_ID = 'auto_reset_2027_cutover';

export const PRE_2027_RESET_COLLECTIONS = Object.freeze([
  OPS_COLLECTIONS.ORDERS,
  OPS_COLLECTIONS.ORDER_ITEMS,
  OPS_COLLECTIONS.VOUCHERS_CASH,
  OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS,
  OPS_COLLECTIONS.BANK_TRANSACTIONS,
  OPS_COLLECTIONS.PAYMENT_ALLOCATIONS,
  OPS_COLLECTIONS.INVOICE_REQUESTS,
  OPS_COLLECTIONS.COMMISSIONS,
  OPS_COLLECTIONS.COMMISSION_CLOSURES,
  OPS_COLLECTIONS.COMMISSION_ADJUSTMENTS,
  OPS_COLLECTIONS.ORDER_COMMENTS,
  OPS_COLLECTIONS.NOTIFICATIONS,
  OPS_COLLECTIONS.ORDER_INDEX,
  OPS_COLLECTIONS.LOOKUP_INDEX,
  OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE,
  OPS_COLLECTIONS.PILOT_SHEET_MIRRORS,
  OPS_COLLECTIONS.EMAIL_THREADS,
  OPS_COLLECTIONS.OUTBOUND_OUTBOX,
  OPS_COLLECTIONS.DELETE_REQUESTS,
  OPS_COLLECTIONS.IDEMPOTENCY,
  OPS_COLLECTIONS.PILOT_CTV_REQUESTS,
  OPS_COLLECTIONS.SALES_POINTS_LEDGER,
  OPS_COLLECTIONS.SALES_POINTS_SUMMARY,
  OPS_COLLECTIONS.SALES_POINTS_PAYOUTS,
  OPS_COLLECTIONS.ALLOTMENT_SPLITS,
  OPS_COLLECTIONS.ALLOTMENT_NIGHTS,
  OPS_COLLECTIONS.ALLOTMENT_EVENTS,
  OPS_COLLECTIONS.QR_WEBHOOK_EVENTS,
  'portal_orders',
  OPS_COLLECTIONS.CTV_VOUCHERS,
  OPS_COLLECTIONS.VOUCHER_HOLDS
]);

/**
 * Vietnam-timezone-exact predicate (2027-01-01 00:00:00+07:00 === 2026-12-31T17:00:00.000Z).
 * Ensures records created at 2027-01-01 00:01+07:00 (whose UTC date is still 2026-12-31) are NEVER wiped.
 */
export function isRecordBefore2027VnMidnight(col, rowId, data, cutoffDate = AUTO_RESET_2027_CUTOFF_DATE, cutoffMs = AUTO_RESET_2027_CUTOFF_MS) {
  const d = data || {};
  const envStr = String(d.dataEnv || '').trim().toLowerCase();
  if (envStr === 'pilot' || d.isTest === true) return true;

  // Check full ISO timestamps first (exact epoch comparison against 2027-01-01T00:00:00+07:00)
  for (const tsField of ['createdAt', 'bookedAt', 'updatedAt']) {
    const rawTs = String(d[tsField] || '').trim();
    if (rawTs.length >= 16 && rawTs.includes('T')) {
      const parsedMs = Date.parse(rawTs);
      if (Number.isFinite(parsedMs)) {
        return parsedMs < cutoffMs;
      }
    }
  }

  // Fallback for date-only business fields (YYYY-MM-DD in VN local date)
  for (const dateField of ['bookedDate', 'voucherDate', 'txDate', 'statementDate']) {
    const rawDate = String(d[dateField] || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      return rawDate < cutoffDate;
    }
  }

  // Sharded order index docs: wipe pilot or 2026 shards (preserve fresh >= 2027 shards without pre-cutoff timestamps)
  if (col === OPS_COLLECTIONS.ORDER_INDEX) {
    const idLower = String(rowId || '').toLowerCase();
    if (idLower.includes('pilot') || /_m_202[0-6]/.test(idLower)) return true;
  }
  return false;
}

export async function executeAutoReset2027CutoverPass(env, saToken, fetcher, options = {}) {
  const nowMs = Number.isFinite(options?.nowMs) ? Number(options.nowMs) : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorEmail = String(options?.actorEmail || 'system-2027-cutover@timestravel.vn');
  const maxCollectionsPerPass = Math.max(1, Math.min(12, Number(options?.maxCollectionsPerPass) || 6));

  if (nowMs < AUTO_RESET_2027_CUTOFF_MS) {
    return {
      ok: true,
      status: 'ARMED_WAITING_2027',
      cutoffVn: '2027-01-01 00:00:00+07:00',
      cutoffUtc: AUTO_RESET_2027_CUTOFF_ISO,
      nowUtc: nowIso,
      secondsRemaining: Math.max(0, Math.ceil((AUTO_RESET_2027_CUTOFF_MS - nowMs) / 1000)),
      deletedThisPass: 0,
      totalDeleted: 0,
      hasMore: false
    };
  }

  const stateDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AUTO_RESET_2027_DOC_ID, fetcher).catch(() => null);
  const state = stateDoc?.data || {};
  if (state.status === 'COMPLETED') {
    return {
      ok: true,
      status: 'COMPLETED',
      alreadyCompleted: true,
      completedAt: state.completedAt || null,
      totalDeleted: Number(state.totalDeleted || 0),
      countsByCollection: state.countsByCollection || {},
      deletedThisPass: 0,
      hasMore: false
    };
  }

  let colIndex = Math.max(0, Number(state.nextCollectionIndex || 0));
  const countsByCollection = { ...(state.countsByCollection || {}) };
  let totalDeleted = Number(state.totalDeleted || 0);
  let deletedThisPass = 0;
  let collectionsProcessed = 0;
  let hitPageCap = false;

  while (colIndex < PRE_2027_RESET_COLLECTIONS.length && collectionsProcessed < maxCollectionsPerPass) {
    const col = PRE_2027_RESET_COLLECTIONS[colIndex];
    const docs = await fsDrainCollection(env, saToken, col, { pageSize: 200, maxDocs: 200, maxPages: 1 }, fetcher).catch(() => []);
    const toDelete = [];
    for (const row of docs) {
      if (isHardProtectedTarget(col, row.id)) continue;
      if (isRecordBefore2027VnMidnight(col, row.id, row.data, AUTO_RESET_2027_CUTOFF_DATE, AUTO_RESET_2027_CUTOFF_MS)) {
        toDelete.push({ collection: col, docId: row.id });
      }
    }

    if (toDelete.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const item of toDelete) {
          tx.delete(item.collection, item.docId);
        }
      }, { fetcher });
      deletedThisPass += toDelete.length;
      totalDeleted += toDelete.length;
      countsByCollection[col] = (countsByCollection[col] || 0) + toDelete.length;
    }

    collectionsProcessed += 1;
    // If collection returned a full page of 200 and we deleted some, stay on this collection for the next pass to drain 100%
    if (docs.length >= 200 && toDelete.length > 0) {
      hitPageCap = true;
      break;
    }
    colIndex += 1;
  }

  const doneAllCollections = !hitPageCap && colIndex >= PRE_2027_RESET_COLLECTIONS.length;

  if (!doneAllCollections) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AUTO_RESET_2027_DOC_ID, {
        status: 'IN_PROGRESS',
        cutoffDate: AUTO_RESET_2027_CUTOFF_DATE,
        cutoffUtc: AUTO_RESET_2027_CUTOFF_ISO,
        nextCollectionIndex: colIndex,
        totalCollections: PRE_2027_RESET_COLLECTIONS.length,
        totalDeleted,
        countsByCollection,
        startedAt: state.startedAt || nowIso,
        updatedAt: nowIso,
        triggeredBy: actorEmail
      });
    }, { fetcher });
    return {
      ok: true,
      status: 'IN_PROGRESS',
      nextCollectionIndex: colIndex,
      totalCollections: PRE_2027_RESET_COLLECTIONS.length,
      deletedThisPass,
      totalDeleted,
      countsByCollection,
      hasMore: true
    };
  }

  // Final pass complete: reset all Live counters to 1, write audit log, and permanently seal status = COMPLETED
  const resetPrefixes = ['TIMESBK', 'TIMESDVL', 'TIMESTD', 'PT', 'PC', 'GD', 'PTC'];
  await runFirestoreTransaction(env, saToken, async (tx) => {
    for (const prefix of resetPrefixes) {
      const counterId = `live_${prefix}`;
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: 'live',
        prefix,
        startNumber: 1,
        currentSeq: 0,
        isLockedByAccountant: true,
        resetForAccountingStartDate: AUTO_RESET_2027_CUTOFF_DATE,
        updatedBy: actorEmail,
        updatedAt: nowIso
      });
    }
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AUTO_RESET_2027_DOC_ID, {
      status: 'COMPLETED',
      cutoffDate: AUTO_RESET_2027_CUTOFF_DATE,
      cutoffUtc: AUTO_RESET_2027_CUTOFF_ISO,
      nextCollectionIndex: PRE_2027_RESET_COLLECTIONS.length,
      totalCollections: PRE_2027_RESET_COLLECTIONS.length,
      totalDeleted,
      countsByCollection,
      resetPrefixes,
      startedAt: state.startedAt || nowIso,
      completedAt: nowIso,
      updatedAt: nowIso,
      triggeredBy: actorEmail
    });
    appendOpsAuditInTx(tx, {
      actor: { email: actorEmail, staffRole: 'super_admin' },
      action: 'auto_reset_2027_midnight_cutover',
      entityType: 'system_config',
      entityId: AUTO_RESET_2027_DOC_ID,
      dataEnv: 'live',
      detail: {
        cutoffDate: AUTO_RESET_2027_CUTOFF_DATE,
        cutoffUtc: AUTO_RESET_2027_CUTOFF_ISO,
        totalDeleted,
        countsByCollection,
        resetPrefixes
      }
    });
  }, { fetcher });

  return {
    ok: true,
    status: 'COMPLETED',
    completedAt: nowIso,
    deletedThisPass,
    totalDeleted,
    countsByCollection,
    resetPrefixes,
    hasMore: false
  };
}

function canManageSoftLaunchLive(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true || actor.isPersonaPreview === true || actor.pilotPersonaActive) return false;
  // T23-M16 + [16.1]: LIVE toggle and RESET 2027 are strictly restricted to REAL Founder/SuperAdmin only
  // (NEVER General Accountant NV005, generic role='admin', Sales, Manager, or any Pilot Persona).
  return actor.canViewTechnicalAdmin === true;
}

async function handleEnableSoftLaunchLive(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!canManageSoftLaunchLive(actor)) {
    return jsonResponse(
      { ok: false, error: 'SOFT_LAUNCH_LIVE_FORBIDDEN', message: 'Chỉ Quản trị viên / Founder mới có quyền bật chế độ LIVE chạy thử trước kỳ kế toán 01/01/2027.' },
      403,
      corsHeaders
    );
  }
  const accountingStartDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.liveAccountingStartDate || '').trim())
    ? String(body.liveAccountingStartDate).trim()
    : '2027-01-01';
  const gmailMode = body?.gmailSendMode === 'preview_only' ? 'preview_only' : 'live';
  const nowIso = new Date().toISOString();

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default');
    const snapMap = await tx.batchGet([cfgName]);
    const existing = snapMap.get(cfgName)?.data || {};

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', {
      ...existing,
      activeDataEnv: 'live',
      counterMode: 'live_locked',
      gmailSendMode: gmailMode,
      liveAccountingStartDate: accountingStartDate,
      softLaunchLiveEnabledAt: nowIso,
      softLaunchLiveEnabledBy: actor.email,
      goLiveVerifiedAt: existing.goLiveVerifiedAt || nowIso,
      goLivePromotedBy: existing.goLivePromotedBy || actor.email,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'enable_soft_launch_live',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: 'live',
      detail: { activeDataEnv: 'live', gmailSendMode: gmailMode, liveAccountingStartDate: accountingStartDate }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    activeDataEnv: 'live',
    gmailSendMode: gmailMode,
    counterMode: 'live_locked',
    liveAccountingStartDate: accountingStartDate,
    softLaunchLiveEnabledAt: nowIso,
    message: `Đã bật chế độ LIVE (Gmail gửi thật = ${gmailMode}). Mọi đơn/dữ liệu test trước ${accountingStartDate} đều có thể xóa và dọn sạch 1 chạm khi bước sang kỳ kế toán ${accountingStartDate}.`
  }, 200, corsHeaders);
}

async function handleResetPre2027TestData(env, saToken, actor, body, fetcher, corsHeaders) {
  const personaBlock = assertNotAnyPilotPersonaForConfigWrite(actor, corsHeaders);
  if (personaBlock) return personaBlock;
  if (!canManageSoftLaunchLive(actor)) {
    return jsonResponse(
      { ok: false, error: 'RESET_PRE2027_FORBIDDEN', message: 'Chỉ Quản trị viên / Founder mới được dọn sạch dữ liệu test trước kỳ kế toán 01/01/2027.' },
      403,
      corsHeaders
    );
  }
  const cutoffDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.cutoffDate || '').trim())
    ? String(body.cutoffDate).trim()
    : '2027-01-01';
  const dryRun = body?.dryRun === true;
  if (!dryRun && String(body?.confirmPhrase || '').trim().toUpperCase() !== 'RESET 2027') {
    return jsonResponse(
      { ok: false, error: 'CONFIRM_PHRASE_REQUIRED', message: 'Vui lòng nhập chính xác cụm từ xác nhận "RESET 2027" để dọn sạch dữ liệu test trước 01/01/2027.' },
      400,
      corsHeaders
    );
  }

  const targets = [];
  const countsByCollection = {};
  for (const col of PRE_2027_RESET_COLLECTIONS) {
    const docs = await fsDrainCollection(env, saToken, col, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []);
    for (const row of docs) {
      if (isHardProtectedTarget(col, row.id)) continue;
      if (isRecordBefore2027VnMidnight(col, row.id, row.data, cutoffDate, AUTO_RESET_2027_CUTOFF_MS)) {
        targets.push({ collection: col, docId: row.id });
        countsByCollection[col] = (countsByCollection[col] || 0) + 1;
      }
    }
  }

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      cutoffDate,
      totalEligibleDocs: targets.length,
      countsByCollection,
      protectedIntact: ['ops_suppliers (336 NCC)', 'ops_mail_credentials', 'portal_admins', 'ops_staff_profiles', 'portal_public (Bảng giá/Catalog)', 'ops_system_config', 'ops_audit_logs']
    }, 200, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const batchSize = 200;
  let deletedCount = 0;
  for (let i = 0; i < targets.length; i += batchSize) {
    const slice = targets.slice(i, i + batchSize);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const item of slice) {
        tx.delete(item.collection, item.docId);
      }
    }, { fetcher });
    deletedCount += slice.length;
  }

  const resetPrefixes = ['TIMESBK', 'TIMESDVL', 'TIMESTD', 'PT', 'PC', 'GD', 'PTC'];
  await runFirestoreTransaction(env, saToken, async (tx) => {
    for (const prefix of resetPrefixes) {
      const counterId = `live_${prefix}`;
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: 'live',
        prefix,
        startNumber: 1,
        currentSeq: 0,
        isLockedByAccountant: true,
        resetForAccountingStartDate: cutoffDate,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: 'reset_pre_2027_test_data',
      entityType: 'system_config',
      entityId: 'default',
      dataEnv: 'live',
      detail: { cutoffDate, deletedCount, countsByCollection, resetPrefixes }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dryRun: false,
    cutoffDate,
    deletedCount,
    countsByCollection,
    resetPrefixes,
    message: `Đã dọn sạch ${deletedCount} bản ghi test trước ngày ${cutoffDate} và đưa bộ đếm Live về số 1. Danh mục NCC, Bảng giá, Nhân sự & kết nối Gmail/Zalo/Tingee được bảo toàn 100%.`
  }, 200, corsHeaders);
}

export async function onRequestGet(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);
  const url = new URL(request.url);
  const action = String(url.searchParams.get('action') || '').trim().toLowerCase();
  if (action === 'get_public_brand_logo') {
    return handleGetPublicBrandLogo(env, fetcher, corsHeaders);
  }
  if (action === 'run_2027_cutover_check') {
    try {
      const saToken = await getSaToken(env, fetcher);
      const result = await executeAutoReset2027CutoverPass(env, saToken, fetcher, {
        actorEmail: 'scheduled-2027-midnight@timestravel.vn',
        maxCollectionsPerPass: 6
      });
      return jsonResponse(result, 200, { ...corsHeaders, 'Cache-Control': 'no-store' });
    } catch (err) {
      return jsonResponse({ ok: false, error: 'CUTOVER_CHECK_FAILED', message: err?.message || 'Lỗi kiểm tra chuyển giao 2027' }, 500, corsHeaders);
    }
  }
  return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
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

  const action = String(body?.action || '').trim().toLowerCase();
  if (action === 'get_public_brand_logo') {
    return handleGetPublicBrandLogo(env, fetcher, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  try {
    if (action === 'bootstrap') {
      return await handleBootstrap(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'get_config' || action === 'get') {
      return await handleGetConfig(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'save_company_brand_logo') {
      return await handleSaveCompanyBrandLogo(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'save_system_config' || action === 'update' || action === 'update_config' || action === 'save_notification_thresholds' || action === 'update_notification_thresholds') {
      return await handleSaveSystemConfig(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'rebuild_order_index') {
      return await handleRebuildOrderIndex(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'save_finance_live_config' || action === 'update_finance_config') {
      return await handleSaveFinanceLiveConfig(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'set_kill_switches') {
      return await handleSetKillSwitches(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'set_batch4_safety_switches' || action === 'set_safety_switches') {
      return await handleSetBatch4SafetySwitches(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'inventory_test_data_dry_run') {
      return await handleInventoryTestDataDryRun(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'backup_test_data_sha256') {
      return await handleBackupTestDataSha256(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'execute_test_data_cleanup') {
      return await handleExecuteTestDataCleanup(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'update_counter_seed') {
      return await handleUpdateCounterSeed(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'golive_status' || action === 'get_golive_readiness') {
      return await handleGoLiveStatus(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'save_golive_role_signoff') {
      return await handleSaveGoLiveRoleSignoff(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'enable_soft_launch_live') {
      return await handleEnableSoftLaunchLive(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'reset_pre_2027_test_data') {
      return await handleResetPre2027TestData(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'promote_pilot_to_live') {
      return await handlePromotePilotToLive(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'seed_pilot_v684_demo') {
      return await handleSeedPilotV684Demo(env, auth.saToken, auth.actor, fetcher, corsHeaders);
    }
    if (action === 'seed_pilot_the14') {
      return await handleSeedPilotThe14(env, auth.saToken, auth.actor, fetcher, corsHeaders);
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
