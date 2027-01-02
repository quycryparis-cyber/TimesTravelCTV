/**
 * Times Travel CTV v6.8.1 — Thin Lazy-Only Client SDK & UI Contract for Khu lam viec (src/utils/OpsClient.js)
 * NEVER statically imported by CTV portal bundles (0 KB CTV isolation).
 */

export const OPS_UI_CONTRACT_VER = '1.2';
export const INLINE_ORDER_EDITOR_CONTRACT_VER = 't31.v1';

export const OPS_INLINE_EDITOR_CONTRACT = Object.freeze({
  version: INLINE_ORDER_EDITOR_CONTRACT_VER,
  modulePath: './OpsOrderDetailInlineEditor.js',
  exportName: 'mountOpsOrderDetailInlineEditor',
  modes: Object.freeze(['edit_existing', 'create_from_ctv_request']),
  disabledActionsBeforeSave: Object.freeze(['email_supplier', 'email_customer', 'qr', 'vat']),
  requiredProps: Object.freeze(['mode', 'order', 'actor', 'client', 'onSaved', 'onCancel']),
  optionalProps: Object.freeze(['ctvRequest', 'isMobile', 'onToast', 'onActionNavigate']),
  returnMethods: Object.freeze(['destroy', 'getDirtyState', 'setOrder']),
  conflictErrorCodes: Object.freeze(['ORDER_LOCKED', 'VAT_LOCKED_PROCESSING', 'VAT_STALE_VERSION'])
});

export const OPS_UI_EVENTS = Object.freeze({
  COMMENTS_UPDATED: 'tt-ops-comments-updated',
  NOTIFICATIONS_SYNC: 'tt-ops-notifications-sync',
  PILOT_PERSONA_CHANGED: 'tt-ops-pilot-persona-changed',
  NOTIF_STAMP_CHANGED: 'tt:notif-stamp-changed',
  PUSH_ARRIVED: 'tt:push-arrived',
  OPEN_CTV_REQUEST: 'tt:open-ctv-request'
});

const PILOT_PERSONA_STORAGE_KEY = 'tt_ops_pilot_persona';
const PILOT_TEST_MODE_STORAGE_KEY = 'tt_ops_pilot_test_mode';

export const PILOT_TEST_7_ROLES = Object.freeze([
  Object.freeze({ key: 'founder', label: 'Founder', staffId: 'NV001', role: 'founder' }),
  Object.freeze({ key: 'ceo', label: 'CEO', staffId: 'NV002', role: 'ceo' }),
  Object.freeze({ key: 'accountant_general', label: 'KT tổng hợp', staffId: 'NV005', role: 'accountant_general' }),
  Object.freeze({ key: 'accountant_payment', label: 'KT thanh toán', staffId: 'NV007', role: 'accountant_payment' }),
  Object.freeze({ key: 'accountant_tax', label: 'KT thuế', staffId: 'NV006', role: 'accountant_tax' }),
  Object.freeze({ key: 'sales', label: 'Sales', staffId: '', role: 'sales' }),
  Object.freeze({ key: 'ctv', label: 'CTV', staffId: '', role: 'ctv' })
]);

export function getPilotPersona() {
  try {
    return String(globalThis?.sessionStorage?.getItem(PILOT_PERSONA_STORAGE_KEY) || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

export function getPilotTestMode() {
  try {
    const raw = String(globalThis?.sessionStorage?.getItem(PILOT_TEST_MODE_STORAGE_KEY) || '').trim().toLowerCase();
    return raw === 'interactive' ? 'interactive' : '';
  } catch (_) {
    return '';
  }
}

export function setPilotTestMode(mode = '') {
  const clean = String(mode || '').trim().toLowerCase() === 'interactive' ? 'interactive' : '';
  try {
    if (globalThis?.sessionStorage) {
      if (clean) globalThis.sessionStorage.setItem(PILOT_TEST_MODE_STORAGE_KEY, clean);
      else globalThis.sessionStorage.removeItem(PILOT_TEST_MODE_STORAGE_KEY);
    }
  } catch (_) {}
  try {
    if (globalThis?.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
      globalThis.window.dispatchEvent(new globalThis.window.CustomEvent(OPS_UI_EVENTS.PILOT_PERSONA_CHANGED, {
        detail: { persona: getPilotPersona(), testMode: clean }
      }));
    }
  } catch (_) {}
  return clean;
}

export function setPilotPersona(persona = '', { testMode = undefined } = {}) {
  const clean = String(persona || '').trim().toLowerCase();
  try {
    if (globalThis?.sessionStorage) {
      if (clean) {
        globalThis.sessionStorage.setItem(PILOT_PERSONA_STORAGE_KEY, clean);
        if (testMode !== undefined) {
          const cleanMode = String(testMode || '').trim().toLowerCase() === 'interactive' ? 'interactive' : '';
          if (cleanMode) globalThis.sessionStorage.setItem(PILOT_TEST_MODE_STORAGE_KEY, cleanMode);
          else globalThis.sessionStorage.removeItem(PILOT_TEST_MODE_STORAGE_KEY);
        }
      } else {
        globalThis.sessionStorage.removeItem(PILOT_PERSONA_STORAGE_KEY);
        globalThis.sessionStorage.removeItem(PILOT_TEST_MODE_STORAGE_KEY);
      }
    }
  } catch (_) {}
  try {
    if (globalThis?.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
      globalThis.window.dispatchEvent(new globalThis.window.CustomEvent(OPS_UI_EVENTS.PILOT_PERSONA_CHANGED, {
        detail: { persona: clean, testMode: getPilotTestMode() }
      }));
    }
  } catch (_) {}
  return clean;
}

function attachPilotHeaders(headers = {}) {
  const activePersona = getPilotPersona();
  if (activePersona) {
    headers['X-TT-Pilot-Persona'] = activePersona;
    const testMode = getPilotTestMode();
    if (testMode === 'interactive') {
      headers['X-TT-Pilot-Test-Mode'] = 'interactive';
    }
  }
  return headers;
}

export const OPS_STYLESHEET_URLS = Object.freeze([
  './assets/ops-workspace.css',
  './assets/ops-list-suppliers.css',
  './assets/ops-finance.css',
  './assets/ops-suppliers-commit.css',
  './assets/ops-tax-vat.css',
  './assets/ops-attendance.css',
  './assets/ops-payroll.css'
]);

function normHotelMatchKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\b\d(?:[.,]\d)?\s*(?:\*|sao|star|stars)\b/gi, ' ')
    .replace(/\d\s*\*/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normRoomDedupKey(raw) {
  return String(raw || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export {
  parseChildAgesAndBirthdates,
  formatChildrenEmailLine,
  formatPublicChildAgesLabel,
  stripBirthdatePiiForPublic,
  CHILD_AGE_INPUT_PLACEHOLDER,
  CHILD_AGE_INPUT_HINT
} from './ChildAgeBirthdateParser.js';

export function normalizeChildAgesText(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  const out = [];
  for (const p of str.split(/[,;/\s]+/).map((x) => x.trim()).filter(Boolean)) {
    const clean = p.replace(/[^\d]/g, '');
    if (!clean) continue;
    const n = Number(clean);
    if (!Number.isFinite(n) || n < 0 || n > 17) continue;
    out.push(String(Math.floor(n)));
    if (out.length >= 12) break;
  }
  return out.join(',');
}

export function formatChildAgesForEmail(raw) {
  const norm = normalizeChildAgesText(raw);
  if (!norm) return '';
  return norm.split(',').map((t) => (Number(t) === 0 ? 'Dưới 1 tuổi' : `${Number(t)} tuổi`)).join(', ');
}

function boundedLevenshtein(a, b, maxDist = 2) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (!la) return lb;
  if (!lb) return la;
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

/**
 * Accent-insensitive, code-aware, typo-tolerant supplier search (e.g. "marriot" -> "Marriott").
 * NEVER auto-selects row 1 — returns ranked candidates for explicit user click/selection.
 */
export function searchSuppliersFuzzy(suppliers = [], query = '', { serviceType = '', limit = 25 } = {}) {
  const list = Array.isArray(suppliers) ? suppliers : [];
  const qNorm = normHotelMatchKey(query);
  const qTokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];
  const wantType = String(serviceType || '').trim().toLowerCase();

  const scored = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    if (wantType && wantType !== 'all' && String(s.serviceType || '').toLowerCase() !== wantType) continue;
    const codeNorm = normHotelMatchKey(s.supplierCode || s.code || '');
    const nameNorm = normHotelMatchKey(s.name || s.supplierName || '');
    const locNorm = normHotelMatchKey(s.region || s.location || s.province || s.area || '');
    const facNorm = normHotelMatchKey(s.facilityId || s.hotelId || '');
    const haystack = `${codeNorm} ${nameNorm} ${locNorm} ${facNorm}`.trim();

    if (!qNorm) {
      scored.push({ supplier: s, score: 10 });
      continue;
    }

    let score = 0;
    if (codeNorm && codeNorm === qNorm) score = 1000;
    else if (codeNorm && codeNorm.startsWith(qNorm)) score = 850;
    else if (nameNorm && nameNorm === qNorm) score = 820;
    else if (nameNorm && nameNorm.startsWith(qNorm)) score = 700;
    else if (haystack.includes(qNorm)) score = 550;
    else if (qTokens.length > 0) {
      const hayWords = haystack.split(' ').filter(Boolean);
      let matchedTokens = 0;
      let fuzzyBonus = 0;
      for (const qt of qTokens) {
        if (haystack.includes(qt)) {
          matchedTokens += 1;
          fuzzyBonus += 120;
          continue;
        }
        if (qt.length >= 4) {
          const maxD = qt.length >= 6 ? 2 : 1;
          let bestD = maxD + 1;
          for (const hw of hayWords) {
            if (hw.length < 3) continue;
            const d = boundedLevenshtein(qt, hw.slice(0, Math.min(hw.length, qt.length + maxD)), maxD);
            if (d < bestD) bestD = d;
            const dFull = boundedLevenshtein(qt, hw, maxD);
            if (dFull < bestD) bestD = dFull;
          }
          if (bestD <= maxD) {
            matchedTokens += 1;
            fuzzyBonus += (maxD - bestD + 1) * 45;
          }
        }
      }
      if (matchedTokens === qTokens.length) {
        score = 200 + fuzzyBonus;
      }
    }

    if (score > 0) {
      scored.push({ supplier: s, score });
    }
  }

  scored.sort((a, b) => (b.score - a.score) || String(a.supplier.name || '').localeCompare(String(b.supplier.name || ''), 'vi'));
  return scored.slice(0, limit).map((x) => x.supplier);
}

/**
 * Extract deduplicated room-type names from a hotel detail object (index summary OR /api/catalog-edge?type=hotel_full).
 * Merges identical room names (preserving distinct variants like Sea View vs Garden View), NEVER mixes program rates/conditions.
 */
export function extractRoomTypesFromHotelObject(hotelObj) {
  if (!hotelObj || typeof hotelObj !== 'object') return [];
  const seen = new Set();
  const options = [];
  const pushRoom = (name) => {
    const clean = String(name || '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2) return;
    if (/^(hạng phòng|loại phòng|room type|ghi chú|note|chính sách|phụ thu|tổng|stt|mô tả|mo ta|đêm noel|dem noel|năm mới|nam moi|gala|trẻ em|tre em|giường phụ|giuong phu|extra bed|bao gồm|bao gom|không bao gồm|khong bao gom|lưu ý|luu y|điều kiện|dieu kien|quy định|quy dinh)(\b|\s|\(|:|-|$)/i.test(clean)) return;
    const key = normRoomDedupKey(clean);
    if (seen.has(key)) return;
    seen.add(key);
    options.push(clean);
  };
  const pushFromArr = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const r of arr) {
      if (typeof r === 'string') pushRoom(r);
      else if (r && typeof r === 'object') {
        pushRoom(r.roomName || r.room || r.name || r.roomType || r.room_name || r.label || r.title || '');
      }
    }
  };
  pushFromArr(hotelObj.roomTypes);
  pushFromArr(hotelObj.rooms);
  pushFromArr(hotelObj.roomRates);
  if (Array.isArray(hotelObj.programs)) {
    for (const prog of hotelObj.programs) {
      pushFromArr(prog?.rooms);
      pushFromArr(prog?.roomRates);
      pushFromArr(prog?.roomTypes);
      if (Array.isArray(prog?.prices)) {
        for (const pr of prog.prices) {
          pushFromArr(pr?.rooms);
          pushFromArr(pr?.rows);
        }
      }
      if (Array.isArray(prog?.tables)) {
        for (const tb of prog.tables) {
          pushFromArr(tb?.rooms);
          pushFromArr(tb?.rows);
        }
      }
    }
  }
  if (Array.isArray(hotelObj.tables)) {
    for (const tb of hotelObj.tables) {
      pushFromArr(tb?.rooms);
      pushFromArr(tb?.rows);
    }
  }
  return options;
}

/**
 * Resolve room-type options for a hotel supplier from live CATALOG (index + cached hotel_full) first,
 * falling back to supplier.roomTypeNames.
 */
export function resolveHotelRoomTypeOptions(supplier = {}, catalogHotels = [], extraHotelDetail = null) {
  const sup = supplier && typeof supplier === 'object' ? supplier : {};
  const list = Array.isArray(catalogHotels) && catalogHotels.length
    ? catalogHotels
    : (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length
      ? globalThis.window.CATALOG.hotels
      : (Array.isArray(globalThis?.__ttPortalCatalogHotels) ? globalThis.__ttPortalCatalogHotels : []));
  const supCatalogId = String(sup.catalogHotelId || '').trim().toLowerCase();
  const supFacId = String(sup.facilityId || sup.hotelId || '').trim().toLowerCase();
  const supNameKey = normHotelMatchKey(sup.supplierName || sup.name || '');

  const seen = new Set();
  const options = [];
  const pushRoom = (name) => {
    const clean = String(name || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = normRoomDedupKey(clean);
    if (seen.has(key)) return;
    seen.add(key);
    options.push(clean);
  };

  let matchedCatalog = null;
  // Priority 1: strict 1-1 catalogHotelId match (#12)
  if (supCatalogId) {
    for (const h of list) {
      if (!h || typeof h !== 'object') continue;
      const hid = String(h.id || h.hotelId || h.facilityId || '').trim().toLowerCase();
      if (hid && hid === supCatalogId) {
        matchedCatalog = h;
        break;
      }
    }
  }
  if (!matchedCatalog) {
    for (const h of list) {
      if (!h || typeof h !== 'object') continue;
      const hid = String(h.id || h.hotelId || h.facilityId || '').trim().toLowerCase();
      const hNameKey = normHotelMatchKey(h.hotelName || h.name || h.title || '');
      if ((supFacId && hid && hid === supFacId) || (supNameKey && hNameKey && hNameKey === supNameKey)) {
        matchedCatalog = h;
        break;
      }
    }
  }
  if (!matchedCatalog && supNameKey && supNameKey.length >= 6) {
    for (const h of list) {
      if (!h || typeof h !== 'object') continue;
      const hNameKey = normHotelMatchKey(h.hotelName || h.name || h.title || '');
      if (hNameKey && (hNameKey.includes(supNameKey) || supNameKey.includes(hNameKey))) {
        matchedCatalog = h;
        break;
      }
    }
  }

  if (extraHotelDetail && typeof extraHotelDetail === 'object') {
    for (const rn of extractRoomTypesFromHotelObject(extraHotelDetail)) pushRoom(rn);
  }
  if (matchedCatalog) {
    for (const rn of extractRoomTypesFromHotelObject(matchedCatalog)) pushRoom(rn);
  }
  if (Array.isArray(sup.roomTypeNames)) {
    for (const rn of sup.roomTypeNames) pushRoom(rn);
  }

  const matchedHotelId = String(
    extraHotelDetail?.id || extraHotelDetail?.hotelId
    || matchedCatalog?.id || matchedCatalog?.hotelId || matchedCatalog?.facilityId
    || sup.facilityId || sup.hotelId || ''
  ).trim();

  return {
    options,
    hasCatalogRooms: options.length > 0,
    matchedHotelId,
    needsFullDetailFetch: Boolean(matchedHotelId && options.length === 0)
  };
}

export class OpsClient {
  constructor({ getToken, transport = (...args) => globalThis.fetch(...args), baseUrl = '' } = {}) {
    this.getToken = typeof getToken === 'function' ? getToken : async () => null;
    this.transport = transport;
    this.baseUrl = String(baseUrl || '').replace(/\/$/, '');
  }

  async _request(path, { method = 'POST', body = null, query = null } = {}) {
    const token = await this.getToken();
    if (!token) {
      throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401 });
    }
    let url = `${this.baseUrl}${path}`;
    if (query && typeof query === 'object') {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      }
      const qStr = qs.toString();
      if (qStr) url += `?${qStr}`;
    }
    const headers = attachPilotHeaders({ Authorization: `Bearer ${token}` });
    const init = { method, headers, credentials: 'omit', cache: 'no-store' };
    if (body !== null && method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await this.transport(url, init);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const errCode = data?.error || data?.code || `HTTP_${res.status}`;
      if (res.status === 403 && errCode === 'ACCOUNT_LOGIN_LOCKED') {
        try {
          if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
            globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-account-locked', {
              detail: { error: 'ACCOUNT_LOGIN_LOCKED', message: data?.message || 'Tài khoản đã bị khóa đăng nhập.' }
            }));
          }
        } catch (_) {}
      }
      throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
        status: res.status,
        code: errCode,
        payload: data
      });
    }
    return data;
  }

  // Config & Index + Go-Live 7 Gates (v6.8.2 / v6.8.29 notificationThresholds / v6.11.10 companyBrandLogo)
  async getBootstrap() {
    try {
      return await this._request('/api/ops-config', { method: 'POST', body: { action: 'bootstrap' } });
    } catch (err) {
      const errCode = String(err?.code || err?.payload?.error || err?.payload?.code || '').trim();
      if (err?.status === 403 && errCode === 'PILOT_PERSONA_DISABLED_ON_LIVE' && (getPilotPersona() || getPilotTestMode())) {
        setPilotPersona('');
        return await this._request('/api/ops-config', { method: 'POST', body: { action: 'bootstrap' } });
      }
      throw err;
    }
  }
  getSystemConfig() { return this._request('/api/ops-config', { method: 'POST', body: { action: 'get_config' } }); }
  saveCompanyBrandLogo(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-config', {
      method: 'POST',
      body: { action: 'save_company_brand_logo', ...p }
    });
  }
  async getPublicBrandLogo() {
    const url = `${this.baseUrl}/api/ops-config?action=get_public_brand_logo`;
    const res = await this.transport(url, { method: 'GET', credentials: 'omit', cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
        status: res.status,
        code: data?.error || `HTTP_${res.status}`,
        payload: data
      });
    }
    return data;
  }
  saveSystemConfig(configPatch = {}) {
    const payload = configPatch && typeof configPatch === 'object' ? { ...configPatch } : {};
    return this._request('/api/ops-config', {
      method: 'POST',
      body: {
        action: 'save_system_config',
        ...payload,
        ...(payload.notificationThresholds ? { notificationThresholds: payload.notificationThresholds } : {})
      }
    });
  }
  rebuildOrderIndex(opts = {}) { return this._request('/api/ops-config', { method: 'POST', body: { action: 'rebuild_order_index', ...opts } }); }
  saveFinanceLiveConfig(financeLiveConfig, extra = {}) {
    const thresholds = extra?.notificationThresholds || financeLiveConfig?.notificationThresholds;
    return this._request('/api/ops-config', {
      method: 'POST',
      body: {
        action: 'save_finance_live_config',
        financeLiveConfig,
        ...(thresholds ? { notificationThresholds: thresholds } : {})
      }
    });
  }
  updateCounterSeed({ prefix, startNumber, lockByAccountant = false }) {
    return this._request('/api/ops-config', { method: 'POST', body: { action: 'update_counter_seed', prefix, startNumber, lockByAccountant } });
  }
  getGoLiveStatus(opts = {}) {
    return this._request('/api/ops-config', { method: 'POST', body: { action: 'golive_status', ...opts } });
  }
  promotePilotToLive(opts = {}) {
    return this._request('/api/ops-config', { method: 'POST', body: { action: 'promote_pilot_to_live', ...opts } });
  }

  // Suppliers & Facilities (328 NCC)
  listSuppliers(filter = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list', ...filter } }); }
  seedHotelSuppliers(facilities = []) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'seed_facilities', facilities } }); }
  updateSupplier(supplierCode, patch) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'update', supplierCode, patch } }); }
  resolveAmbiguousSync(entryId, supplierCode) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'resolve_ambiguous', entryId, supplierCode } }); }

  // Customers (no auto-merge by duplicate name)
  searchCustomers(q = '', opts = {}) { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'search', q, ...opts } }); }
  createCustomer(customer) { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'create', customer } }); }
  updateCustomer(customerId, patch) { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'update', customerId, patch } }); }
  lookupQuoteByCode(quoteCode) { return this._request('/api/quote-share', { method: 'POST', body: { action: 'lookup_by_code', quoteCode } }); }

  // Orders & Items
  listOrders(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: {
        action: 'list',
        ...f,
        ...(f.todoFilter ? { todoFilter: String(f.todoFilter).trim() } : {}),
        ...(f.category ? { category: String(f.category).trim() } : {})
      }
    });
  }
  getOrderDetail(orderCode) { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'detail', orderCode } }); }
  createQuickOrder(payload) {
    const idempotencyKey = (payload && payload.idempotencyKey)
      ? String(payload.idempotencyKey)
      : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'create_quick', ...payload, idempotencyKey } });
  }
  createDetailedOrder(payload) {
    const idempotencyKey = (payload && payload.idempotencyKey)
      ? String(payload.idempotencyKey)
      : `ordd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'create_detailed', ...payload, idempotencyKey } });
  }
  async fetchCatalogIndex() {
    const token = await this.getToken();
    if (!token) return [];
    const url = `${this.baseUrl}/api/catalog-edge?type=index`;
    const headers = attachPilotHeaders({ Authorization: `Bearer ${token}` });
    const res = await this.transport(url, {
      method: 'GET',
      headers,
      credentials: 'omit',
      cache: 'default'
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const hotels = Array.isArray(data?.hotels)
      ? data.hotels
      : (Array.isArray(data?.data?.hotels) ? data.data.hotels : (Array.isArray(data?.items) ? data.items : []));
    return hotels;
  }
  async fetchHotelCatalogFull(hotelId) {
    const cleanId = String(hotelId || '').trim();
    if (!cleanId) return null;
    const token = await this.getToken();
    if (!token) return null;
    const url = `${this.baseUrl}/api/catalog-edge?type=hotel_full&id=${encodeURIComponent(cleanId)}`;
    const headers = attachPilotHeaders({ Authorization: `Bearer ${token}` });
    const res = await this.transport(url, {
      method: 'GET',
      headers,
      credentials: 'omit',
      cache: 'default'
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.product || data?.hotel || data?.data?.product || data?.data?.hotel || data?.data || data || null;
  }
  autoLinkCatalogHotels(opts = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'auto_link_catalog_hotels', ...opts } }); }
  mapCommit2027Product(payload = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'map_commit_2027_product', ...payload } }); }
  updateOrderHeader(orderCode, patch) { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'update_header', orderCode, patch } }); }
  upsertOrderItem(orderCode, item) { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'upsert_item', orderCode, item } }); }
  setItemSupplierCode(orderCode, itemId, supplierCodeRef, opts = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'set_supplier_code', orderCode, itemId, supplierCodeRef, ...opts } });
  }
  requestCancelItem(orderCode, itemId, reason) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'request_cancel', orderCode, itemId, reason } });
  }
  confirmCancelItem(orderCode, itemId, payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'confirm_cancel', orderCode, itemId, ...payload } });
  }
  convertCtvRequest(requestId, payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'convert_ctv_request', requestId, ...payload } });
  }
  claimCtvRequest(requestIdOrPayload = {}, payload = {}) {
    if (requestIdOrPayload && typeof requestIdOrPayload === 'object') {
      return this._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'claim_ctv_request', ...requestIdOrPayload }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'claim_ctv_request', requestId: requestIdOrPayload, ...p }
    });
  }
  listCtvRequests(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: {
        action: 'list_ctv_requests',
        ...f,
        ...(f.category ? { category: String(f.category).trim() } : {}),
        ...(f.todoFilter ? { todoFilter: String(f.todoFilter).trim() } : {})
      }
    });
  }
  respondCtvInquiry(requestId, payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'respond_ctv_inquiry', requestId, ...payload } });
  }
  markItemCodeReturned(orderCode, itemId, payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'mark_code_returned', orderCode, itemId, ...payload } });
  }
  markCodeReturned(orderCodeOrPayload, itemId = '', payload = {}) {
    if (orderCodeOrPayload && typeof orderCodeOrPayload === 'object') {
      const { orderCode, itemId: idFromObj, ...rest } = orderCodeOrPayload;
      return this.markItemCodeReturned(orderCode, idFromObj, rest);
    }
    return this.markItemCodeReturned(orderCodeOrPayload, itemId, payload);
  }
  // v6.8.33 (Thẻ 20 Batch 1): Pilot CTV Sample Requests & Support Intake / Ticket Workflows
  createPilotSampleRequest(payload = {}) {
    const body = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/submit-ticket', {
      method: 'POST',
      body: {
        ...body,
        isPilotTest: true
      }
    });
  }
  listMyPilotRequests(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/submit-ticket', {
      method: 'POST',
      body: { action: 'list_my_pilot_requests', ...f }
    });
  }
  submitSupportIntake(payload = {}) {
    const body = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/submit-ticket', {
      method: 'POST',
      body: { action: 'submit_support_intake', ...body }
    });
  }
  respondSupportTicket(requestIdOrPayload, payload = {}) {
    if (requestIdOrPayload && typeof requestIdOrPayload === 'object') {
      const { requestId, action, ...rest } = requestIdOrPayload;
      return this._request('/api/ops-orders', {
        method: 'POST',
        body: { action: action || 'reply_support_ticket', requestId, ...rest }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: p.action || 'reply_support_ticket', requestId: requestIdOrPayload, ...p }
    });
  }
  claimSupportTicket(requestId, payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'claim_support_ticket', requestId, ...payload } });
  }
  resolveSupportTicket(requestId, payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'resolve_support_ticket', requestId, ...payload } });
  }
  getUncAlerts() { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'unc_alerts' } }); }

  // 2-Way Email Bridge (@timestravel.vn)
  previewBookingEmail({ orderCode, itemId, urgent = false, customNote = '', ...rest } = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'preview_booking_email', orderCode, itemId, urgent, customNote, ...rest } });
  }
  sendItemEmail({ orderCode, itemId, to, cc, subject, bodyText, senderCompanyEmail, ...rest } = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_item_email', orderCode, itemId, to, cc, subject, bodyText, senderCompanyEmail, ...rest } });
  }
  sendCancelReplyAll({ orderCode, itemId, reason, senderCompanyEmail }) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_cancel_reply_all', orderCode, itemId, reason, senderCompanyEmail } });
  }
  syncSupplierReplies(opts = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'sync_supplier_replies', ...opts } });
  }
  checkSupplierReplies(opts = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'sync_supplier_replies', ...opts } });
  }
  sendPendingAttachQuickEmail(payload = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_pending_attach_email', ...payload } });
  }
  listPendingAttachThreads(filter = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'list_pending_attach_threads', ...filter } });
  }
  attachPendingThreadToOrder(payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'attach_pending_thread', ...payload } });
  }
  deductSupplierCommit(payload = {}) {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'deduct_supplier_commit', ...payload } });
  }
  getEmailThread(orderCode, itemId) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'get_thread', orderCode, itemId } });
  }

  // Private UNC Media Proxy
  async uploadUncFile({ orderCode, itemId, fileName, mimeType, dataBase64, fileBlob }) {
    if (fileBlob && typeof FormData === 'function') {
      const token = await this.getToken();
      if (!token) {
        throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401 });
      }
      const fd = new FormData();
      fd.append('action', 'upload_unc');
      fd.append('orderCode', String(orderCode || ''));
      fd.append('itemId', String(itemId || ''));
      fd.append('fileName', String(fileName || 'unc'));
      if (mimeType) fd.append('mimeType', String(mimeType));
      fd.append('file', fileBlob, String(fileName || 'unc'));
      const headers = attachPilotHeaders({ Authorization: `Bearer ${token}` });
      const res = await this.transport(`${this.baseUrl}/api/ops-media`, {
        method: 'POST',
        headers,
        body: fd,
        credentials: 'omit',
        cache: 'no-store'
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const errCode = data?.error || data?.code || `HTTP_${res.status}`;
        if (res.status === 403 && errCode === 'ACCOUNT_LOGIN_LOCKED') {
          try {
            if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
              globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-account-locked', {
                detail: { error: 'ACCOUNT_LOGIN_LOCKED', message: data?.message || 'Tài khoản đã bị khóa đăng nhập.' }
              }));
            }
          } catch (_) {}
        }
        throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
          status: res.status,
          code: errCode,
          payload: data
        });
      }
      return data;
    }
    return this._request('/api/ops-media', { method: 'POST', body: { action: 'upload_unc', orderCode, itemId, fileName, mimeType, dataBase64 } });
  }
  async fetchUncBlobUrl({ orderCode, fileId }) {
    const token = await this.getToken();
    if (!token) throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401 });
    const url = `${this.baseUrl}/api/ops-media?orderCode=${encodeURIComponent(orderCode)}&fileId=${encodeURIComponent(fileId)}`;
    const headers = attachPilotHeaders({ Authorization: `Bearer ${token}` });
    const res = await this.transport(url, { method: 'GET', headers, credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw Object.assign(new Error(`UNC_FETCH_${res.status}`), { status: res.status });
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }

  // Phase 2 (v6.8.2 / v6.8.6): Cash Vouchers (PT / PC / ADJ — PDF is 100% read-only; auto clientRequestId idempotency)
  listVouchers(filter = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'list', ...filter } }); }
  createVoucher(voucher) {
    const v = voucher && typeof voucher === 'object' ? { ...voucher } : {};
    const clientRequestId = v.clientRequestId || `vreq_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    v.clientRequestId = clientRequestId;
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create', voucher: v, clientRequestId } });
  }
  createAdjustmentVoucher(adjustment) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create_adjustment', adjustment } }); }
  getVoucherPdfData(voucherNo) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'get_pdf_data', voucherNo } }); }
  convertPendingReceiptToOrder({ ptcVoucherNo, allocations = [], note = '', confirmOverpayment = false, clientRequestId = '', dataEnv = '' } = {}) {
    const reqId = clientRequestId || `ptccnv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: {
        action: 'convert_pending_to_order',
        ptcVoucherNo,
        allocations,
        note,
        confirmOverpayment: Boolean(confirmOverpayment),
        clientRequestId: reqId,
        ...(dataEnv ? { dataEnv } : {})
      }
    });
  }

  // Phase 2 (v6.8.2): Bank Statement Reconciliation & N-N Allocation + Loyalty Auto-Drain
  listBankTransactions(filter = {}) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'list_transactions', ...filter } }); }
  importBankTransactions(transactions = []) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'import_transactions', transactions } }); }
  allocatePayments({ txId, allocations = [] }) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'allocate', txId, allocations } }); }
  drainPendingLoyalty(opts = {}) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'drain_pending_loyalty', ...opts } }); }
  reverseAllocation({ allocationId, reversalMode = 'KEEP_GRACE_24H', reason = '' }) {
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'reverse_allocation', allocationId, reversalMode, reason } });
  }
  resolveGraceOrder({ orderCode, decision = 'REVERSE_NOW', reason = '' }) {
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'resolve_grace_order', orderCode, decision, reason } });
  }

  // Phase 2 (v6.8.2): Invoice Requests & MST Lookup
  listInvoiceRequests(filter = {}) { return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'list', ...filter } }); }
  requestInvoice(payload) { return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'request', ...payload } }); }
  lookupTaxCode(taxCode) { return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'lookup_mst', taxCode } }); }
  verifyOrIssueInvoice(reqId, patch) { return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'verify_or_issue', reqId, ...patch } }); }

  // Phase 2 (v6.8.2): Commissions & 1-Click Lock / Audited Unlock
  getCommissionBoard(filter = {}) { return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'board', ...filter } }); }
  lockCommissionAndOrder(orderCode, opts = {}) { return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'lock_commission_and_order', orderCode, ...opts } }); }
  unlockOrder(orderCode, reason) { return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'unlock_order', orderCode, reason } }); }

  // Phase 2 (v6.8.2): Finance BI Dashboard, Hotel Room-Night Monthly Split & RBAC Excel Data
  getFinanceDashboard(filter = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'finance_dashboard', ...filter } }); }
  getHotelRoomNightsReport(filter = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'hotel_room_nights', ...filter } }); }
  getExcelExportData(filter = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'excel_export_data', ...filter } }); }

  // v6.8.4 (Thẻ 13 Pilot): Suppliers C-scheme, Commit/LOCK, Commission 1-click, Soft-Delete, Dashboard 4-mockup, KPI/OpEx, Display Codes & Staff Lock
  migrateSupplierCodes(opts = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'migrate_codes_v684', ...opts } }); }
  importPilotSupplierEmails(rows = [], opts = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'import_pilot_emails', rows, ...opts } }); }
  getSupplierCommitBoard(supplierCode, filter = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'get_commit_board', supplierCode, ...filter } }); }
  upsertSupplierCommit(supplierCode, contract) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'upsert_commit', supplierCode, contract } }); }
  approveSupplierCommit(supplierCode, opts = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'approve_commit', supplierCode, ...opts } }); }

  setCommissionDecision(orderCode, decision, opts = {}) {
    return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'set_commission_decision', orderCode, decision, ...opts } });
  }
  requestDeleteOrder(orderCode, reason = '') {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'request_delete_order', orderCode, reason } });
  }
  confirmDeleteOrder(orderCode, reason = '') {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'confirm_delete_order', orderCode, reason } });
  }
  rejectDeleteOrder(orderCode, reason = '') {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'reject_delete_order', orderCode, reason } });
  }
  upsertVatRequest(payload) {
    return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'request', ...payload } });
  }

  getWorkspaceDashboard(filter = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'workspace_dashboard', ...filter } }); }
  listKpiTargets(filter = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'list_kpi_targets', ...filter } }); }
  saveKpiTargets(payload = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'save_kpi_targets', ...payload } }); }
  closeOperatingPeriod(payload = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'close_operating_period', ...payload } }); }
  backfillDisplayCodes(opts = {}) { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'backfill_display_codes', ...opts } }); }

  listStaffProfiles(filter = {}) { return this._request('/api/ops-staff', { method: 'POST', body: { action: 'list', ...filter } }); }
  getStaffProfile(staffId) { return this._request('/api/ops-staff', { method: 'POST', body: { action: 'detail', staffId } }); }
  upsertStaffProfile(profile) { return this._request('/api/ops-staff', { method: 'POST', body: { action: 'upsert', profile } }); }
  previewStaffImport(rows = []) { return this._request('/api/ops-staff', { method: 'POST', body: { action: 'preview_import', rows } }); }
  commitStaffImport(payload = {}) { return this._request('/api/ops-staff', { method: 'POST', body: { action: 'commit_import', ...payload } }); }
  toggleStaffLoginLock(staffId, locked, opts = {}) {
    return this._request('/api/ops-staff', { method: 'POST', body: { action: locked ? 'lock_login' : 'unlock_login', staffId, ...opts } });
  }
  seedPilotV684Demo(opts = {}) { return this._request('/api/ops-config', { method: 'POST', body: { action: 'seed_pilot_v684_demo', ...opts } }); }

  // v6.8.5 (Thẻ 14 Pilot & Zero-Trust Sheet Bridge)
  seedPilotThe14(opts = {}) { return this._request('/api/ops-config', { method: 'POST', body: { action: 'seed_pilot_the14', ...opts } }); }
  exportFacilityMapping(opts = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'export_facility_mapping', ...opts } }); }
  importIntegratedSupplierEmails(rows = [], opts = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'import_integrated_emails', rows, ...opts } }); }
  getLastSenderRecipient(supplierCode) { return this._request('/api/ops-email', { method: 'POST', body: { action: 'get_last_sender_recipient', supplierCode } }); }
  simulatePilotEmailSend(payload = {}) { return this._request('/api/ops-email', { method: 'POST', body: { action: 'simulate_pilot_send', ...payload } }); }

  listOrderComments(orderCode) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'list', orderCode } }); }
  addOrderComment(payload = {}) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'add', ...payload } }); }
  updateEditRequestState(payload = {}) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'update_edit_request', ...payload } }); }
  listOpsNotifications(opts = {}) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'list_notifications', ...opts } }); }
  listCtvNotifications(opts = {}) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'list_ctv_notifications', ...opts } }); }
  markOpsNotificationsRead(idsOrOpts = []) {
    if (idsOrOpts === 'all') {
      return this._request('/api/ops-comments', { method: 'POST', body: { action: 'mark_notifications_read', all: true } });
    }
    if (idsOrOpts && typeof idsOrOpts === 'object' && !Array.isArray(idsOrOpts)) {
      return this._request('/api/ops-comments', { method: 'POST', body: { action: 'mark_notifications_read', ...idsOrOpts } });
    }
    return this._request('/api/ops-comments', { method: 'POST', body: { action: 'mark_notifications_read', ids: Array.isArray(idsOrOpts) ? idsOrOpts : [] } });
  }
  runNotificationThresholdSweep(opts = {}) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'run_threshold_sweep', ...opts } }); }

  getFinanceHubSummary(filter = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'finance_hub_summary', ...filter } }); }
  getQrStaffPointsSummary(filter = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'qr_staff_points_summary', ...filter } }); }
  approvePendingReceipt(voucherNo, payload = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'approve_pending_receipt', voucherNo, ...payload } }); }
  createFundTransfer(payload = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create_fund_transfer', ...payload } }); }
  importReconcileSheetRows(payload = {}) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'import_reconcile_sheet', ...payload } }); }
  listFundLedgers(filter = {}) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'list_fund_ledgers', ...filter } }); }
  listReconcileReviewQueue(filter = {}) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'list_review_queue', ...filter } }); }
  resolveReconcileReviewItem(payload = {}) { return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'resolve_review_item', ...payload } }); }
  simulatePilotBankMovement({ scenario = 'full_payment', orderCodes = [], customRows = [], clientRequestId = '' } = {}) {
    const reqId = clientRequestId || `psim_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'simulate_pilot_bank_movement', scenario, orderCodes, customRows, clientRequestId: reqId }
    });
  }
  getCommissionPolicies(filter = {}) { return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'list_policies', ...filter } }); }
  saveCommissionPolicy(policy = {}) { return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'save_policy', policy } }); }
  exportMyOrdersMonthly(payload = {}) { return this._request('/api/ops-reports', { method: 'POST', body: { action: 'export_my_orders_monthly', ...payload } }); }

  // v6.8.13 (Thẻ 16 BATCH3 — #5 & #9 Điểm & Hạng CTV RBAC 3 tầng + Lazy/GAS Mature)
  getOpsLoyaltyBoard(filter = {}) {
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'ops_loyalty_board', ...filter } });
  }
  proposeLoyaltyAdjustment(payload = {}) {
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'propose_loyalty_adjustment', ...payload } });
  }
  approveLoyaltyAdjustment(payload = {}) {
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'approve_loyalty_adjustment', ...payload } });
  }
  reassignOrderCtvId(payload = {}) {
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'reassign_order_ctv_id', ...payload } });
  }
  saveOpsLoyaltyConfig(payload = {}) {
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'save_loyalty_config', ...payload } });
  }
  drainMaturedLoyalty(payload = {}) {
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'drain_matured_loyalty', ...payload } });
  }

  // v6.8.36 (Thẻ 20 Batch 2 — Reconcile 2027 Core #1, #19, #21, #22, #23)
  listReconcileTransactionsPaginated(filter = {}) {
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'list_transactions_paginated', ...filter } });
  }
  previewMultiCodeAllocation(payload = {}) {
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'preview_multi_code_allocation', ...payload } });
  }
  syncReconcile2027SheetRow(payload = {}) {
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'sync_reconcile_2027_sheet_row', ...payload } });
  }
  listBooking2026(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'list_booking_2026', ...f } });
  }
  classifyBooking2026(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'classify_booking_2026', ...p } });
  }
  createPeriodAdjustment(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `padj_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create_period_adjustment', ...p, clientRequestId } });
  }
  approvePeriodAdjustment(payload = {}) {
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'approve_period_adjustment', ...payload } });
  }
  listDirectorDebt(filter = {}) {
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'list_director_debt', ...filter } });
  }
  recordDirectorDebtMovement(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `ddbt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'record_director_debt_movement', ...p, clientRequestId } });
  }
  setDirectorOpeningBalance(payload = {}) {
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'set_director_opening_balance', ...payload } });
  }
  manageDirectorParty(payload = {}) {
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'manage_director_party', ...payload } });
  }
  listReserveFunds(filter = {}) {
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'list_reserve_funds', ...filter } });
  }
  saveReserveFundBudget(payload = {}) {
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'save_reserve_fund_budget', ...payload } });
  }
  splitReserveFundTx(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `rfsp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'split_reserve_fund_tx', ...p, clientRequestId } });
  }
  getReport2027SevenGroups(filter = {}) {
    return this._request('/api/ops-reports', { method: 'POST', body: { action: 'report_2027_seven_groups', ...filter } });
  }

  // v6.8.37 (Thẻ 20 Batch 3 — #3 Supplier 4-Tab Sync & #9 3-Tab CTV & Orders)
  exportSupplierPrefixAudit(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'export_prefix_audit', ...f } });
  }
  previewSupplier4TabSync(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'preview_4tab_sheet_sync', ...p } });
  }
  syncSupplier4TabToSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'sync_4tab_sheet', ...p } });
  }
  refreshSupplierPriceAudit(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'refresh_supplier_price_audit', ...p } });
  }
  previewSupplier11BlocksSync(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'preview_11blocks_sheet_sync', ...p } });
  }
  exportSupplierDirectoryFull(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'export_full_directory_t30', ...f } });
  }
  listUnifiedCtvRequests(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'list_ctv_requests', unified: true, ...f } });
  }
  respondCtvRequest(payloadOrRequestId = {}, payload = {}) {
    if (payloadOrRequestId && typeof payloadOrRequestId === 'object') {
      return this._request('/api/ops-orders', { method: 'POST', body: { action: 'respond_ctv_request', ...payloadOrRequestId } });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'respond_ctv_request', requestId: payloadOrRequestId, ...p } });
  }
  updateCtvRequestMeta(payloadOrRequestId = {}, payload = {}) {
    if (payloadOrRequestId && typeof payloadOrRequestId === 'object') {
      return this._request('/api/ops-orders', { method: 'POST', body: { action: 'update_ctv_request_meta', ...payloadOrRequestId } });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'update_ctv_request_meta', requestId: payloadOrRequestId, ...p } });
  }
  convertCtvRequestToBooking(payloadOrRequestId = {}, payload = {}) {
    if (payloadOrRequestId && typeof payloadOrRequestId === 'object') {
      return this._request('/api/ops-orders', { method: 'POST', body: { action: 'convert_ctv_request', ...payloadOrRequestId } });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'convert_ctv_request', requestId: payloadOrRequestId, ...p } });
  }
  checkOverdueCtvRequests30m(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'check_overdue_ctv_requests_30m', ...p } });
  }

  // v6.8.38 (Thẻ 20 Batch 4 — #2 Supplier Fund & Voucher Warehouse, #5 Smart Dashboard 3-Role, #20 Shared Commit Pool)
  listSupplierFunds(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list_supplier_funds', ...p } });
  }
  topupSupplierFund(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'topup_supplier_fund', ...p } });
  }
  allocateSupplierFund(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'allocate_supplier_fund', ...p } });
  }
  verifySupplierFundBank(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'verify_supplier_fund_bank', ...p } });
  }
  listSupplierVouchers(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list_supplier_vouchers', ...p } });
  }
  importSupplierVouchers(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'import_supplier_vouchers', ...p } });
  }
  holdSupplierVoucher(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'hold_supplier_voucher', ...p } });
  }
  extendSupplierVoucherHold(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'extend_supplier_voucher_hold', ...p } });
  }
  releaseSupplierVoucherHold(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'release_supplier_voucher_hold', ...p } });
  }
  issueSupplierVoucher(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'issue_supplier_voucher', ...p } });
  }
  reviewCancelledSupplierVoucher(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'review_cancelled_supplier_voucher', ...p } });
  }
  listSupplierProducts(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list_supplier_products', ...p } });
  }
  upsertSupplierProduct(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'upsert_supplier_product', ...p } });
  }
  deleteSupplierProduct(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'delete_supplier_product', ...p } });
  }
  listCommitPoolContracts(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list_commit_pool_contracts', ...p } });
  }
  saveCommitPoolContract(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'save_commit_pool_contract', ...p } });
  }
  recordCommitPoolContribution(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'record_commit_pool_contribution', ...p } });
  }
  previewSupplierFundSheetSync(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'preview_supplier_fund_sheet_sync', ...p } });
  }
  getSmartDashboard(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-reports', { method: 'POST', body: { action: 'smart_dashboard', ...p } });
  }
  tagCommitPoolBankTx(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'tag_commit_pool_bank_tx', ...p } });
  }

  // v6.8.39 (Tingee Dynamic VietQR + Pay by Bank + Webhook Integration)
  getTingeeConfigStatus(opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/tingee-payment', { method: 'POST', body: { action: 'config_status', ...p } });
  }
  createTingeeDynamicQr(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/tingee-payment', { method: 'POST', body: { action: 'create_dynamic_qr', ...p } });
  }
  getTingeeQrStatus(paymentIntentId, opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/tingee-payment', { method: 'POST', body: { action: 'get_qr_status', paymentIntentId, ...p } });
  }
  cancelTingeeQr(paymentIntentId, opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/tingee-payment', { method: 'POST', body: { action: 'cancel_qr', paymentIntentId, ...p } });
  }
  listOrderTingeeQrs(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/tingee-payment', { method: 'POST', body: { action: 'list_order_qr_intents', ...f } });
  }
  syncTingeePagingTransactions(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/tingee-payment', { method: 'POST', body: { action: 'sync_paging_transactions', ...p } });
  }

  // v6.8.41 (Đợt 1 — Quick Order v9 Lookup, Customer Email Tab + CID QR & Staff Email Signature)
  lookupOrderOrQuote(params = {}) {
    const p = typeof params === 'string'
      ? { code: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'lookup_order_or_quote', ...p } });
  }
  previewCustomerEmail(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'preview_customer_email', ...p } });
  }
  sendCustomerEmail(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_customer_email', ...p } });
  }
  getEmailSignature(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'get_email_signature', ...p } });
  }
  saveEmailSignature(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'save_email_signature', ...p } });
  }
  uploadSignatureImage(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'upload_signature_image', ...p } });
  }
  sendTestSignatureEmail(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_test_signature_email', ...p } });
  }
  enableSoftLaunchLive(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-config', { method: 'POST', body: { action: 'enable_soft_launch_live', ...p } });
  }
  resetPre2027TestData(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-config', { method: 'POST', body: { action: 'reset_pre_2027_test_data', ...p } });
  }

  // v6.8.42 (Đợt 2/4 — Quick CODE M10, Withdraw Cancel M11, Clear Bell M16G, Gmail Connect Guide & Email NCC Sync M18B)
  quickSaveSupplierCode(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'quick_save_supplier_code', ...p } });
  }
  withdrawCancelRequest(orderCode, reason = '') {
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'withdraw_cancel', orderCode, reason } });
  }
  clearAllOpsNotifications(opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/ops-comments', { method: 'POST', body: { action: 'clear_all_notifications', ...p } });
  }
  getMailConnectionStatus(opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'get_mail_connection_status', ...p } });
  }
  startGmailOAuth(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'oauth_start', ...p } });
  }
  setPreferredMailbox(companyEmail) {
    return this._request('/api/ops-email', {
      method: 'POST',
      body: { action: 'set_preferred_mailbox', companyEmail: String(companyEmail || '').trim().toLowerCase() }
    });
  }
  syncSupplierEmailsFromSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'sync_supplier_emails_from_sheet', ...p } });
  }

  // v6.8.43 (Đợt 3/4 — 3-Role Accounting, VAT M01, Payment/COD/Advance M03, Supplier Credit M06, Reconcile M15/M15B)
  listVatQueues(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'list_vat_queues', ...f } });
  }
  exportVatExcel2Tabs(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-invoices', { method: 'POST', body: { action: 'export_vat_excel_2tabs', ...f } });
  }
  listPaymentHub(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'list_payment_hub', ...f } });
  }
  createPaymentRequest(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `payreq_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create_payment_request', ...p, clientRequestId } });
  }
  markPaymentTransferred(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'mark_payment_transferred', ...p } });
  }
  createAdvanceRequest(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `adv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create_advance_request', ...p, clientRequestId } });
  }
  approveAdvanceRequest(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'approve_advance_request', ...p } });
  }
  settleAdvanceRequest(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'settle_advance_request', ...p } });
  }
  listSupplierCredits(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list_supplier_credits', ...f } });
  }
  createSupplierCredit(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `scred_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'create_supplier_credit', ...p, clientRequestId } });
  }
  proposeSupplierCreditOffset(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `scoff_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'propose_supplier_credit_offset', ...p, clientRequestId } });
  }
  approveSupplierCreditOffset(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'approve_supplier_credit_offset', ...p } });
  }
  syncSupplierCreditsSheet2027(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'sync_supplier_credits_sheet_2027', ...p } });
  }
  getPeriodPreCloseChecklist(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'get_period_pre_close_checklist', ...f } });
  }
  saveOpeningBalances2027(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'save_opening_balances_2027', ...p } });
  }
  getAccounting3RoleSummary(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-reports', { method: 'POST', body: { action: 'accounting_3role_summary', ...f } });
  }

  // v6.9.5 (Thẻ 23 Đợt 3 — T23-M10 Commit 2027 & Create Supplier + T23-M13 Monthly Tiered Commissions)
  createSupplier(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `sup_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'create_supplier', ...p, clientRequestId } });
  }
  getCommit2027Board(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'get_commit_2027_board', ...f } });
  }
  getMonthlyCommissionBoard(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'monthly_board', ...f } });
  }
  previewCommissionPolicy(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'preview_policy', ...p } });
  }
  lockCommissionPeriod(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'lock_period', ...p } });
  }
  listCommissionAdjustments(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'list_adjustments', ...f } });
  }
  reviewCommissionAdjustment(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-commissions', { method: 'POST', body: { action: 'review_adjustment', ...p } });
  }

  // v6.9.6 (Thẻ 23 Đợt 4 — T23-M01 Role-Gated 5-Role Dashboard)
  getRoleDashboardV696(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-reports', { method: 'POST', body: { action: 'role_dashboard_v696', ...f } });
  }

  // v6.10.7 (Thẻ 25 Đợt 2 — #4 Outside Vouchers RBAC + Reconcile Dynamic Header & #7 Loyalty Lock/Birthday/Impact)
  approvePaymentVoucher(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'approve_payment_voucher', ...p } });
  }
  markPcTransferred(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'mark_pc_transferred', ...p } });
  }
  probeReconcile2027Headers(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', { method: 'POST', body: { action: 'probe_reconcile_2027_headers', ...p } });
  }
  lockOrderCtvLoyalty(orderCode, reason = '') {
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'lock_order_ctv_loyalty', orderCode, reason }
    });
  }
  unlockOrderCtvLoyalty(orderCode, reason = '') {
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'unlock_order_ctv_loyalty', orderCode, reason }
    });
  }
  revokeOrderCtvLoyalty(orderCode, reason = '') {
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'revoke_order_ctv_loyalty', orderCode, reason }
    });
  }
  getLoyaltyThresholdImpactReport(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'threshold_impact_report', ...f } });
  }
  issueBirthdayVoucher(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/loyalty-ledger', { method: 'POST', body: { action: 'issue_birthday_voucher', ...p } });
  }

  // v6.10.8 (Đợt 3 — #1 T25-M01 + T26-M01 CRM Khách hàng 4 Tab, Zero-Leak Multi-Sales, Khóa TK CTV & Báo cáo 0-PII)
  listCrmCustomers(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-customers', { method: 'POST', body: { action: 'crm_list', ...f } });
  }
  getCrmCustomerDetail(customerId, filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-customers', { method: 'POST', body: { action: 'crm_detail', customerId, ...f } });
  }
  createCrmCustomer(customer = {}) {
    const c = customer && typeof customer === 'object' ? { ...customer } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: {
        action: 'create',
        customer: c,
        ...(c.confirmDuplicatePhone === true ? { confirmDuplicatePhone: true } : {})
      }
    });
  }
  updateCrmCustomerAlias(customerId, aliasName) {
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_update_alias', customerId, aliasName }
    });
  }
  addCrmCustomerPhone(customerId, phone) {
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_add_phone', customerId, phone }
    });
  }
  updateCrmCustomerProfile(customerId, patch = {}) {
    const p = patch && typeof patch === 'object' ? { ...patch } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_update_profile', customerId, patch: p }
    });
  }
  addCrmCareLog(customerId, payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_add_care_log', customerId, ...p }
    });
  }
  lockCtvAccountFromCrm(customerId, ctvUid, reason = '') {
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_lock_ctv_account', customerId, ctvUid, reason }
    });
  }
  unlockCtvAccountFromCrm(customerId, ctvUid, reason = '') {
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_unlock_ctv_account', customerId, ctvUid, reason }
    });
  }
  getCrmFounderMonthlyReport(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_founder_monthly_report', ...f }
    });
  }
  resolveCrmFounderMergeClaim(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_founder_merge_claim', ...p }
    });
  }

  // v6.11.11 (Thẻ 29 Đợt 1 — Wave 0 Frozen Client Contracts for w1-staff-dir, w2-orders-kttt, w3-finance-ceo)
  previewPhanQuyen66(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-staff', {
      method: 'POST',
      body: { action: 'preview_phan_quyen_66', ...p }
    });
  }
  applyPhanQuyenLive(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-staff', {
      method: 'POST',
      body: { action: 'apply_phan_quyen_live', ...p }
    });
  }
  syncDirectoryFromSheets(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-staff', {
      method: 'POST',
      body: { action: 'sync_public_directory_from_sheets', ...p }
    });
  }
  normalizeOrderBranchHq(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'normalize_order_branch_hq', dryRun: p.dryRun !== false, ...p }
    });
  }
  savePaymentSchedule(orderCodeOrPayload = {}, payload = {}) {
    if (orderCodeOrPayload && typeof orderCodeOrPayload === 'object') {
      const p = { ...orderCodeOrPayload };
      return this._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'save_payment_schedule', ...p }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'save_payment_schedule', orderCode: orderCodeOrPayload, ...p }
    });
  }
  proposeCreditOffset(payload = {}) {
    return this.proposeSupplierCreditOffset(payload);
  }
  getReserveFund2027(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-reports', {
      method: 'POST',
      body: { action: 'reserve_fund_2027', ...f }
    });
  }
  importDebitStatementAutoPc(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `dbpc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'import_debit_auto_pc', ...p, clientRequestId }
    });
  }

  // v6.11.12 (Thẻ 29 Đợt 2 — Wave 0 Frozen Client Contracts for w4-webpush-tingee, w5-commit2027, w6-agkk-fund)
  registerPushDevice(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'register_device', ...p }
    });
  }
  unregisterPushDevice(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'unregister_device', ...p }
    });
  }
  testPushSimulation(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'test_push_simulation', ...p }
    });
  }
  selfTestPush(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'self_test_push', ...p }
    });
  }
  previewCommit2027Mapping(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'preview_commit_2027_mapping', ...p }
    });
  }
  syncCommit2027FromSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'sync_commit_2027_from_sheet', ...p }
    });
  }
  approveCommit2027Mapping(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'approve_commit_2027_mapping', ...p }
    });
  }
  getAgKkFundLedger(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'get_agkk_fund_ledger', ...p }
    });
  }
  submitAgKkTransaction(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `agkk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'submit_agkk_transaction', ...p, clientRequestId }
    });
  }
  reconcileAgKkSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'reconcile_agkk_sheet', ...p }
    });
  }
  importAgKkSupplierReport(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'import_agkk_supplier_report', ...p }
    });
  }

  // v6.11.18 (Thẻ 30 Phần 2 — Wave 0 Frozen Client Contracts for T30-M07 & T30-M08)
  getTingeeTopupLedger(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'get_tingee_topup_ledger', ...p }
    });
  }
  reconcileTingeeTopupSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'reconcile_tingee_topup_sheet', ...p }
    });
  }
  upsertTingeeTopupEntry(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `tgtop_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'upsert_tingee_topup_entry', ...p, clientRequestId }
    });
  }
  previewSupplierCreditsOpeningSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'preview_supplier_credits_opening_sheet', ...p }
    });
  }
  previewServiceSuppliersSync(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'preview_service_suppliers_sync', ...p }
    });
  }
  syncServiceSuppliersTwoWay(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `svcsup_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'sync_service_suppliers_two_way', ...p, clientRequestId }
    });
  }
  syncUnpricedSuppliersSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'build_unpriced_suppliers_sheet_payload', writeToSheet: true, ...p }
    });
  }
  syncCommitVoucherTopAccSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'sync_commit_voucher_top_acc_sheet', ...p }
    });
  }
  syncKsToanQuocColS(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'sync_ks_toan_quoc_col_s', ...p }
    });
  }
  syncEmailNccFromSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'sync_email_ncc_from_sheet', ...p }
    });
  }
  syncSupplierPhonesFromSheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'sync_supplier_phones_from_sheet', ...p }
    });
  }
  findKsToanQuocUncodedMatches(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'find_ks_toan_quoc_uncoded_matches', ...p }
    });
  }
  previewCommit2027OpeningSnapshot(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'preview_commit_2027_opening_snapshot', ...p }
    });
  }
  importCommit2027OpeningSnapshot(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `op2027_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'import_commit_2027_opening_snapshot', ...p, clientRequestId }
    });
  }
  adjustCommit2027OpeningDelta(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `opd2027_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'adjust_commit_2027_opening_delta', ...p, clientRequestId }
    });
  }
  saveCommit2027OpeningBalance(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `opman2027_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'save_commit_2027_opening_manual', ...p, clientRequestId }
    });
  }
  getSupplierPricingEmailAudit(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'get_pricing_email_audit', ...p }
    });
  }
  listSupplierNetV4(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'net_v4_list', ...p }
    });
  }
  saveSupplierNetV4Direct(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `netv4_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'net_v4_save_direct', ...p, clientRequestId }
    });
  }
  exportSupplierNetV4Payload(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'net_v4_export_payload', ...p }
    });
  }
  previewSupplierNetV4Import(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'net_v4_import_preview', ...p }
    });
  }
  commitSupplierNetV4Import(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `netimp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'net_v4_import_commit', ...p, clientRequestId }
    });
  }
  lookupOrderTicketPricingNet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'order_lookup_ticket_net', ...p }
    });
  }
  lookupOrderHotelPricingNet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-suppliers', {
      method: 'POST',
      body: { action: 'order_lookup_hotel_net', ...p }
    });
  }

  // v6.11.34 (Thẻ 31 — Wave 0 Frozen Client Contracts: VAT 4-state, CSKH, CRM Backfill, CTV Templates & Inline Booking)
  acceptVatInvoice(reqIdOrPayload = {}, payload = {}) {
    if (reqIdOrPayload && typeof reqIdOrPayload === 'object') {
      return this._request('/api/ops-invoices', {
        method: 'POST',
        body: { action: 'accept_invoice_request', ...reqIdOrPayload }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'accept_invoice_request', reqId: reqIdOrPayload, ...p }
    });
  }
  returnVatInvoice(reqIdOrPayload = {}, payload = {}) {
    if (reqIdOrPayload && typeof reqIdOrPayload === 'object') {
      return this._request('/api/ops-invoices', {
        method: 'POST',
        body: { action: 'return_invoice_request', ...reqIdOrPayload }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'return_invoice_request', reqId: reqIdOrPayload, ...p }
    });
  }
  requestVatInvoice(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const expectedLockVersion = p.expectedLockVersion ?? p.lockVersion;
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: {
        action: 'request',
        ...p,
        ...(expectedLockVersion !== undefined ? { lockVersion: expectedLockVersion, expectedLockVersion } : {})
      }
    });
  }
  completeCrmCareLog(customerIdOrPayload = {}, logId = '', payload = {}) {
    if (customerIdOrPayload && typeof customerIdOrPayload === 'object') {
      return this._request('/api/ops-customers', {
        method: 'POST',
        body: { action: 'complete_care_log', ...customerIdOrPayload }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'complete_care_log', customerId: customerIdOrPayload, logId, ...p }
    });
  }
  rescheduleCrmCareLog(customerIdOrPayload = {}, logId = '', payload = {}) {
    if (customerIdOrPayload && typeof customerIdOrPayload === 'object') {
      return this._request('/api/ops-customers', {
        method: 'POST',
        body: { action: 'reschedule_care_log', ...customerIdOrPayload }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'reschedule_care_log', customerId: customerIdOrPayload, logId, ...p }
    });
  }
  backfillCrmLive(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_backfill_live', ...p }
    });
  }
  getCrmNearMatchSuggestions(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-customers', {
      method: 'POST',
      body: { action: 'crm_near_match_suggestions', ...f }
    });
  }
  getCtvReplyTemplates(filter = {}) {
    const f = filter && typeof filter === 'object' ? { ...filter } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'get_ctv_reply_templates', ...f }
    });
  }
  saveCtvReplyTemplates(templatesOrPayload = {}, payload = {}) {
    if (templatesOrPayload && typeof templatesOrPayload === 'object' && templatesOrPayload.templates) {
      return this._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'save_ctv_reply_templates', ...templatesOrPayload }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'save_ctv_reply_templates', templates: templatesOrPayload, ...p }
    });
  }
  saveBookingFromCtvRequest(requestIdOrPayload = {}, orderDraft = {}, payload = {}) {
    if (requestIdOrPayload && typeof requestIdOrPayload === 'object') {
      const p = { ...requestIdOrPayload };
      const idempotencyKey = p.idempotencyKey || `ctvbk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      return this._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'convert_ctv_request', ...p, idempotencyKey }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const idempotencyKey = p.idempotencyKey || `ctvbk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: {
        action: 'convert_ctv_request',
        requestId: requestIdOrPayload,
        orderDraft: orderDraft && typeof orderDraft === 'object' ? orderDraft : {},
        ...p,
        idempotencyKey
      }
    });
  }
  backfillCtvRequestShortCodes(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'backfill_ctv_request_short_codes', ...p }
    });
  }

  // v6.11.46 (Thẻ 32 — Prompt 1/3 Wave 0 Frozen Client Contracts: M05, M07, M08)
  listDisbursementProposals(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'list_disbursement_proposals', ...p }
    });
  }
  saveDisbursementProposal(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `dnc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'save_disbursement_proposal', ...p, clientRequestId }
    });
  }
  submitDisbursementProposal(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const explicitReqId = String(p.clientRequestId || '').trim();
    const clientRequestId = explicitReqId || `dncsub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'submit_disbursement_proposal', ...p, clientRequestId }
    });
  }
  togglePcUncSent(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const explicitReqId = String(p.clientRequestId || '').trim();
    const clientRequestId = explicitReqId || `pcunc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'toggle_pc_unc_sent', ...p, clientRequestId }
    });
  }
  returnDisbursementProposal(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'return_disbursement_proposal', ...p }
    });
  }
  approveDisbursementProposal(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `dncapp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'approve_disbursement_proposal', ...p, clientRequestId }
    });
  }
  issuePcFromDisbursementProposal(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const clientRequestId = p.clientRequestId || `dncpc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'issue_pc_from_disbursement_proposal', ...p, clientRequestId }
    });
  }
  setTestDataFlag(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-vouchers', {
      method: 'POST',
      body: { action: 'set_test_data_flag', ...p }
    });
  }
  listCashflowClassify(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'list_cashflow_classify', ...p }
    });
  }
  saveCashflowClassify(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'save_cashflow_classify', ...p }
    });
  }
  // Backward-friendly aliases matching debate_r2_B naming for Wave 1 UI workers
  listCashflowClassifyItems(params = {}) {
    return this.listCashflowClassify(params);
  }
  saveCashflowClassifyCategory(payload = {}) {
    return this.saveCashflowClassify(payload);
  }

  // v6.11.51 (Thẻ 33 Đợt 1 — Wave 0 Frozen Client Contracts: VAT 1-Click, Tax Input/Output Invoices, 3 Tax Excel Exports & Reconcile 2027 Headers)
  confirmVatIssued({ orderCode = '', requestId = '', expectedLockVersion = undefined, ...rest } = {}) {
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: {
        action: 'confirm_vat_issued',
        orderCode,
        requestId,
        ...(requestId ? { reqId: requestId } : {}),
        ...(expectedLockVersion !== undefined ? { expectedLockVersion, lockVersion: expectedLockVersion } : {}),
        ...rest
      }
    });
  }
  updateVatInternalDeadline({ orderCode = '', requestId = '', internalDeadline = '', expectedLockVersion = undefined, ...rest } = {}) {
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: {
        action: 'update_internal_deadline',
        orderCode,
        requestId,
        ...(requestId ? { reqId: requestId } : {}),
        internalDeadline,
        ...(expectedLockVersion !== undefined ? { expectedLockVersion, lockVersion: expectedLockVersion } : {}),
        ...rest
      }
    });
  }
  checkVatDiffReason({ orderCode = '', requestId = '', checked = true, note = '', expectedLockVersion = undefined, ...rest } = {}) {
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: {
        action: 'check_diff_reason',
        orderCode,
        requestId,
        ...(requestId ? { reqId: requestId } : {}),
        checked: Boolean(checked),
        note,
        ...(expectedLockVersion !== undefined ? { expectedLockVersion, lockVersion: expectedLockVersion } : {}),
        ...rest
      }
    });
  }
  remindVatSales({ orderCode = '', requestId = '', message = '', ...rest } = {}) {
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: {
        action: 'remind_sales',
        orderCode,
        requestId,
        ...(requestId ? { reqId: requestId } : {}),
        message,
        ...rest
      }
    });
  }
  listTaxInputInvoices(filters = {}) {
    const f = filters && typeof filters === 'object' ? { ...filters } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'list_tax_input_invoices', ...f }
    });
  }
  upsertTaxInputInvoice(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'upsert_tax_input_invoice', ...p }
    });
  }
  deleteTaxInputInvoice({ inputInvoiceId = '', ...rest } = {}) {
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'delete_tax_input_invoice', inputInvoiceId, ...rest }
    });
  }
  listTaxOutputInvoices(filters = {}) {
    const f = filters && typeof filters === 'object' ? { ...filters } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'list_tax_output_invoices', ...f }
    });
  }
  upsertTaxOutputInvoice(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'upsert_tax_output_invoice', ...p }
    });
  }
  exportTaxOrderStatus1Tab(filters = {}) {
    const f = filters && typeof filters === 'object' ? { ...filters } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'export_tax_order_status_1tab', ...f }
    });
  }
  exportVatRequests1Tab(filters = {}) {
    const f = filters && typeof filters === 'object' ? { ...filters } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'export_vat_requests_1tab', ...f }
    });
  }
  exportTaxReport4Tabs(filters = {}) {
    const f = filters && typeof filters === 'object' ? { ...filters } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'export_tax_report_4tabs', ...f }
    });
  }
  async _requestPublicOrAuth(path, { method = 'POST', body = null, query = null, allowAnonymous = false } = {}) {
    let token = null;
    try {
      token = await this.getToken();
    } catch (_) {
      token = null;
    }
    if (!token && !allowAnonymous) {
      throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401 });
    }
    let url = `${this.baseUrl}${path}`;
    if (query && typeof query === 'object') {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      }
      const qStr = qs.toString();
      if (qStr) url += `?${qStr}`;
    }
    const baseHeaders = token ? { Authorization: `Bearer ${token}` } : {};
    const headers = attachPilotHeaders(baseHeaders);
    const init = { method, headers, credentials: 'omit', cache: 'no-store' };
    if (body !== null && method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await this.transport(url, init);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const errCode = data?.error || data?.code || `HTTP_${res.status}`;
      throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
        status: res.status,
        code: errCode,
        payload: data
      });
    }
    return data;
  }

  // v6.11.59 (Thẻ 34 — M34.01: Adaptive Notification Stamp + CTV/Retail Confirm, Reply & Public Track)
  async checkNotifStamp(opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    const throwOnError = p.throwOnError === true;
    delete p.throwOnError;
    try {
      const res = await this._request('/api/ops-comments', {
        method: 'POST',
        body: { action: 'check_notif_stamp', ...p }
      });
      const rev = Number(res?.actorRev ?? res?.rev ?? 0) || 0;
      const stampedAt = String(res?.stampedAt || res?.updatedAt || '');
      return {
        ...res,
        ok: true,
        rev,
        actorRev: rev,
        broadcastRev: Number(res?.broadcastRev ?? 0) || 0,
        stampedAt
      };
    } catch (err) {
      if (throwOnError) throw err;
      return {
        ok: false,
        rev: 0,
        actorRev: 0,
        broadcastRev: 0,
        stampedAt: '',
        fallback: true,
        error: err?.code || err?.message || 'NOTIF_STAMP_UNAVAILABLE'
      };
    }
  }
  ctvConfirmRequest({
    requestId = '',
    requestCode = '',
    note = '',
    trackToken = '',
    clientRequestId = '',
    ...rest
  } = {}) {
    const cleanReqId = String(requestId || '').trim();
    const cleanCode = String(requestCode || '').trim();
    const cleanTrackToken = String(trackToken || '').trim();
    const reqKey = String(clientRequestId || '').trim()
      || `ctvcfm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._requestPublicOrAuth('/api/submit-ticket', {
      method: 'POST',
      allowAnonymous: Boolean(cleanTrackToken),
      body: {
        action: 'ctv_confirm_request',
        requestId: cleanReqId,
        requestCode: cleanCode,
        note: String(note || '').trim(),
        ...(cleanTrackToken ? { trackToken: cleanTrackToken } : {}),
        clientRequestId: reqKey,
        idempotencyKey: reqKey,
        ...rest
      }
    });
  }
  ctvReplyRequest({
    requestId = '',
    requestCode = '',
    message = '',
    trackToken = '',
    clientRequestId = '',
    ...rest
  } = {}) {
    const cleanReqId = String(requestId || '').trim();
    const cleanCode = String(requestCode || '').trim();
    const cleanMsg = String(message || '').trim();
    const cleanTrackToken = String(trackToken || '').trim();
    const reqKey = String(clientRequestId || '').trim()
      || `ctvrep_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._requestPublicOrAuth('/api/submit-ticket', {
      method: 'POST',
      allowAnonymous: Boolean(cleanTrackToken),
      body: {
        action: 'ctv_reply_request',
        requestId: cleanReqId,
        requestCode: cleanCode,
        message: cleanMsg,
        replyText: cleanMsg,
        text: cleanMsg,
        ...(cleanTrackToken ? { trackToken: cleanTrackToken } : {}),
        clientRequestId: reqKey,
        idempotencyKey: reqKey,
        ...rest
      }
    });
  }
  getPublicTrackRequest({
    requestCode = '',
    trackToken = '',
    requestId = '',
    ...rest
  } = {}) {
    return this._requestPublicOrAuth('/api/submit-ticket', {
      method: 'POST',
      allowAnonymous: true,
      body: {
        action: 'get_public_track_request',
        requestCode: String(requestCode || '').trim(),
        requestId: String(requestId || '').trim(),
        trackToken: String(trackToken || '').trim(),
        ...rest
      }
    });
  }

  normalizeReconcile2027Headers({ dryRun = true, ...rest } = {}) {
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'normalize_reconcile_2027_headers', dryRun: dryRun !== false, ...rest }
    });
  }

  // v6.11.61: Founder Isolated Pilot Sandbox Test Lab (0 live writes / 0 external emails)
  pilotSandboxStatus(opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'pilot_sandbox_status', ...p }
    });
  }
  pilotSandboxRunCase(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'pilot_sandbox_run_case', ...p }
    });
  }
  pilotSandboxCleanup(opts = {}) {
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/ops-push', {
      method: 'POST',
      body: { action: 'pilot_sandbox_cleanup', ...p }
    });
  }

  // v6.11.62 (Thẻ 35 Wave 0): Reserve Fund 2027 2-way CRUD, Commission 2027 Auto-Sync & Reconcile 2027 4-Tab Sync
  saveReserveFund2027(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const reqKey = String(p.clientRequestId || p.idempotencyKey || '').trim()
      || `rf27save_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-reports', {
      method: 'POST',
      body: {
        action: 'save_reserve_fund_2027',
        clientRequestId: reqKey,
        idempotencyKey: reqKey,
        ...p
      }
    });
  }
  createReserveFund2027(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const reqKey = String(p.clientRequestId || p.idempotencyKey || '').trim()
      || `rf27new_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-reports', {
      method: 'POST',
      body: {
        action: 'create_reserve_fund_2027',
        clientRequestId: reqKey,
        idempotencyKey: reqKey,
        ...p
      }
    });
  }
  deleteReserveFund2027(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    const reqKey = String(p.clientRequestId || p.idempotencyKey || '').trim()
      || `rf27del_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-reports', {
      method: 'POST',
      body: {
        action: 'delete_reserve_fund_2027',
        clientRequestId: reqKey,
        idempotencyKey: reqKey,
        ...p
      }
    });
  }
  syncCommissionPolicies2027(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-commissions', {
      method: 'POST',
      body: { action: 'sync_commission_policies_2027', ...p }
    });
  }
  runPilot7StepAcceptance(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-commissions', {
      method: 'POST',
      body: {
        action: 'run_pilot_7step_acceptance',
        dataEnv: 'pilot',
        testMode: true,
        ...p
      }
    });
  }
  syncReconcile2027Sheet(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-reconcile', {
      method: 'POST',
      body: { action: 'sync_reconcile_2027_sheet', ...p }
    });
  }

  // v6.11.62 (Thẻ 35 Đợt 4 Wave 0): M35.15 Uncancel Order & M35.16 Read-Only Order VAT Summary
  uncancelOrder(orderCodeOrPayload, payload = {}) {
    if (orderCodeOrPayload && typeof orderCodeOrPayload === 'object') {
      const p = { ...orderCodeOrPayload };
      return this._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'uncancel_order', ...p }
      });
    }
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-orders', {
      method: 'POST',
      body: { action: 'uncancel_order', orderCode: String(orderCodeOrPayload || '').trim(), ...p }
    });
  }
  getOrderVatSummary(orderCodeOrPayload, opts = {}) {
    if (orderCodeOrPayload && typeof orderCodeOrPayload === 'object') {
      const p = { ...orderCodeOrPayload };
      return this._request('/api/ops-invoices', {
        method: 'POST',
        body: { action: 'get_order_vat_summary', ...p }
      });
    }
    const p = opts && typeof opts === 'object' ? { ...opts } : {};
    return this._request('/api/ops-invoices', {
      method: 'POST',
      body: { action: 'get_order_vat_summary', orderCode: String(orderCodeOrPayload || '').trim(), ...p }
    });
  }

  // v6.11.65 (Wave 0): Unified Summary Report (7 groups I..VII x 5 unit columns)
  getUnifiedSummaryReport(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-reports', {
      method: 'GET',
      query: { action: 'unified_summary_report', ...p }
    });
  }

  // v6.11.92 (Thẻ 37 — Đợt 1/4 KT37.02): Attendance & Office Duty Schedule API (/api/ops-attendance)
  getAttendanceBootstrap(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'bootstrap', ...p }
    });
  }
  getDutySchedule(params = {}) {
    const p = typeof params === 'string'
      ? { ym: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'duty_schedule', ...p }
    });
  }
  saveDutySchedule(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'save_duty_schedule', ...p }
    });
  }
  // Batch 2 live APIs (KT37.01 & KT37.03) for /api/ops-attendance
  getDailyAttendance(params = {}) {
    const p = typeof params === 'string'
      ? { date: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'daily', ...p }
    });
  }
  getMonthlyAttendance(params = {}) {
    const p = typeof params === 'string'
      ? { ym: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'monthly', ...p }
    });
  }
  getMyAttendance(params = {}) {
    const p = typeof params === 'string'
      ? { ym: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'my_attendance', ...p }
    });
  }
  getLeaveLedger(params = {}) {
    const p = (typeof params === 'number' || typeof params === 'string')
      ? { year: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'leave_ledger', ...p }
    });
  }
  saveLeaveStartDate(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'save_leave_start_date', ...p }
    });
  }
  getAttendanceReconcile(params = {}) {
    const p = typeof params === 'string'
      ? { ym: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'reconcile', ...p }
    });
  }
  exportMonthlyAttendanceCsv(params = {}) {
    const p = typeof params === 'string'
      ? { ym: params }
      : (params && typeof params === 'object' ? { ...params } : {});
    return this._request('/api/ops-attendance', {
      method: 'GET',
      query: { action: 'export_monthly', ...p }
    });
  }
  saveDailyAttendanceBatch(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'save_daily_batch', ...p }
    });
  }
  saveLeaveAdjustment(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'save_leave_adjustment', ...p }
    });
  }
  flagAttendanceMismatch(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'flag_mismatch', ...p }
    });
  }
  resolveAttendanceMismatchManual(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'resolve_mismatch_manual', ...p }
    });
  }
  closeCompanyAttendance(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-attendance', {
      method: 'POST',
      body: { action: 'close_company_attendance', ...p }
    });
  }
  // v6.11.92 (Thẻ 37 — Đợt 3/4 KT37.03B): Payroll, Insurance, Rules & Personal Payslip API (/api/ops-payroll)
  getPayrollBootstrap(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'bootstrap', ...p }
    });
  }
  getPayrollRules(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'rules', ...p }
    });
  }
  getPayrollRun(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'run', ...p }
    });
  }
  getPayrollInsurance(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'insurance', ...p }
    });
  }
  getMyPayslip(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'my_payslip', ...p }
    });
  }
  getPayrollObligations(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'obligations', ...p }
    });
  }
  exportPayrollCsv(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'export_csv', ...p }
    });
  }
  savePayrollRule(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'save_rule', ...p }
    });
  }
  savePayrollMonthlyInputs(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'save_monthly_inputs', ...p }
    });
  }
  closePayrollRun(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'close_payroll_run', ...p }
    });
  }
  createPayrollAdjustment(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'create_adjustment', ...p }
    });
  }
  seedPayrollPilotDemo(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'seed_pilot_demo', ...p }
    });
  }
  savePayrollInsuranceBatch(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'save_insurance_batch', ...p }
    });
  }
  syncPayrollFromAttendance(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'sync_from_attendance', ...p }
    });
  }
  recordPayrollObligationPayment(payload = {}) {
    const p = payload && typeof payload === 'object' ? { ...payload } : {};
    return this._request('/api/ops-payroll', {
      method: 'POST',
      body: { action: 'record_obligation_payment', ...p }
    });
  }
  exportPayrollWorkbook(params = {}) {
    const p = params && typeof params === 'object' ? { ...params } : {};
    return this._request('/api/ops-payroll', {
      method: 'GET',
      query: { action: 'export_payload', ...p }
    });
  }
}
