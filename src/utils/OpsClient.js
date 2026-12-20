/**
 * Times Travel CTV v6.8.1 — Thin Lazy-Only Client SDK & UI Contract for Khu lam viec (src/utils/OpsClient.js)
 * NEVER statically imported by CTV portal bundles (0 KB CTV isolation).
 */

export const OPS_UI_CONTRACT_VER = '1.0';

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
    const headers = { Authorization: `Bearer ${token}` };
    const init = { method, headers, credentials: 'omit', cache: 'no-store' };
    if (body !== null && method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await this.transport(url, init);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
        status: res.status,
        code: data?.error || data?.code || `HTTP_${res.status}`,
        payload: data
      });
    }
    return data;
  }

  // Config & Index
  getBootstrap() { return this._request('/api/ops-config', { method: 'POST', body: { action: 'bootstrap' } }); }
  rebuildOrderIndex(opts = {}) { return this._request('/api/ops-config', { method: 'POST', body: { action: 'rebuild_order_index', ...opts } }); }

  // Suppliers & Facilities (328 NCC)
  listSuppliers(filter = {}) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'list', ...filter } }); }
  seedHotelSuppliers(facilities = []) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'seed_facilities', facilities } }); }
  createSupplier(supplier) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'create', supplier } }); }
  updateSupplier(supplierCode, patch) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'update', supplierCode, patch } }); }
  resolveAmbiguousSync(entryId, supplierCode) { return this._request('/api/ops-suppliers', { method: 'POST', body: { action: 'resolve_ambiguous', entryId, supplierCode } }); }

  // Customers (no auto-merge by duplicate name)
  searchCustomers(q = '') { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'search', q } }); }
  createCustomer(customer) { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'create', customer } }); }
  updateCustomer(customerId, patch) { return this._request('/api/ops-customers', { method: 'POST', body: { action: 'update', customerId, patch } }); }

  // Orders & Items
  listOrders(filter = {}) { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'list', ...filter } }); }
  getOrderDetail(orderCode) { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'detail', orderCode } }); }
  createQuickOrder(payload) { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'create_quick', ...payload } }); }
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
  getUncAlerts() { return this._request('/api/ops-orders', { method: 'POST', body: { action: 'unc_alerts' } }); }

  // 2-Way Email Bridge (@timestravel.vn)
  previewBookingEmail({ orderCode, itemId, urgent = false, customNote = '' }) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'preview_booking_email', orderCode, itemId, urgent, customNote } });
  }
  sendItemEmail({ orderCode, itemId, to, cc, subject, bodyText, senderCompanyEmail }) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_item_email', orderCode, itemId, to, cc, subject, bodyText, senderCompanyEmail } });
  }
  sendCancelReplyAll({ orderCode, itemId, reason, senderCompanyEmail }) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'send_cancel_reply_all', orderCode, itemId, reason, senderCompanyEmail } });
  }
  syncSupplierReplies(opts = {}) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'sync_supplier_replies', ...opts } });
  }
  getEmailThread(orderCode, itemId) {
    return this._request('/api/ops-email', { method: 'POST', body: { action: 'get_thread', orderCode, itemId } });
  }

  // Private UNC Media Proxy
  uploadUncFile({ orderCode, itemId, fileName, mimeType, dataBase64 }) {
    return this._request('/api/ops-media', { method: 'POST', body: { action: 'upload_unc', orderCode, itemId, fileName, mimeType, dataBase64 } });
  }
  async fetchUncBlobUrl({ orderCode, fileId }) {
    const token = await this.getToken();
    if (!token) throw Object.assign(new Error('AUTH_REQUIRED'), { status: 401 });
    const url = `${this.baseUrl}/api/ops-media?orderCode=${encodeURIComponent(orderCode)}&fileId=${encodeURIComponent(fileId)}`;
    const res = await this.transport(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw Object.assign(new Error(`UNC_FETCH_${res.status}`), { status: res.status });
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }
}
