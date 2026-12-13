/* TimesTravelCTV v2.2 | Ultra-fast Firestore REST client (~100ms in Singapore) + Email-Verified Super Admin & Delegated Admin RBAC. */

export const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';

export const ADMIN_PERMISSIONS = Object.freeze([
  { key: 'design_media', label: 'Thiết kế giao diện & Ảnh/Video' },
  { key: 'deals_stopsales', label: 'Khuyến mãi nổi bật & Stop Sales' },
  { key: 'inventory_flights', label: 'Quỹ phòng sẵn & Vé đoàn / Combo' },
  { key: 'ai_email_connect', label: 'Kết nối AI & Quét Gmail tự động' },
  { key: 'manage_requests', label: 'Điều phối yêu cầu & Booking' },
  { key: 'manage_sales_duty', label: 'Lịch trực & Người thay thế Sales' },
  { key: 'manage_ctv_vouchers', label: 'Quản lý CTV & Cấp Voucher' },
  { key: 'view_reports', label: 'Xem báo cáo & Hiệu suất' }
]);

export function defaultAdminPermissions() {
  return Object.fromEntries(ADMIN_PERMISSIONS.map(p => [p.key, true]));
}

export function normalizeAdminPermissions(raw) {
  const out = {};
  for (const p of ADMIN_PERMISSIONS) {
    if (raw && typeof raw === 'object' && p.key in raw) out[p.key] = Boolean(raw[p.key]);
    else if (raw && typeof raw === 'object' && ('perm_' + p.key) in raw) out[p.key] = Boolean(raw['perm_' + p.key]);
    else out[p.key] = false;
  }
  return out;
}

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value || ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function readFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  return null;
}

function parseDocFields(doc) {
  const out = {};
  const f = doc?.fields || {};
  for (const [k, v] of Object.entries(f)) out[k] = readFsValue(v);
  return out;
}

function encodeFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number' && Number.isInteger(v)) return { integerValue: String(v) };
  if (typeof v === 'number') return { doubleValue: v };
  return { stringValue: String(v) };
}

export class FirestoreCatalog {
  constructor({ projectId = 'timestravelctv', fetcher = (...a) => globalThis.fetch(...a), signalMs = 12000 } = {}) {
    this.projectId = projectId;
    this.fetcher = fetcher;
    this.signalMs = signalMs;
    this.base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  }

  async _getDoc(docPath, idToken = null) {
    const headers = idToken ? { Authorization: 'Bearer ' + idToken } : {};
    const res = await this.fetcher(`${this.base}/${docPath}`, {
      method: 'GET',
      headers,
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('AUTH_REQUIRED'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_ERROR'), { status: res.status });
    return parseDocFields(await res.json());
  }

  async _patchDoc(docPath, obj, idToken) {
    if (!idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const fields = {};
    for (const [k, v] of Object.entries(obj)) fields[k] = encodeFsValue(v);
    const res = await this.fetcher(`${this.base}/${docPath}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('FORBIDDEN'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_WRITE_ERROR'), { status: res.status });
    return parseDocFields(await res.json());
  }

  async _deleteDoc(docPath, idToken) {
    if (!idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const res = await this.fetcher(`${this.base}/${docPath}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (!res.ok && res.status !== 404) throw Object.assign(Error('FIRESTORE_DELETE_ERROR'), { status: res.status });
    return true;
  }

  async getVaultKeyForUser(idToken) {
    const doc = await this._getDoc('portal_auth_meta/vault', idToken);
    if (!doc || !/^[a-f0-9]{64}$/i.test(String(doc.vaultKey || ''))) return null;
    return { vaultKey: doc.vaultKey, revision: doc.revision || null, updatedAt: doc.updatedAt || null };
  }

  async getAdminRecord(email, idToken) {
    const norm = String(email || '').trim().toLowerCase();
    if (!norm || !idToken) return null;
    if (norm === SUPER_ADMIN_EMAIL) {
      return { email: norm, name: 'Quản trị viên tổng', isSuperAdmin: true, active: true, permissions: defaultAdminPermissions() };
    }
    const doc = await this._getDoc(`portal_admins/${encodeURIComponent(norm)}`, idToken);
    if (!doc || doc.active !== true) return null;
    return {
      email: norm,
      name: String(doc.name || norm),
      isSuperAdmin: false,
      active: true,
      addedBy: doc.addedBy || SUPER_ADMIN_EMAIL,
      addedAt: doc.addedAt || null,
      updatedAt: doc.updatedAt || null,
      permissions: normalizeAdminPermissions(doc)
    };
  }

  async listAdmins(idToken) {
    if (!idToken) return [];
    const res = await this.fetcher(`${this.base}/portal_admins?pageSize=100`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('FORBIDDEN'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_ERROR'), { status: res.status });
    const data = await res.json();
    return (data.documents || []).map(d => {
      const f = parseDocFields(d);
      const email = String(f.email || String(d.name || '').split('/').pop() || '').trim().toLowerCase();
      return {
        email,
        name: String(f.name || email),
        active: f.active !== false,
        addedBy: f.addedBy || SUPER_ADMIN_EMAIL,
        addedAt: f.addedAt || null,
        updatedAt: f.updatedAt || null,
        permissions: normalizeAdminPermissions(f)
      };
    }).filter(x => x.email && x.email !== SUPER_ADMIN_EMAIL).sort((a, b) => a.email.localeCompare(b.email));
  }

  async saveAdminRecord({ email, name = '', active = true, permissions = defaultAdminPermissions() }, idToken) {
    const norm = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(norm)) throw Error('INVALID_EMAIL');
    if (norm === SUPER_ADMIN_EMAIL) throw Error('SUPER_ADMIN_IMMUTABLE');
    const now = new Date().toISOString();
    const cleanPerms = normalizeAdminPermissions(permissions);
    const payload = {
      email: norm,
      name: String(name || '').trim() || norm.split('@')[0],
      active: active !== false,
      addedBy: SUPER_ADMIN_EMAIL,
      updatedAt: now
    };
    for (const p of ADMIN_PERMISSIONS) payload['perm_' + p.key] = Boolean(cleanPerms[p.key]);
    await this._patchDoc(`portal_admins/${encodeURIComponent(norm)}`, payload, idToken);
    return { email: norm, name: payload.name, active: payload.active, updatedAt: now, permissions: cleanPerms };
  }

  async deleteAdminRecord(email, idToken) {
    const norm = String(email || '').trim().toLowerCase();
    if (!norm) throw Error('INVALID_EMAIL');
    if (norm === SUPER_ADMIN_EMAIL) throw Error('SUPER_ADMIN_IMMUTABLE');
    return this._deleteDoc(`portal_admins/${encodeURIComponent(norm)}`, idToken);
  }

  async fetchIndex(vaultKey) {
    const doc = await this._getDoc(`portal_vault/${vaultKey}/meta/index`);
    if (!doc || typeof doc.itemsJson !== 'string') return null;
    const items = JSON.parse(doc.itemsJson);
    if (!Array.isArray(items)) return null;
    return { revision: String(doc.revision || doc.updatedAt || 'fs-1'), updatedAt: doc.updatedAt || null, items };
  }

  async fetchHotel(vaultKey, hotelId) {
    const doc = await this._getDoc(`portal_vault/${vaultKey}/hotels/${encodeURIComponent(hotelId)}`);
    if (!doc || typeof doc.productJson !== 'string') return null;
    const product = JSON.parse(doc.productJson);
    return { revision: String(doc.revision || doc.updatedAt || 'fs-1'), product };
  }

  async fetchPublicContent() {
    const parseJsonDoc = async (docId, fallback) => {
      try {
        const doc = await this._getDoc(`portal_public/${docId}`);
        if (doc && typeof doc.json === 'string') return JSON.parse(doc.json);
      } catch (_) {}
      return fallback;
    };
    const [design, deals, inventory, flights] = await Promise.all([
      parseJsonDoc('design', null),
      parseJsonDoc('deals_index', []),
      parseJsonDoc('inventory_index', []),
      parseJsonDoc('flights_index', [])
    ]);
    return {
      design: design || { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], hotelMedia: {}, aiMailConfig: { enabled: false, provider: 'manual' } },
      deals: Array.isArray(deals) ? deals : [],
      inventory: Array.isArray(inventory) ? inventory : [],
      flights: Array.isArray(flights) ? flights : []
    };
  }

  async saveDesign(design, idToken) {
    const stamped = { ...design, updatedAt: new Date().toISOString() };
    await this._patchDoc('portal_public/design', { updatedAt: stamped.updatedAt, json: JSON.stringify(stamped) }, idToken);
    return stamped;
  }

  async saveDeals(deals, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/deals_index', { updatedAt: now, json: JSON.stringify(deals) }, idToken);
    return deals;
  }

  async saveInventory(inventory, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/inventory_index', { updatedAt: now, json: JSON.stringify(inventory) }, idToken);
    return inventory;
  }

  async saveFlights(flights, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/flights_index', { updatedAt: now, json: JSON.stringify(flights) }, idToken);
    return flights;
  }

  async listMailInbox(idToken) {
    if (!idToken) return [];
    const res = await this.fetcher(`${this.base}/portal_mail_inbox?pageSize=60`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (!res.ok) throw Object.assign(Error('MAIL_INBOX_ERROR'), { status: res.status });
    const data = await res.json();
    return (data.documents || []).map(parseDocFields).sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')));
  }

  async updateMailStatus(mailId, status, idToken) {
    return this._patchDoc(`portal_mail_inbox/${encodeURIComponent(mailId)}`, { status }, idToken);
  }

  async deleteMailItem(mailId, idToken) {
    return this._deleteDoc(`portal_mail_inbox/${encodeURIComponent(mailId)}`, idToken);
  }
}

export function normalizeMediaUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('data:image/')) return s;
  // Auto-convert Google Drive share links to direct image preview URLs
  const gd = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/.exec(s) || /drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/.exec(s);
  if (gd) return `https://lh3.googleusercontent.com/d/${gd[1]}=w1200`;
  return /^https?:\/\//i.test(s) ? s : '';
}

export function youtubeEmbedUrl(raw) {
  const s = String(raw || '').trim();
  const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/.exec(s);
  return m ? `https://www.youtube.com/embed/${m[1]}?autoplay=0&rel=0` : '';
}
