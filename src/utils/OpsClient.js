/**
 * Times Travel CTV v6.8.1 — Thin Lazy-Only Client SDK & UI Contract for Khu lam viec (src/utils/OpsClient.js)
 * NEVER statically imported by CTV portal bundles (0 KB CTV isolation).
 */

export const OPS_UI_CONTRACT_VER = '1.2';

export const OPS_UI_EVENTS = Object.freeze({
  COMMENTS_UPDATED: 'tt-ops-comments-updated',
  NOTIFICATIONS_SYNC: 'tt-ops-notifications-sync',
  PILOT_PERSONA_CHANGED: 'tt-ops-pilot-persona-changed'
});

const PILOT_PERSONA_STORAGE_KEY = 'tt_ops_pilot_persona';

export function getPilotPersona() {
  try {
    return String(globalThis?.sessionStorage?.getItem(PILOT_PERSONA_STORAGE_KEY) || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

export function setPilotPersona(persona = '') {
  const clean = String(persona || '').trim().toLowerCase();
  try {
    if (globalThis?.sessionStorage) {
      if (clean) globalThis.sessionStorage.setItem(PILOT_PERSONA_STORAGE_KEY, clean);
      else globalThis.sessionStorage.removeItem(PILOT_PERSONA_STORAGE_KEY);
    }
  } catch (_) {}
  try {
    if (globalThis?.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
      globalThis.window.dispatchEvent(new globalThis.window.CustomEvent(OPS_UI_EVENTS.PILOT_PERSONA_CHANGED, { detail: { persona: clean } }));
    }
  } catch (_) {}
  return clean;
}

export const OPS_STYLESHEET_URLS = Object.freeze([
  './assets/ops-workspace.css',
  './assets/ops-list-suppliers.css',
  './assets/ops-finance.css',
  './assets/ops-suppliers-commit.css'
]);

function normHotelMatchKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Resolve room-type options for a hotel supplier from live CATALOG first, falling back to supplier.roomTypeNames.
 */
export function resolveHotelRoomTypeOptions(supplier = {}, catalogHotels = []) {
  const sup = supplier && typeof supplier === 'object' ? supplier : {};
  const list = Array.isArray(catalogHotels)
    ? catalogHotels
    : (Array.isArray(globalThis?.window?.CATALOG?.hotels) ? globalThis.window.CATALOG.hotels : []);
  const supFacId = String(sup.facilityId || sup.hotelId || '').trim().toLowerCase();
  const supNameKey = normHotelMatchKey(sup.supplierName || sup.name || '');

  const seen = new Set();
  const options = [];
  const pushRoom = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push(clean);
  };

  let matchedCatalog = null;
  for (const h of list) {
    if (!h || typeof h !== 'object') continue;
    const hid = String(h.id || h.hotelId || '').trim().toLowerCase();
    const hNameKey = normHotelMatchKey(h.hotelName || h.name || '');
    if ((supFacId && hid && hid === supFacId) || (supNameKey && hNameKey && hNameKey === supNameKey)) {
      matchedCatalog = h;
      break;
    }
  }

  if (matchedCatalog) {
    const pushFromRooms = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const r of arr) {
        if (typeof r === 'string') pushRoom(r);
        else if (r && typeof r === 'object') pushRoom(r.roomName || r.name || r.roomType || r.label || '');
      }
    };
    pushFromRooms(matchedCatalog.roomTypes);
    pushFromRooms(matchedCatalog.rooms);
    if (Array.isArray(matchedCatalog.programs)) {
      for (const prog of matchedCatalog.programs) {
        pushFromRooms(prog?.rooms);
        pushFromRooms(prog?.roomRates);
      }
    }
  }

  if (Array.isArray(sup.roomTypeNames)) {
    for (const rn of sup.roomTypeNames) pushRoom(rn);
  }

  return {
    options,
    hasCatalogRooms: options.length > 0,
    matchedHotelId: matchedCatalog ? String(matchedCatalog.id || matchedCatalog.hotelId || '') : ''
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
    const headers = { Authorization: `Bearer ${token}` };
    const activePersona = getPilotPersona();
    if (activePersona) {
      headers['X-TT-Pilot-Persona'] = activePersona;
    }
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
  createQuickOrder(payload) {
    const idempotencyKey = (payload && payload.idempotencyKey)
      ? String(payload.idempotencyKey)
      : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return this._request('/api/ops-orders', { method: 'POST', body: { action: 'create_quick', ...payload, idempotencyKey } });
  }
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
  markOpsNotificationsRead(ids = []) { return this._request('/api/ops-comments', { method: 'POST', body: { action: 'mark_notifications_read', ids } }); }

  getFinanceHubSummary(filter = {}) { return this._request('/api/ops-vouchers', { method: 'POST', body: { action: 'finance_hub_summary', ...filter } }); }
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
}
