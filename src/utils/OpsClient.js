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

  // Config & Index + Go-Live 7 Gates (v6.8.2)
  getBootstrap() { return this._request('/api/ops-config', { method: 'POST', body: { action: 'bootstrap' } }); }
  rebuildOrderIndex(opts = {}) { return this._request('/api/ops-config', { method: 'POST', body: { action: 'rebuild_order_index', ...opts } }); }
  saveFinanceLiveConfig(financeLiveConfig) {
    return this._request('/api/ops-config', { method: 'POST', body: { action: 'save_finance_live_config', financeLiveConfig } });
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

  // Phase 2 (v6.8.2): Cash Vouchers (PT / PC / ADJ — PDF is 100% read-only)
  listVouchers(filter = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'list', ...filter } }); }
  createVoucher(voucher) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create', voucher } }); }
  createAdjustmentVoucher(adjustment) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'create_adjustment', adjustment } }); }
  getVoucherPdfData(voucherNo) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'get_pdf_data', voucherNo } }); }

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
}
