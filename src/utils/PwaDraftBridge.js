/* TimesTravelCTV v6.8.19 | PWA Update Draft & Route Recovery Bridge (#3)
 * - Zero static imports from src/views/ops/ (strictly decoupled via provider registry & global hook).
 * - Persists up to 5 tab-scoped drafts in localStorage (tt_pwa_draft_store_v1) with 30-minute TTL.
 * - 5-part isolation key: `${uid}::${role}::${personaScope}::${dataEnv}::${tabId}`
 *   (falls back to most recent matching 4-part prefix when iOS Safari PWA wipes sessionStorage).
 * - Mirrors KLV_PENDING_TARGET_KEY to localStorage with TTL + uid guard for iOS PWA hard reloads.
 * - Strictly strips sensitive fields (OTP, password, token, secret, card, cvv) and File/Blob/Base64 attachments.
 * - Never auto-submits orders, emails, bookings, or pending network actions on restore.
 */

export const PWA_DRAFT_STORE_KEY = 'tt_pwa_draft_store_v1';
export const PWA_TAB_ID_KEY = 'tt_pwa_tab_id_v1';
export const KLV_PENDING_MIRROR_KEY = 'tt_klv_pending_target_mirror_v1';
export const PWA_DRAFT_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const PWA_DRAFT_MAX_SLOTS = 5;

const SENSITIVE_KEY_RE = /(?:pass(?:word)?|otp|\bpin\b|pin(?:code|num)|cvv|cvc|card(?:num|no|number)?|token|secret|\bauth\b|auth(?:token|header)|cookie|credential|session|privatekey|apikey|\bfiles?\b|attachment|blob|binary|voucherfile|receiptfile|proofimage|dataurl|base64)/i;
const SENSITIVE_VALUE_RE = /^data:[^;,]+;base64,/i;

const providers = new Map();
let activeContextGetter = null;
let fallbackTabId = '';

function safeStorageGet(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(storage, key, value) {
  try {
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeStorageRemove(storage, key) {
  try {
    if (!storage) return;
    storage.removeItem(key);
  } catch {
    // ignore quota / private browsing errors
  }
}

export function isLocalStorageWritable(storage = globalThis.localStorage) {
  try {
    if (!storage) return false;
    const probe = '__tt_pwa_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function getOrCreateTabId(session = globalThis.sessionStorage) {
  const existing = safeStorageGet(session, PWA_TAB_ID_KEY);
  if (existing && /^[a-z0-9_-]{6,48}$/i.test(existing)) return existing;
  if (fallbackTabId) return fallbackTabId;
  const generated = 't_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  fallbackTabId = generated;
  safeStorageSet(session, PWA_TAB_ID_KEY, generated);
  return generated;
}

export function normalizeDraftScope(raw = {}, session = globalThis.sessionStorage) {
  const uid = String(raw.uid || 'anon').trim() || 'anon';
  const role = String(raw.role || 'guest').trim().toLowerCase() || 'guest';
  const personaScope = String(raw.personaScope || 'self').trim().toLowerCase() || 'self';
  const dataEnv = String(raw.dataEnv || 'pilot').trim().toLowerCase() || 'pilot';
  const tabId = String(raw.tabId || getOrCreateTabId(session)).trim() || getOrCreateTabId(session);
  return { uid, role, personaScope, dataEnv, tabId };
}

export function buildDraftSlotKey(scope) {
  const s = normalizeDraftScope(scope);
  return `${s.uid}::${s.role}::${s.personaScope}::${s.dataEnv}::${s.tabId}`;
}

export function buildDraftScopePrefix(scope) {
  const s = normalizeDraftScope(scope);
  return `${s.uid}::${s.role}::${s.personaScope}::${s.dataEnv}::`;
}

export function sanitizeDraftData(input, { maxDepth = 6, seen = new WeakSet() } = {}) {
  const strippedFields = [];

  function walk(val, depth, path) {
    if (val === null || val === undefined) return val;
    const t = typeof val;
    if (t === 'boolean' || t === 'number') return Number.isFinite(val) || t === 'boolean' ? val : null;
    if (t === 'string') {
      if (SENSITIVE_VALUE_RE.test(val) || val.length > 20000) {
        strippedFields.push(path || 'binary_string');
        return undefined;
      }
      return val;
    }
    if (t !== 'object') return undefined;
    if (typeof File !== 'undefined' && val instanceof File) {
      strippedFields.push(path || 'file');
      return undefined;
    }
    if (typeof Blob !== 'undefined' && val instanceof Blob) {
      strippedFields.push(path || 'blob');
      return undefined;
    }
    if (depth >= maxDepth) return undefined;
    if (seen.has(val)) return undefined;
    seen.add(val);

    if (Array.isArray(val)) {
      const outArr = [];
      for (let i = 0; i < Math.min(val.length, 80); i++) {
        const cleaned = walk(val[i], depth + 1, `${path}[${i}]`);
        if (cleaned !== undefined) outArr.push(cleaned);
      }
      return outArr;
    }

    const outObj = {};
    for (const [k, v] of Object.entries(val)) {
      const nextPath = path ? `${path}.${k}` : k;
      if (SENSITIVE_KEY_RE.test(k)) {
        if (v !== undefined && v !== null && v !== '') strippedFields.push(nextPath);
        continue;
      }
      const cleaned = walk(v, depth + 1, nextPath);
      if (cleaned !== undefined) outObj[k] = cleaned;
    }
    return outObj;
  }

  const sanitized = walk(input, 0, '');
  return {
    data: sanitized && typeof sanitized === 'object' ? sanitized : {},
    strippedFields
  };
}

function readRawStore(storage = globalThis.localStorage, now = Date.now()) {
  const raw = safeStorageGet(storage, PWA_DRAFT_STORE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const valid = {};
    for (const [k, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') continue;
      const exp = Number(entry.expiresAt || 0);
      if (!Number.isFinite(exp) || exp <= now) continue;
      valid[k] = entry;
    }
    return valid;
  } catch {
    return {};
  }
}

function writeRawStore(store, storage = globalThis.localStorage) {
  const entries = Object.entries(store || {})
    .sort((a, b) => Number(b[1]?.savedAt || 0) - Number(a[1]?.savedAt || 0))
    .slice(0, PWA_DRAFT_MAX_SLOTS);
  const compact = Object.fromEntries(entries);
  if (!entries.length) {
    safeStorageRemove(storage, PWA_DRAFT_STORE_KEY);
    return true;
  }
  return safeStorageSet(storage, PWA_DRAFT_STORE_KEY, JSON.stringify(compact));
}

export function setPwaDraftContextGetter(fn) {
  activeContextGetter = typeof fn === 'function' ? fn : null;
}

export function getActiveDraftScope(override = null) {
  const base = typeof activeContextGetter === 'function'
    ? (activeContextGetter() || {})
    : {};
  return normalizeDraftScope({ ...base, ...(override || {}) });
}

export function registerPwaDraftProvider(providerId, handlers = {}) {
  const id = String(providerId || '').trim();
  if (!id) return () => {};
  providers.set(id, {
    id,
    capture: typeof handlers.capture === 'function' ? handlers.capture : null,
    hasUnsavedWork: typeof handlers.hasUnsavedWork === 'function' ? handlers.hasUnsavedWork : null,
    hasUnrecoverableItems: typeof handlers.hasUnrecoverableItems === 'function' ? handlers.hasUnrecoverableItems : null,
    clear: typeof handlers.clear === 'function' ? handlers.clear : null
  });
  return () => {
    providers.delete(id);
  };
}

export function inspectUnsavedWorkBeforeUpdate() {
  const dirtyProviders = [];
  const unrecoverableReasons = [];
  const storageWritable = isLocalStorageWritable();
  if (!storageWritable) {
    unrecoverableReasons.push('Trình duyệt đang chặn lưu tạm (chế độ riêng tư hoặc hết bộ nhớ) — dữ liệu chưa lưu sẽ không khôi phục được sau khi tải lại.');
  }
  for (const [id, p] of providers.entries()) {
    try {
      const dirty = p.hasUnsavedWork ? Boolean(p.hasUnsavedWork()) : false;
      if (dirty) dirtyProviders.push(id);
      if (p.hasUnrecoverableItems) {
        const reason = p.hasUnrecoverableItems();
        if (reason) unrecoverableReasons.push(String(reason));
      }
    } catch {
      unrecoverableReasons.push(`Không thể đọc trạng thái biểu mẫu "${id}" để lưu tạm.`);
    }
  }
  return {
    hasUnsavedWork: dirtyProviders.length > 0,
    dirtyProviders,
    storageWritable,
    canRecoverSafely: storageWritable && unrecoverableReasons.length === 0,
    unrecoverableReasons
  };
}

export function capturePwaUpdateSnapshot({
  scopeOverride = null,
  routeState = null,
  storage = globalThis.localStorage,
  session = globalThis.sessionStorage,
  now = Date.now(),
  ttlMs = PWA_DRAFT_TTL_MS
} = {}) {
  const scope = getActiveDraftScope(scopeOverride);
  const slotKey = buildDraftSlotKey(scope);
  const drafts = {};
  const warnings = [];
  let hasAnyDraft = false;

  for (const [id, p] of providers.entries()) {
    if (!p.capture) continue;
    try {
      const captured = p.capture();
      if (!captured || typeof captured !== 'object') continue;
      const { data, strippedFields } = sanitizeDraftData(captured);
      if (strippedFields.length > 0) {
        warnings.push(`Không lưu tạm ${strippedFields.length} trường nhạy cảm/tệp đính kèm tại ${id}.`);
      }
      if (Object.keys(data).length > 0) {
        drafts[id] = data;
        hasAnyDraft = true;
      }
    } catch {
      warnings.push(`Không thể lưu tạm biểu mẫu ${id}.`);
    }
  }

  const loc = globalThis.location;
  const fallbackRoute = loc
    ? {
        pathname: String(loc.pathname || '/'),
        search: String(loc.search || ''),
        hash: String(loc.hash || '')
      }
    : { pathname: '/', search: '', hash: '' };
  const cleanRoute = sanitizeDraftData(routeState || fallbackRoute).data;

  const record = {
    schemaVersion: 1,
    slotKey,
    scope,
    route: cleanRoute,
    drafts,
    hasAnyDraft,
    savedAt: now,
    expiresAt: now + Math.max(60 * 1000, Number(ttlMs) || PWA_DRAFT_TTL_MS),
    autoSubmitBlocked: true
  };

  const store = readRawStore(storage, now);
  store[slotKey] = record;
  const ok = writeRawStore(store, storage);

  // Also mirror KLV pending target from sessionStorage to localStorage for iOS Safari PWA survival
  mirrorKlvPendingTargetToLocal({ uid: scope.uid, session, storage, now, ttlMs });

  return {
    ok,
    slotKey,
    hasAnyDraft,
    warnings,
    record: ok ? record : null
  };
}

export function peekRestorablePwaSnapshot({
  scopeOverride = null,
  storage = globalThis.localStorage,
  session = globalThis.sessionStorage,
  now = Date.now()
} = {}) {
  const scope = getActiveDraftScope(scopeOverride);
  const store = readRawStore(storage, now);
  const exactKey = buildDraftSlotKey(scope);
  if (store[exactKey]) {
    return { matched: 'exact', slotKey: exactKey, record: store[exactKey] };
  }
  // iOS Safari standalone PWA fallback: sessionStorage tabId may reset after hard reload,
  // so match the newest unexpired slot with identical 4-part security boundary (uid + role + persona + env).
  const prefix = buildDraftScopePrefix(scope);
  const candidates = Object.entries(store)
    .filter(([k, rec]) => k.startsWith(prefix) && rec && rec.scope?.uid === scope.uid && rec.scope?.role === scope.role && rec.scope?.personaScope === scope.personaScope && rec.scope?.dataEnv === scope.dataEnv)
    .sort((a, b) => Number(b[1]?.savedAt || 0) - Number(a[1]?.savedAt || 0));
  if (candidates.length > 0) {
    return { matched: 'ios_prefix_fallback', slotKey: candidates[0][0], record: candidates[0][1] };
  }
  return { matched: 'none', slotKey: null, record: null };
}

export function consumeRestorablePwaSnapshot(opts = {}) {
  const storage = opts.storage || globalThis.localStorage;
  const now = opts.now ?? Date.now();
  const found = peekRestorablePwaSnapshot(opts);
  if (!found.record || !found.slotKey) return null;
  const store = readRawStore(storage, now);
  delete store[found.slotKey];
  writeRawStore(store, storage);
  return found.record;
}

export function clearPwaDraftsForScope(scopeOverride = null, { storage = globalThis.localStorage, all = false } = {}) {
  if (all) {
    safeStorageRemove(storage, PWA_DRAFT_STORE_KEY);
    safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
    return;
  }
  const scope = getActiveDraftScope(scopeOverride);
  const prefix = buildDraftScopePrefix(scope);
  const store = readRawStore(storage, Date.now());
  for (const k of Object.keys(store)) {
    if (k.startsWith(prefix)) delete store[k];
  }
  writeRawStore(store, storage);
  clearKlvPendingTargetMirror(storage);
}

export function clearAllPwaDraftsOnLogout({ storage = globalThis.localStorage, session = globalThis.sessionStorage } = {}) {
  safeStorageRemove(storage, PWA_DRAFT_STORE_KEY);
  safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
  safeStorageRemove(session, 'tt-klv-pending-target');
  for (const p of providers.values()) {
    try { p.clear?.(); } catch {}
  }
}

export function saveKlvPendingTargetMirror(target, { uid = 'anon', storage = globalThis.localStorage, session = globalThis.sessionStorage, now = Date.now(), ttlMs = PWA_DRAFT_TTL_MS } = {}) {
  if (!target || typeof target !== 'object') return false;
  const clean = sanitizeDraftData(target).data;
  const serialized = JSON.stringify(clean);
  safeStorageSet(session, 'tt-klv-pending-target', serialized);
  const payload = {
    uid: String(uid || 'anon').trim() || 'anon',
    target: clean,
    savedAt: now,
    expiresAt: now + Math.max(60 * 1000, Number(ttlMs) || PWA_DRAFT_TTL_MS)
  };
  return safeStorageSet(storage, KLV_PENDING_MIRROR_KEY, JSON.stringify(payload));
}

export function mirrorKlvPendingTargetToLocal({ uid = 'anon', session = globalThis.sessionStorage, storage = globalThis.localStorage, now = Date.now(), ttlMs = PWA_DRAFT_TTL_MS } = {}) {
  const raw = safeStorageGet(session, 'tt-klv-pending-target');
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return saveKlvPendingTargetMirror(parsed, { uid, storage, session, now, ttlMs });
  } catch {
    return false;
  }
}

export function readKlvPendingTargetMirror({ uid = 'anon', storage = globalThis.localStorage, session = globalThis.sessionStorage, now = Date.now(), consume = false } = {}) {
  const rawSession = safeStorageGet(session, 'tt-klv-pending-target');
  if (rawSession) {
    try {
      const parsed = JSON.parse(rawSession);
      if (consume) {
        safeStorageRemove(session, 'tt-klv-pending-target');
        safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
      }
      return parsed;
    } catch {
      // fall through to localStorage mirror
    }
  }
  const rawLocal = safeStorageGet(storage, KLV_PENDING_MIRROR_KEY);
  if (!rawLocal) return null;
  try {
    const parsed = JSON.parse(rawLocal);
    const exp = Number(parsed?.expiresAt || 0);
    const expectedUid = String(uid || 'anon').trim() || 'anon';
    const storedUid = String(parsed?.uid || 'anon').trim() || 'anon';
    if (!Number.isFinite(exp) || exp <= now) {
      safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
      return null;
    }
    if (storedUid !== 'anon' && expectedUid !== 'anon' && storedUid !== expectedUid) {
      return null;
    }
    if (consume) safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
    return parsed.target || null;
  } catch {
    safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
    return null;
  }
}

export function clearKlvPendingTargetMirror(storage = globalThis.localStorage, session = globalThis.sessionStorage) {
  safeStorageRemove(storage, KLV_PENDING_MIRROR_KEY);
  safeStorageRemove(session, 'tt-klv-pending-target');
}

export async function verifyOnlineBeforeHardUpdate({
  versionUrl,
  fetcher = globalThis.fetch,
  navigatorObj = globalThis.navigator,
  timeoutMs = 4000
} = {}) {
  if (navigatorObj && navigatorObj.onLine === false) {
    return { ok: false, reason: 'OFFLINE', message: 'Thiết bị đang mất kết nối mạng. Hệ thống giữ nguyên màn hình và dữ liệu bạn đang nhập.' };
  }
  if (typeof fetcher !== 'function') {
    return { ok: true, reason: 'NO_FETCHER' };
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const url = versionUrl || 'version.json';
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetcher(`${url}${sep}_ping=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller ? controller.signal : undefined
    });
    if (!res || !res.ok) {
      return { ok: false, reason: 'HTTP_ERROR', status: res?.status || 0, message: 'Không thể kết nối máy chủ để tải phiên bản mới. Dữ liệu đang nhập vẫn được giữ nguyên.' };
    }
    return { ok: true, reason: 'ONLINE' };
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return {
      ok: false,
      reason: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isTimeout
        ? 'Kết nối mạng quá chậm (hết thời gian chờ 4 giây). Hệ thống giữ nguyên màn hình và dữ liệu đang nhập.'
        : 'Mất kết nối mạng trước khi tải lại. Hệ thống giữ nguyên màn hình và dữ liệu đang nhập.'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const bridgeApi = {
  PWA_DRAFT_STORE_KEY,
  PWA_DRAFT_TTL_MS,
  KLV_PENDING_MIRROR_KEY,
  isLocalStorageWritable,
  getOrCreateTabId,
  normalizeDraftScope,
  buildDraftSlotKey,
  sanitizeDraftData,
  setPwaDraftContextGetter,
  getActiveDraftScope,
  registerPwaDraftProvider,
  inspectUnsavedWorkBeforeUpdate,
  capturePwaUpdateSnapshot,
  peekRestorablePwaSnapshot,
  consumeRestorablePwaSnapshot,
  clearPwaDraftsForScope,
  clearAllPwaDraftsOnLogout,
  saveKlvPendingTargetMirror,
  mirrorKlvPendingTargetToLocal,
  readKlvPendingTargetMirror,
  clearKlvPendingTargetMirror,
  verifyOnlineBeforeHardUpdate
};

if (typeof globalThis !== 'undefined') {
  globalThis.__TT_PWA_DRAFT_BRIDGE__ = bridgeApi;
}

export default bridgeApi;
