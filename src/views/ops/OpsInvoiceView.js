/**
 * Times Travel CTV v6.8.43 — VAT Invoice Hub, 2-Queue Split, Strict Vietnam MST Validation,
 * Payer Mismatch Warning, Input Invoice (HĐ đầu vào) Tracker, 2-Way VAT Comments,
 * 2-Tab Excel Export & NV006 Tax Accountant Isolation (src/views/ops/OpsInvoiceView.js)
 *  - 2 clean queues:
 *      * Queue 1: Có yêu cầu VAT (with Chờ xử lý | Đã xuất + Đủ thông tin | Thiếu thông tin)
 *      * Queue 2: TK Công ty chưa yêu cầu VAT (bookings with COMPANY_ACCOUNT receipt and no VAT request yet)
 *  - Strict Vietnam MST feedback: clearly separates Đã xác thực GDT vs Chưa xác thực GDT vs MST không hợp lệ
 *    (NEVER green check for 0000000000 or unverified manual entries)
 *  - Payer-vs-guest mismatch warning banner with "Đề xuất hoàn & thu lại đúng TK"
 *  - Optional Input Invoice (HĐ đầu vào) tracker inputs & 2-way VAT comment thread
 *  - "Xuất Excel VAT 2 tab" button calling opsClient.exportVatExcel2Tabs(...) with OpsXlsxBuilder / CSV fallback
 *  - Hard RBAC & NV006 Tax Isolation: hides forbidden financial metrics for accountant_tax; blocks NV007 Payment from issuing VAT
 *  - Zero Emoji Unicode, Zero external CDN, returns cleanup function.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const STATUS_META = Object.freeze({
  pending: { label: 'Chờ tiếp nhận', badgeCls: 'ops-status-waiting_supplier' },
  requested: { label: 'Chờ tiếp nhận', badgeCls: 'ops-status-waiting_supplier' },
  processing: { label: 'Đang xử lý', badgeCls: 'ops-status-draft_unsent' },
  returned: { label: 'Trả lại yêu cầu', badgeCls: 'ops-status-cancelled' },
  verified: { label: 'Đã xác minh', badgeCls: 'ops-status-draft_unsent' },
  issued: { label: 'Đã xuất VAT', badgeCls: 'ops-status-confirmed' },
  rejected: { label: 'Từ chối', badgeCls: 'ops-status-cancelled' },
  withdrawn: { label: 'Đã rút yêu cầu', badgeCls: 'ops-status-cancelled' }
});

function isCheckboxRbacSource(rbacSource) {
  const s = String(rbacSource || '').trim().toLowerCase();
  return s === 'phan_quyen_75col_a_bw' || s === 'phan_quyen_76col_a_bx' || s === 'phan_quyen_78col_a_bz';
}

const FAKE_MST_SEQUENCES = new Set([
  '0123456789',
  '1234567890',
  '9876543210',
  '0987654321'
]);

/**
 * Browser-safe mirror of functions/_lib/opsFinanceSchema.js validateVietnamTaxCodeStrict.
 * Rejects 0000000000 / repeated / sequential MSTs and enforces official Vietnam GDT checksum.
 */
export function validateVietnamTaxCodeStrictClient(rawMst) {
  const normalized = String(rawMst ?? '').trim().replace(/\s+/g, '');
  if (!normalized) {
    return { ok: false, normalized: '', errorCode: 'EMPTY_TAX_CODE', message: 'Vui lòng nhập Mã số thuế.' };
  }
  const m = /^(\d{10})(?:-(\d{3}))?$/.exec(normalized);
  if (!m) {
    return {
      ok: false,
      normalized,
      errorCode: 'INVALID_TAX_CODE_FORMAT',
      message: 'Mã số thuế phải gồm 10 chữ số (hoặc 10 số + gạch ngang + 3 số chi nhánh, VD: 0101234567-001).'
    };
  }
  const base10 = m[1];
  const branch3 = m[2] || '';
  if (/^(\d)\1{9}$/.test(base10) || FAKE_MST_SEQUENCES.has(base10)) {
    return {
      ok: false,
      normalized,
      errorCode: 'FAKE_TAX_CODE_REJECTED',
      message: 'Mã số thuế giả/trùng ký tự (như 0000000000) bị chặn cứng.'
    };
  }
  if (branch3 && branch3 === '000') {
    return {
      ok: false,
      normalized,
      errorCode: 'INVALID_TAX_BRANCH_CODE',
      message: 'Mã chi nhánh MST (-000) không hợp lệ.'
    };
  }
  const weights = [31, 29, 23, 19, 17, 13, 7, 5, 3];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(base10[i]) * weights[i];
  }
  const expectedDigit = 10 - (sum % 11);
  const actualDigit = Number(base10[9]);
  if (expectedDigit < 0 || expectedDigit > 9 || actualDigit !== expectedDigit) {
    return {
      ok: false,
      normalized,
      errorCode: 'INVALID_TAX_CODE_CHECKSUM',
      message: 'Mã số thuế sai chữ số kiểm tra theo chuẩn Tổng cục Thuế (GDT).'
    };
  }
  return {
    ok: true,
    normalized: branch3 ? `${base10}-${branch3}` : base10,
    base10,
    branch3,
    errorCode: '',
    message: ''
  };
}

function resolveClientAccountingSubrole(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax' || persona === 'accountant_payment') return persona;
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (
    actor.isTaxAccountant === true
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || staffId === 'NV006'
    || perms.ops_vat_only === true
    || perms.col_BK === true
  ) {
    return 'accountant_tax';
  }
  if (
    actor.isPaymentAccountant === true
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || (
      (actor.canManagePaymentUnc === true || perms.canManagePaymentUnc === true)
      && actor.canCreatePaymentVoucher !== true
      && actor.canCreateReceiptVoucher !== true
      && actor.canReconcileBank !== true
    )
  ) {
    return 'accountant_payment';
  }
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'accountant_general'
    || staffId === 'NV005'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

function createInvIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  if (kind === 'search') {
    addPath('M14.5 14.5L17.5 17.5');
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
  } else if (kind === 'filter') {
    addPath('M3 5h14M5 10h10M8 15h4');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'download') {
    addPath('M10 3.5v9M6.5 9.5L10 13l3.5-3.5M4 15.5h12');
  } else if (kind === 'alert') {
    addPath('M10 3.2L17.2 16H2.8L10 3.2z');
    addPath('M10 8v3.6M10 14.2h.01');
  }
  return svg;
}

function isInvoiceMissingInfo(req = {}) {
  const missingFields = [];
  if (!String(req.taxCode || '').trim()) missingFields.push('MST');
  if (!String(req.companyName || '').trim()) missingFields.push('tên công ty');
  if (!String(req.companyAddress || '').trim()) missingFields.push('địa chỉ');
  if (!String(req.buyerEmail || '').trim()) missingFields.push('email nhận hóa đơn');
  return missingFields;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateVi(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return String(raw || '—');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function normalizeStatus(raw) {
  const s = String(raw || 'requested').trim().toLowerCase();
  if (STATUS_META[s]) return s;
  return 'requested';
}

export function isInvoiceAccountant(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveClientAccountingSubrole(actor);
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  // Hard block Sales, Payment Accountant, Manager, Operator, Product, CTV
  if (
    subrole === 'accountant_payment'
    || role === 'sales'
    || role === 'manager'
    || role === 'ops_manager'
    || role === 'operator'
    || role === 'ops_operator'
    || role === 'product'
    || role === 'ops_product'
    || role === 'ctv'
    || actor.isSales === true
    || actor.isCtv === true
  ) {
    return false;
  }
  // T23-M08: Check explicit Pilot Persona VAT test flag BEFORE read-only persona guard
  if (actor.canPilotTestVatIssue === true) {
    return true;
  }
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return false;
  if (actor.isSuperAdmin === true || role === 'super_admin') return true;
  if (subrole === 'accountant_tax' || subrole === 'accountant_general') return true;
  if (typeof actor.canIssueVat === 'boolean') return actor.canIssueVat;
  if (typeof actor.canMutateFinanceVouchers === 'boolean') return actor.canMutateFinanceVouchers;
  if (actor.isStrictAccountant === true) return true;
  return role === 'accountant' || role === 'ops_accountant';
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function escapeCsvCell(raw) {
  const s = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const safe = /^\s*[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

function triggerCsvFallbackDownload(sheets = [], fileName = 'TimesTravel_VAT_2Tabs.csv') {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const lines = [];
  for (const s of sheets) {
    lines.push(escapeCsvCell(`=== ${s.name || 'SHEET'} ===`));
    const cols = Array.isArray(s.columns) ? s.columns : [];
    lines.push(cols.map((c) => escapeCsvCell(c.header || c.key)).join(','));
    for (const r of (Array.isArray(s.rows) ? s.rows : [])) {
      lines.push(cols.map((c) => escapeCsvCell(r?.[c.key] ?? '')).join(','));
    }
    lines.push('');
  }
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.replace(/\.xlsx$/i, '.csv');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 4000);
  return true;
}

/**
 * Render the Invoice Requests & MST Lookup view.
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @param {object} params
 * @returns {Function} cleanup function
 */
export async function renderOpsInvoiceView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootEl = doc.getElementById('tt-ops-root') || doc.body;
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const accountingSubrole = resolveClientAccountingSubrole(actor);
  const isTaxAccountant = accountingSubrole === 'accountant_tax';
  const isPaymentAccountant = accountingSubrole === 'accountant_payment';
  const isAccountant = isInvoiceAccountant(actor);
  const embeddedInReconcile = params?.embeddedInReconcile === true;

  let destroyed = false;
  let activeModalBackdrop = null;

  let requests = [];
  let unrequestedCompanyQueue = [];
  let orders = [];
  let savedCompanies = [];
  let loading = true;
  let loadError = '';
  let busy = false;
  let exportingExcel = false;
  let formConflictState = null; // { code, message }
  const openCommentOrderCodes = new Set();
  const commentDraftByOrder = new Map();

  // Top-level 2-Queue state: 'REQUESTED' (Có yêu cầu VAT) | 'UNREQUESTED_COMPANY' (TK Công ty chưa yêu cầu VAT)
  let queueTab = params?.queueTab === 'UNREQUESTED_COMPANY' ? 'UNREQUESTED_COMPANY' : 'REQUESTED';
  // Sub-tabs within Queue 1 (Mẫu 4: Chờ xử lý | Đã xuất)
  let mainTab = 'PENDING'; // 'PENDING' | 'ISSUED'
  let subFilter = 'ALL'; // 'ALL' | 'READY' | 'MISSING' | 'REJECTED'
  let filterOpen = false;
  let formExpanded = Boolean(params.orderCode);
  let searchQuery = '';
  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  // Form state
  const formState = {
    orderCode: String(params.orderCode || '').trim().toUpperCase(),
    taxCode: '',
    companyName: '',
    companyAddress: '',
    buyerEmail: '',
    requestedInvoiceAmount: '',
    invoiceContent: '',
    note: '',
    inputInvoiceNumber: '',
    inputInvoiceSymbol: '',
    inputInvoiceAmount: '',
    inputInvoiceSupplierName: '',
    inputInvoiceReceivedAt: '',
    verificationStatus: '', // '' | 'verified_gdt' | 'unverified_manual' | 'failed'
    lookupStatus: '', // '' | 'found' | 'manual' | 'loading' | 'failed'
    lookupMessage: ''
  };

  function getOrderTotalReceivable(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return 0;
    const ord = orders.find((o) => String(o?.orderCode || '').trim().toUpperCase() === clean);
    if (ord && Number.isFinite(Number(ord.totalReceivable))) {
      return Math.max(0, Math.round(Number(ord.totalReceivable)));
    }
    const existing = findExistingVatForOrder(clean);
    if (existing && Number.isFinite(Number(existing.totalReceivable))) {
      return Math.max(0, Math.round(Number(existing.totalReceivable)));
    }
    const unreq = unrequestedCompanyQueue.find((u) => String(u?.orderCode || '').trim().toUpperCase() === clean);
    if (unreq && Number.isFinite(Number(unreq.totalReceivable))) {
      return Math.max(0, Math.round(Number(unreq.totalReceivable)));
    }
    return 0;
  }

  function findExistingVatForOrder(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return null;
    const vatId = `VAT-${clean}`;
    return requests.find((r) => (
      String(r?.requestId || r?.id || '').trim().toUpperCase() === vatId
      || String(r?.orderCode || '').trim().toUpperCase() === clean
    )) || null;
  }

  function hydrateFormFromOrderVat(code) {
    const existing = findExistingVatForOrder(code);
    const totalRec = getOrderTotalReceivable(code);
    if (!existing) {
      formState.requestedInvoiceAmount = totalRec > 0 ? String(totalRec) : '';
      return;
    }
    formState.taxCode = String(existing.taxCode || '').trim();
    formState.companyName = String(existing.companyName || '').trim();
    formState.companyAddress = String(existing.companyAddress || '').trim();
    formState.buyerEmail = String(existing.buyerEmail || '').trim();
    const amt = Number(existing.requestedInvoiceAmount ?? existing.totalAmount ?? existing.totalReceivable ?? totalRec);
    formState.requestedInvoiceAmount = Number.isFinite(amt) && amt > 0 ? String(Math.round(amt)) : (totalRec > 0 ? String(totalRec) : '');
    formState.invoiceContent = String(existing.invoiceContent || '').trim();
    formState.note = String(existing.note || '').trim();
    formState.inputInvoiceNumber = String(existing.inputInvoiceNumber || '').trim();
    formState.inputInvoiceSymbol = String(existing.inputInvoiceSymbol || '').trim();
    formState.inputInvoiceAmount = existing.inputInvoiceAmount != null ? String(existing.inputInvoiceAmount) : '';
    formState.inputInvoiceSupplierName = String(existing.inputInvoiceSupplierName || '').trim();
    formState.inputInvoiceReceivedAt = String(existing.inputInvoiceReceivedAt || '').slice(0, 10);
    formState.verificationStatus = String(existing.verificationStatus || 'unverified_manual').trim();
  }

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onGlobalKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onGlobalKeyDown);

  function cleanup() {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onGlobalKeyDown);
  }

  hostEl.innerHTML = '';
  const container = el(
    doc,
    'div',
    embeddedInReconcile ? 'ops-fin-view ops-invoice-view is-embedded-in-reconcile' : 'ops-fin-view ops-invoice-view'
  );
  container.style.display = 'flex';
  container.style.flexDirection = 'column';
  container.style.gap = embeddedInReconcile ? '10px' : '14px';
  if (accountingSubrole) {
    container.setAttribute('data-accounting-subrole', accountingSubrole);
  }
  if (embeddedInReconcile) {
    container.setAttribute('data-embedded-in-reconcile', 'true');
    container.style.margin = '0';
    container.style.padding = '0';
  }
  hostEl.appendChild(container);

  function collectSavedCompanies(reqList = [], extraList = []) {
    const map = new Map();
    const pushCompany = (c) => {
      if (!c || typeof c !== 'object') return;
      // Only include verified_gdt companies or explicitly saved verified companies (skip fake/unverified)
      if (c.verificationStatus && c.verificationStatus !== 'verified_gdt' && c.verifiedGdt !== true) return;
      const taxCode = String(c.taxCode || c.mst || '').trim();
      const companyName = String(c.companyName || c.name || '').trim();
      if (!taxCode || !companyName) return;
      if (!validateVietnamTaxCodeStrictClient(taxCode).ok) return;
      const key = taxCode.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          taxCode,
          companyName,
          companyAddress: String(c.companyAddress || c.address || '').trim(),
          buyerEmail: String(c.buyerEmail || c.email || '').trim(),
          verificationStatus: 'verified_gdt'
        });
      }
    };
    for (const c of extraList) pushCompany(c);
    for (const r of reqList) {
      if (r?.verificationStatus === 'verified_gdt' || r?.verifiedGdt === true) {
        pushCompany(r);
      }
    }
    return Array.from(map.values());
  }

  async function loadCustomerCompaniesForOrder(orderCode) {
    const ord = orders.find((o) => o.orderCode === orderCode);
    if (!ord || !ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    const query = ord.guestPhone || ord.guestRepName || '';
    if (!query) return;
    try {
      const res = await ctx.client.searchCustomers(query);
      if (destroyed) return;
      const custs = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      const extras = [];
      for (const c of custs) {
        if (Array.isArray(c?.savedInvoiceCompanies)) {
          extras.push(...c.savedInvoiceCompanies);
        }
      }
      if (extras.length) {
        savedCompanies = collectSavedCompanies(requests, [...extras, ...savedCompanies]);
        render();
      }
    } catch {}
  }

  async function loadAllData() {
    if (!ctx.client) return;
    loading = true;
    loadError = '';
    render();
    try {
      const hasVatQueuesApi = typeof ctx.client.listVatQueues === 'function';
      const [queueRes, invRes, ordRes] = await Promise.all([
        hasVatQueuesApi ? ctx.client.listVatQueues({}).catch(() => null) : Promise.resolve(null),
        typeof ctx.client.listInvoiceRequests === 'function'
          ? ctx.client.listInvoiceRequests({}).catch(() => null)
          : Promise.resolve(null),
        typeof ctx.client.listOrders === 'function'
          ? ctx.client.listOrders({}).catch(() => ({ orders: [] }))
          : Promise.resolve({ orders: [] })
      ]);
      if (destroyed) return;

      if (queueRes && Array.isArray(queueRes.requestedQueue)) {
        requests = queueRes.requestedQueue;
        unrequestedCompanyQueue = Array.isArray(queueRes.companyBankUnrequestedQueue)
          ? queueRes.companyBankUnrequestedQueue
          : [];
      } else if (invRes) {
        requests = Array.isArray(invRes?.requests)
          ? invRes.requests
          : (Array.isArray(invRes?.items) ? invRes.items : (Array.isArray(invRes?.invoices) ? invRes.invoices : []));
        unrequestedCompanyQueue = [];
      } else {
        throw new Error('Không thể tải danh sách yêu cầu hóa đơn');
      }

      orders = Array.isArray(ordRes?.orders)
        ? ordRes.orders
        : (Array.isArray(ordRes?.items) ? ordRes.items : []);

      const extraSaved = Array.isArray(invRes?.savedCompanies) ? invRes.savedCompanies : [];
      savedCompanies = collectSavedCompanies(requests, extraSaved);
      if (formState.orderCode && !formState.taxCode && !formState.companyName) {
        hydrateFormFromOrderVat(formState.orderCode);
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Không thể tải danh sách yêu cầu hóa đơn';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  async function handleExportVatExcel2Tabs() {
    if (exportingExcel) return;
    exportingExcel = true;
    render();
    try {
      let payload = null;
      if (ctx.client && typeof ctx.client.exportVatExcel2Tabs === 'function') {
        payload = await ctx.client.exportVatExcel2Tabs({});
      }
      if (destroyed) return;

      const sheets = Array.isArray(payload?.sheets) && payload.sheets.length === 2
        ? payload.sheets
        : [
          payload?.tab1 || {
            name: 'DANH SÁCH BOOKING',
            columns: [
              { key: 'stt', header: 'STT', type: 'number', width: 6 },
              { key: 'orderCode', header: 'Mã booking', type: 'string', width: 18 },
              { key: 'bookedDate', header: 'Ngày tạo', type: 'date', width: 14 },
              { key: 'checkIn', header: 'Check-in', type: 'date', width: 14 },
              { key: 'checkOut', header: 'Check-out', type: 'date', width: 14 },
              { key: 'serviceSummary', header: 'Dịch vụ / NCC', type: 'string', width: 30 },
              { key: 'guestRepName', header: 'Khách đại diện', type: 'string', width: 22 },
              { key: 'buyerName', header: 'Đơn vị mua hàng', type: 'string', width: 26 },
              { key: 'taxCode', header: 'MST', type: 'string', width: 16 },
              { key: 'totalReceivable', header: 'Tổng thu', type: 'number', width: 16 },
              { key: 'vatStatusLabel', header: 'Trạng thái VAT', type: 'string', width: 18 },
              { key: 'invoiceNumber', header: 'Số hóa đơn', type: 'string', width: 16 },
              { key: 'payerAlert', header: 'Cảnh báo người CK', type: 'string', width: 24 },
              { key: 'salesName', header: 'Nhân viên phụ trách', type: 'string', width: 20 }
            ],
            rows: [...requests, ...unrequestedCompanyQueue].map((r, idx) => ({
              stt: idx + 1,
              orderCode: r.orderCode || '',
              bookedDate: r.bookedDate || '',
              checkIn: r.checkIn || '',
              checkOut: r.checkOut || '',
              serviceSummary: r.serviceSummary || '',
              guestRepName: r.guestRepName || '',
              buyerName: r.companyName || r.guestRepName || '',
              taxCode: r.taxCode || '',
              totalReceivable: Math.max(0, Math.round(Number(r.totalReceivable) || 0)),
              vatStatusLabel: STATUS_META[normalizeStatus(r.status)]?.label || 'Chưa yêu cầu VAT',
              invoiceNumber: r.invoiceNumber || '',
              payerAlert: r.payerMismatchWarning ? (r.payerMismatchReason || 'Cảnh báo lệch người CK') : '',
              salesName: r.salesName || ''
            }))
          },
          payload?.tab2 || {
            name: 'CHI TIẾT XUẤT HÓA ĐƠN',
            columns: [
              { key: 'stt', header: 'STT', type: 'number', width: 6 },
              { key: 'orderCode', header: 'Mã booking', type: 'string', width: 18 },
              { key: 'companyName', header: 'Tên công ty xuất HĐ', type: 'string', width: 28 },
              { key: 'taxCode', header: 'MST', type: 'string', width: 16 },
              { key: 'companyAddress', header: 'Địa chỉ hóa đơn', type: 'string', width: 32 },
              { key: 'receiverEmail', header: 'Email nhận HĐĐT', type: 'string', width: 24 },
              { key: 'invoiceContent', header: 'Nội dung xuất hóa đơn', type: 'string', width: 32 },
              { key: 'amountPreTax', header: 'Tiền trước thuế', type: 'number', width: 16 },
              { key: 'vatRatePct', header: 'Thuế suất (%)', type: 'number', width: 12 },
              { key: 'vatAmount', header: 'Tiền thuế VAT', type: 'number', width: 16 },
              { key: 'totalAmount', header: 'Tổng cộng thanh toán', type: 'number', width: 18 },
              { key: 'invoiceSymbol', header: 'Ký hiệu HĐ', type: 'string', width: 14 },
              { key: 'invoiceNumber', header: 'Số hóa đơn', type: 'string', width: 16 }
            ],
            rows: requests.filter((r) => normalizeStatus(r.status) !== 'rejected').map((r, idx) => {
              const totalAmt = Math.max(0, Math.round(Number(r.totalAmount ?? r.totalReceivable) || 0));
              const rate = Number.isFinite(Number(r.vatRateApplied)) ? Number(r.vatRateApplied) : 8;
              const preTax = rate > 0 ? Math.round(totalAmt / (1 + rate / 100)) : totalAmt;
              return {
                stt: idx + 1,
                orderCode: r.orderCode || '',
                companyName: r.companyName || '',
                taxCode: r.taxCode || '',
                companyAddress: r.companyAddress || '',
                receiverEmail: r.buyerEmail || '',
                invoiceContent: r.invoiceContent || r.note || 'Dịch vụ du lịch',
                amountPreTax: preTax,
                vatRatePct: rate,
                vatAmount: Math.max(0, totalAmt - preTax),
                totalAmount: totalAmt,
                invoiceSymbol: r.invoiceSymbol || '',
                invoiceNumber: r.invoiceNumber || ''
              };
            })
          }
        ];

      const fileName = payload?.fileName || `TimesTravel_VAT_2Tabs_${todayIso()}.xlsx`;
      let downloaded = false;
      try {
        const { buildOpsWorkbookXlsx, triggerXlsxDownload } = await import('../../utils/OpsXlsxBuilder.js');
        const bytes = buildOpsWorkbookXlsx({ sheets });
        downloaded = triggerXlsxDownload(bytes, fileName);
      } catch {
        downloaded = triggerCsvFallbackDownload(sheets, fileName);
      }
      if (downloaded) {
        toast(`Đã xuất tệp Excel VAT 2 tab (${fileName}).`, 'success');
      } else {
        toast('Đã chuẩn bị dữ liệu xuất Excel VAT 2 tab.', 'info');
      }
    } catch (err) {
      if (!destroyed) {
        toast(`Không thể xuất Excel VAT 2 tab: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      }
    } finally {
      exportingExcel = false;
      if (!destroyed) render();
    }
  }

  async function handleSubmitVatComment(req, draftText) {
    const clean = String(draftText || '').trim();
    if (!clean || busy) return;
    const reqId = req.requestId || req.reqId || req.id || `VAT-${req.orderCode}`;
    busy = true;
    render();
    try {
      let res = null;
      if (ctx.client && typeof ctx.client.addVatComment === 'function') {
        res = await ctx.client.addVatComment({ requestId: reqId, orderCode: req.orderCode, text: clean });
      } else if (ctx.client && typeof ctx.client._request === 'function') {
        res = await ctx.client._request('/api/ops-invoices', {
          method: 'POST',
          body: { action: 'add_comment', requestId: reqId, orderCode: req.orderCode, text: clean }
        });
      }
      if (destroyed) return;
      if (res && Array.isArray(res.comments)) {
        req.comments = res.comments;
      } else {
        req.comments = [
          ...(Array.isArray(req.comments) ? req.comments : []),
          {
            commentId: `local_${Date.now()}`,
            text: clean,
            authorName: actor.name || actor.email || 'Nhân sự',
            authorEmail: actor.email || '',
            createdAt: new Date().toISOString()
          }
        ];
      }
      commentDraftByOrder.set(req.orderCode, '');
      toast(`Đã gửi trao đổi VAT cho đơn ${req.orderCode}.`, 'success');
    } catch (err) {
      if (!destroyed) {
        toast(`Không thể gửi trao đổi VAT: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      }
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  function openAccountantActionModal(req, mode) {
    closeModal();
    const isIssue = mode === 'issued';
    const reqId = req.requestId || req.reqId || req.id;

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-invoice-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', isIssue ? 'Cập nhật số hóa đơn' : 'Từ chối yêu cầu hóa đơn');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(
      doc,
      'h3',
      'ops-modal-title',
      isIssue ? `Cập nhật số hóa đơn · ${req.orderCode}` : `Từ chối yêu cầu hóa đơn · ${req.orderCode}`
    ));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const metaAlert = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      `${req.companyName || 'Công ty'} · MST: ${req.taxCode || '—'}${req.buyerEmail ? ` · ${req.buyerEmail}` : ''}`
    );
    metaAlert.style.marginBottom = '0';

    const form = el(doc, 'form', 'ops-form-stack');
    let invSymInput = null;
    let invNoInput = null;
    let dateInput = null;
    let vatInput = null;
    let totalAmtInput = null;
    let inInvNoInput = null;
    let inInvSymInput = null;
    let inInvAmtInput = null;
    let inInvSupInput = null;
    let inInvDateInput = null;

    if (isIssue) {
      const g1 = el(doc, 'div', 'ops-grid-2');

      const fSym = el(doc, 'label', 'ops-field');
      fSym.appendChild(el(doc, 'span', 'ops-label', 'Ký hiệu hóa đơn'));
      invSymInput = doc.createElement('input');
      invSymInput.type = 'text';
      invSymInput.className = 'ops-input';
      invSymInput.value = String(req.invoiceSymbol || '');
      invSymInput.placeholder = 'VD: 1C26TTT';
      fSym.appendChild(invSymInput);

      const fNo = el(doc, 'label', 'ops-field');
      fNo.appendChild(el(doc, 'span', 'ops-label', 'Số hóa đơn VAT *'));
      invNoInput = doc.createElement('input');
      invNoInput.type = 'text';
      invNoInput.className = 'ops-input';
      invNoInput.value = String(req.invoiceNumber || '');
      invNoInput.placeholder = 'VD: 00001248';
      fNo.appendChild(invNoInput);

      g1.append(fSym, fNo);
      form.appendChild(g1);

      const g2 = el(doc, 'div', 'ops-grid-2');

      const fDate = el(doc, 'label', 'ops-field');
      fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày phát hành'));
      dateInput = doc.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'ops-input';
      dateInput.value = req.issuedDate ? String(req.issuedDate).slice(0, 10) : todayIso();
      fDate.appendChild(dateInput);

      const fVat = el(doc, 'label', 'ops-field');
      fVat.appendChild(el(doc, 'span', 'ops-label', 'Thuế suất VAT áp dụng (%)'));
      vatInput = doc.createElement('input');
      vatInput.type = 'number';
      vatInput.step = '0.5';
      vatInput.min = '0';
      vatInput.max = '30';
      vatInput.className = 'ops-input';
      const defaultVat = req.vatRateApplied ?? (Number(ctx?.bootstrap?.config?.financeLiveConfig?.vatRate || 0) * 100);
      vatInput.value = Number.isFinite(Number(defaultVat)) && Number(defaultVat) > 0 ? String(defaultVat) : '8';
      fVat.appendChild(vatInput);

      g2.append(fDate, fVat);
      form.appendChild(g2);

      const fAmt = el(doc, 'label', 'ops-field');
      fAmt.appendChild(el(doc, 'span', 'ops-label', `Giá trị hóa đơn VAT (Tổng thu đơn: ${formatVnd(req.totalReceivable || 0)})`));
      totalAmtInput = doc.createElement('input');
      totalAmtInput.type = 'number';
      totalAmtInput.min = '0';
      totalAmtInput.step = '1000';
      totalAmtInput.className = 'ops-input';
      totalAmtInput.value = String(Math.max(0, Math.round(Number(req.requestedInvoiceAmount ?? req.totalAmount ?? req.totalReceivable) || 0)));
      fAmt.appendChild(totalAmtInput);
      form.appendChild(fAmt);

      // Optional Input Invoice (HĐ đầu vào) tracker inputs
      const inputInvBox = el(doc, 'div', 'ops-card');
      inputInvBox.style.padding = '10px';
      inputInvBox.style.margin = '0';
      inputInvBox.setAttribute('data-input-invoice-section', 'true');
      inputInvBox.appendChild(el(doc, 'div', 'ops-label', 'Theo dõi Hóa đơn đầu vào (tùy chọn)'));

      const gIn1 = el(doc, 'div', 'ops-grid-2');
      const fInSym = el(doc, 'label', 'ops-field');
      fInSym.appendChild(el(doc, 'span', 'ops-help', 'Ký hiệu HĐ đầu vào'));
      inInvSymInput = doc.createElement('input');
      inInvSymInput.type = 'text';
      inInvSymInput.className = 'ops-input';
      inInvSymInput.value = String(req.inputInvoiceSymbol || '');
      inInvSymInput.placeholder = 'VD: 1C26NCC';
      fInSym.appendChild(inInvSymInput);

      const fInNo = el(doc, 'label', 'ops-field');
      fInNo.appendChild(el(doc, 'span', 'ops-help', 'Số HĐ đầu vào'));
      inInvNoInput = doc.createElement('input');
      inInvNoInput.type = 'text';
      inInvNoInput.className = 'ops-input';
      inInvNoInput.value = String(req.inputInvoiceNumber || '');
      inInvNoInput.placeholder = 'VD: 00004567';
      fInNo.appendChild(inInvNoInput);
      gIn1.append(fInSym, fInNo);

      const gIn2 = el(doc, 'div', 'ops-grid-2');
      const fInAmt = el(doc, 'label', 'ops-field');
      fInAmt.appendChild(el(doc, 'span', 'ops-help', 'Số tiền HĐ đầu vào'));
      inInvAmtInput = doc.createElement('input');
      inInvAmtInput.type = 'number';
      inInvAmtInput.min = '0';
      inInvAmtInput.className = 'ops-input';
      inInvAmtInput.value = req.inputInvoiceAmount != null ? String(req.inputInvoiceAmount) : '';
      fInAmt.appendChild(inInvAmtInput);

      const fInDate = el(doc, 'label', 'ops-field');
      fInDate.appendChild(el(doc, 'span', 'ops-help', 'Ngày nhận HĐ đầu vào'));
      inInvDateInput = doc.createElement('input');
      inInvDateInput.type = 'date';
      inInvDateInput.className = 'ops-input';
      inInvDateInput.value = req.inputInvoiceReceivedAt ? String(req.inputInvoiceReceivedAt).slice(0, 10) : '';
      fInDate.appendChild(inInvDateInput);
      gIn2.append(fInAmt, fInDate);

      const fInSup = el(doc, 'label', 'ops-field');
      fInSup.appendChild(el(doc, 'span', 'ops-help', 'NCC xuất HĐ đầu vào'));
      inInvSupInput = doc.createElement('input');
      inInvSupInput.type = 'text';
      inInvSupInput.className = 'ops-input';
      inInvSupInput.value = String(req.inputInvoiceSupplierName || '');
      inInvSupInput.placeholder = 'Tên khách sạn / đối tác xuất hóa đơn đầu vào';
      fInSup.appendChild(inInvSupInput);

      inputInvBox.append(gIn1, gIn2, fInSup);
      form.appendChild(inputInvBox);
    }

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', isIssue ? 'Ghi chú phát hành (tùy chọn)' : 'Lý do từ chối (bắt buộc) *'));
    const noteInput = doc.createElement('textarea');
    noteInput.className = 'ops-textarea';
    noteInput.rows = 3;
    noteInput.value = String(req.note || '');
    noteInput.placeholder = isIssue ? 'Link tra cứu hóa đơn hoặc ghi chú kế toán...' : 'VD: Sai mã số thuế / Công ty đã ngừng hoạt động...';
    fNote.appendChild(noteInput);
    form.appendChild(fNote);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', isIssue ? 'ops-btn ops-btn-primary ops-btn-sm' : 'ops-btn ops-btn-danger-soft ops-btn-sm', isIssue ? 'Lưu số hóa đơn' : 'Xác nhận từ chối');
    saveBtn.type = 'submit';
    btnRow.append(cancelBtn, saveBtn);
    form.appendChild(btnRow);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;

      if (isIssue) {
        const invoiceNumber = invNoInput.value.trim();
        if (!invoiceNumber || /^[0\-\s._/]+$/.test(invoiceNumber)) {
          errBox.textContent = 'Vui lòng nhập số hóa đơn VAT thật (không bỏ trống hoặc nhập toàn số 0).';
          errBox.hidden = false;
          return;
        }
        saveBtn.disabled = true;
        try {
          const payload = {
            status: 'issued',
            invoiceSymbol: invSymInput.value.trim(),
            invoiceNumber,
            issuedDate: dateInput.value || todayIso(),
            vatRateApplied: Number(vatInput.value) || 0,
            totalAmount: Number(totalAmtInput.value) || 0,
            inputInvoiceSymbol: inInvSymInput.value.trim(),
            inputInvoiceNumber: inInvNoInput.value.trim(),
            inputInvoiceAmount: inInvAmtInput.value !== '' ? Number(inInvAmtInput.value) : null,
            inputInvoiceSupplierName: inInvSupInput.value.trim(),
            inputInvoiceReceivedAt: inInvDateInput.value || '',
            note: noteInput.value.trim()
          };
          await ctx.client.verifyOrIssueInvoice(reqId, payload);
          toast(`Đã cập nhật số hóa đơn ${invoiceNumber} cho đơn ${req.orderCode}.`, 'success');
          closeModal();
          await loadAllData();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể cập nhật hóa đơn.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      } else {
        const note = noteInput.value.trim();
        if (note.length < 3) {
          errBox.textContent = 'Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự).';
          errBox.hidden = false;
          return;
        }
        saveBtn.disabled = true;
        try {
          await ctx.client.verifyOrIssueInvoice(reqId, {
            status: 'rejected',
            note
          });
          toast(`Đã từ chối yêu cầu hóa đơn của đơn ${req.orderCode}.`, 'warn');
          closeModal();
          await loadAllData();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể từ chối yêu cầu.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    modal.append(head, metaAlert, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  async function handleQuickVerify(req) {
    if (busy) return;
    const reqId = req.requestId || req.reqId || req.id;
    busy = true;
    render();
    try {
      await ctx.client.verifyOrIssueInvoice(reqId, { status: 'verified' });
      toast(`Đã xác minh thông tin hóa đơn cho đơn ${req.orderCode}.`, 'success');
      await loadAllData();
    } catch (err) {
      toast(`Không thể xác minh: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  async function handleAcceptProcessing(req) {
    if (busy || !isAccountant) return;
    const reqId = req.requestId || req.reqId || req.id || `VAT-${req.orderCode}`;
    const expectedLockVersion = Math.max(0, Math.floor(Number(req.lockVersion) || 0));
    busy = true;
    render();
    try {
      if (typeof ctx.client?.acceptVatInvoice === 'function') {
        await ctx.client.acceptVatInvoice(reqId, { orderCode: req.orderCode, expectedLockVersion });
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-invoices', {
          method: 'POST',
          body: { action: 'accept_invoice_request', reqId, requestId: reqId, orderCode: req.orderCode, expectedLockVersion }
        });
      } else {
        throw new Error('Trình khách chưa hỗ trợ tiếp nhận xử lý VAT.');
      }
      toast(`Đã tiếp nhận xử lý VAT cho đơn ${req.orderCode}. Form yêu cầu của Sales đã được khóa chỉnh sửa.`, 'success');
      await loadAllData();
    } catch (err) {
      toast(`Không thể tiếp nhận xử lý VAT: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  function openReturnRequestModal(req) {
    if (!isAccountant) return;
    closeModal();
    const reqId = req.requestId || req.reqId || req.id || `VAT-${req.orderCode}`;
    const expectedLockVersion = Math.max(0, Math.floor(Number(req.lockVersion) || 0));

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-invoice-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-vat-return-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Trả lại yêu cầu VAT · ${req.orderCode}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const hint = el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      `Trả lại yêu cầu VAT-${req.orderCode} sẽ mở khóa form để Sales bổ sung/chỉnh sửa lại thông tin xuất hóa đơn.`
    );

    const form = el(doc, 'form', 'ops-form-stack');
    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do trả lại yêu cầu (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    reasonInput.setAttribute('data-field', 'returnReason');
    reasonInput.placeholder = 'VD: Thiếu email nhận HĐĐT hoặc cần kiểm tra lại địa chỉ công ty...';
    fReason.appendChild(reasonInput);
    form.appendChild(fReason);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    form.appendChild(errBox);

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận trả lại yêu cầu');
    confirmBtn.type = 'submit';
    confirmBtn.setAttribute('data-action', 'confirm-return-vat');
    btnRow.append(cancelBtn, confirmBtn);
    form.appendChild(btnRow);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const reason = reasonInput.value.trim();
      if (reason.length < 3) {
        errBox.textContent = 'Vui lòng nhập lý do trả lại yêu cầu (tối thiểu 3 ký tự).';
        errBox.hidden = false;
        return;
      }
      confirmBtn.disabled = true;
      try {
        if (typeof ctx.client?.returnVatInvoice === 'function') {
          await ctx.client.returnVatInvoice(reqId, { orderCode: req.orderCode, reason, expectedLockVersion });
        } else if (typeof ctx.client?._request === 'function') {
          await ctx.client._request('/api/ops-invoices', {
            method: 'POST',
            body: { action: 'return_invoice_request', reqId, requestId: reqId, orderCode: req.orderCode, reason, expectedLockVersion }
          });
        } else {
          throw new Error('Trình khách chưa hỗ trợ trả lại yêu cầu VAT.');
        }
        toast(`Đã trả lại yêu cầu VAT-${req.orderCode} để Sales chỉnh sửa.`, 'info');
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể trả lại yêu cầu hóa đơn VAT.';
        errBox.hidden = false;
        confirmBtn.disabled = false;
      }
    });

    modal.append(head, hint, form);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    rootEl.appendChild(backdrop);
  }

  function buildPayerMismatchBanner(item) {
    if (!item || item.payerMismatchWarning !== true) return null;
    const banner = el(doc, 'div', 'ops-alert ops-alert-amber');
    banner.setAttribute('data-payer-mismatch', 'true');
    banner.style.marginBottom = '6px';
    banner.style.display = 'flex';
    banner.style.flexDirection = 'column';
    banner.style.gap = '2px';
    const titleLine = el(
      doc,
      'strong',
      '',
      `Cảnh báo lệch người chuyển khoản${item.payerName ? `: ${item.payerName}` : ''}`
    );
    const reasonText = item.payerMismatchReason
      || 'Người chuyển khoản khác tên khách đại diện / đơn vị xuất hóa đơn.';
    const recNote = el(
      doc,
      'span',
      '',
      `${reasonText} · Đề xuất hoàn & thu lại đúng TK.`
    );
    banner.append(titleLine, recNote);
    return banner;
  }

  function buildDueBadge(item) {
    if (!item) return null;
    if (item.overdue === true) {
      const b = el(doc, 'span', 'ops-fin-pill-tag is-peach', item.dueLabel || 'Quá hạn xuất HĐ');
      b.setAttribute('data-vat-due', 'overdue');
      return b;
    }
    if (item.dueSoon === true) {
      const b = el(doc, 'span', 'ops-fin-pill-tag is-peach', item.dueLabel || 'Sắp đến hạn xuất HĐ');
      b.setAttribute('data-vat-due', 'due_soon');
      return b;
    }
    return null;
  }

  function buildVerificationBadge(req) {
    const isVerifiedGdt = req?.verificationStatus === 'verified_gdt' || req?.verifiedGdt === true;
    const badge = el(
      doc,
      'span',
      `ops-fin-pill-tag ${isVerifiedGdt ? 'is-mint' : 'is-peach'}`,
      isVerifiedGdt ? 'Đã xác thực GDT' : 'Chưa xác thực GDT'
    );
    badge.setAttribute('data-mst-verification', isVerifiedGdt ? 'verified_gdt' : 'unverified_manual');
    return badge;
  }

  function validateRequestFormDraft() {
    const orderCode = formState.orderCode.trim().toUpperCase();
    const taxCode = formState.taxCode.trim();
    const companyName = formState.companyName.trim();
    const companyAddress = formState.companyAddress.trim();
    const buyerEmail = formState.buyerEmail.trim();
    const invoiceContent = formState.invoiceContent.trim();
    const note = formState.note.trim();
    const orderTotal = getOrderTotalReceivable(orderCode);

    if (!orderCode) {
      return { ok: false, message: 'Vui lòng chọn mã đơn hàng cần xuất hóa đơn.' };
    }
    if (!taxCode || !companyName || !companyAddress) {
      return { ok: false, message: 'Vui lòng nhập đầy đủ Mã số thuế, Tên công ty và Địa chỉ công ty.' };
    }
    const strictCheck = validateVietnamTaxCodeStrictClient(taxCode);
    if (!strictCheck.ok) {
      formState.verificationStatus = 'failed';
      formState.lookupStatus = 'failed';
      formState.lookupMessage = `${strictCheck.message} (Mã lỗi: ${strictCheck.errorCode})`;
      return { ok: false, message: strictCheck.message, rerender: true };
    }

    const rawAmtStr = String(formState.requestedInvoiceAmount ?? '').trim();
    let requestedInvoiceAmount = orderTotal;
    if (rawAmtStr !== '') {
      const parsedAmt = Number(rawAmtStr);
      if (!Number.isFinite(parsedAmt) || !Number.isInteger(parsedAmt) || parsedAmt <= 0) {
        return { ok: false, message: 'Số tiền yêu cầu xuất hóa đơn phải là số nguyên dương lớn hơn 0đ.' };
      }
      if (orderTotal > 0 && parsedAmt > orderTotal) {
        return {
          ok: false,
          message: `Số tiền yêu cầu xuất (${formatVnd(parsedAmt)}) không được vượt quá tổng phải thu của đơn (${formatVnd(orderTotal)}).`
        };
      }
      requestedInvoiceAmount = parsedAmt;
    } else if (orderTotal > 0) {
      requestedInvoiceAmount = orderTotal;
    }

    return {
      ok: true,
      payload: {
        orderCode,
        taxCode: strictCheck.normalized,
        companyName,
        companyAddress,
        buyerEmail,
        ...(requestedInvoiceAmount > 0 ? { requestedInvoiceAmount } : {}),
        invoiceContent,
        note,
        verificationStatus: formState.verificationStatus === 'verified_gdt' ? 'verified_gdt' : 'unverified_manual',
        verifiedGdt: formState.verificationStatus === 'verified_gdt'
      },
      orderTotal
    };
  }

  async function submitVatRequestPayload(validated, existingReq) {
    if (busy) return;
    busy = true;
    render();
    try {
      const expectedLockVersion = existingReq && existingReq.lockVersion !== undefined
        ? Math.max(0, Math.floor(Number(existingReq.lockVersion) || 0))
        : undefined;
      const payloadWithLock = expectedLockVersion !== undefined
        ? { ...validated.payload, lockVersion: expectedLockVersion, expectedLockVersion }
        : validated.payload;
      const submitFn = typeof ctx.client.requestVatInvoice === 'function'
        ? (p) => ctx.client.requestVatInvoice(p)
        : (typeof ctx.client.upsertVatRequest === 'function'
          ? (p) => ctx.client.upsertVatRequest(p)
          : (p) => ctx.client.requestInvoice(p));
      await submitFn(payloadWithLock);
      formConflictState = null;
      toast(
        existingReq ? `Đã cập nhật hồ sơ VAT-${validated.payload.orderCode}.` : `Đã gửi yêu cầu xuất hóa đơn VAT-${validated.payload.orderCode}.`,
        'success'
      );
      closeModal();
      await loadAllData();
      hydrateFormFromOrderVat(validated.payload.orderCode);
    } catch (err) {
      const errCode = String(err?.code || err?.payload?.error || '').trim().toUpperCase();
      if (err?.status === 409 || errCode === 'VAT_LOCKED_PROCESSING' || errCode === 'VAT_STALE_VERSION') {
        formConflictState = {
          code: errCode || 'VAT_LOCKED_PROCESSING',
          message: err?.message || 'Yêu cầu VAT đã bị khóa hoặc vừa thay đổi phiên bản. Nội dung bạn vừa nhập vẫn được giữ nguyên ở chế độ chỉ đọc.'
        };
        closeModal();
        toast(formConflictState.message, 'warn');
      } else {
        toast(`Không thể gửi yêu cầu hóa đơn: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      }
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  function openVatPreviewModal(validated, existingReq) {
    closeModal();
    const p = validated.payload;
    const totalRec = validated.orderTotal;
    const reqAmt = p.requestedInvoiceAmount || totalRec;

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-invoice-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-vat-preview-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Xem trước yêu cầu VAT · ${p.orderCode}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const bodyBox = el(doc, 'div', 'ops-form-stack');
    const summaryRows = [
      ['Mã đơn hàng', p.orderCode],
      ['Mã số thuế (MST)', `${p.taxCode} (${p.verifiedGdt ? 'Đã xác thực GDT' : 'Chưa xác thực GDT — nhập tay'})`],
      ['Tên công ty', p.companyName],
      ['Địa chỉ công ty', p.companyAddress],
      ['Email nhận HĐĐT', p.buyerEmail || 'Chưa nhập'],
      ['Tổng phải thu đơn', totalRec > 0 ? formatVnd(totalRec) : 'Theo đơn hàng'],
      [
        'Số tiền yêu cầu xuất VAT',
        reqAmt > 0
          ? `${formatVnd(reqAmt)}${totalRec > 0 && reqAmt < totalRec ? ` (Xuất một phần / ${formatVnd(totalRec)})` : ''}`
          : 'Theo tổng phải thu đơn'
      ],
      ['Nội dung xuất hóa đơn', p.invoiceContent || 'Mặc định theo dịch vụ đơn hàng'],
      ['Ghi chú riêng', p.note || 'Không có']
    ];
    for (const [k, v] of summaryRows) {
      const row = el(doc, 'div', 'ops-help');
      row.style.marginBottom = '4px';
      const lbl = el(doc, 'strong', '', `${k}: `);
      row.append(lbl, doc.createTextNode(String(v)));
      bodyBox.appendChild(row);
    }

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';
    btnRow.style.marginTop = '12px';

    const editBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Quay lại sửa');
    editBtn.type = 'button';
    editBtn.addEventListener('click', closeModal);

    const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận gửi yêu cầu');
    confirmBtn.type = 'button';
    confirmBtn.setAttribute('data-action', 'confirm-preview-submit-vat');
    confirmBtn.addEventListener('click', () => submitVatRequestPayload(validated, existingReq));

    btnRow.append(editBtn, confirmBtn);
    modal.append(head, bodyBox, btnRow);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    rootEl.appendChild(backdrop);
  }

  function openWithdrawRequestModal(req) {
    closeModal();
    const reqId = req.requestId || req.reqId || req.id || `VAT-${req.orderCode}`;

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-invoice-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-vat-withdraw-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Rút yêu cầu hóa đơn VAT · ${req.orderCode}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const warn = el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      `Yêu cầu VAT-${req.orderCode} (${req.companyName || 'Công ty'}) chưa được phát hành. Rút yêu cầu sẽ chuyển trạng thái sang "Đã rút yêu cầu" và lưu đầy đủ lịch sử.`
    );

    const form = el(doc, 'form', 'ops-form-stack');
    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do rút yêu cầu (tùy chọn)'));
    const reasonInput = doc.createElement('input');
    reasonInput.type = 'text';
    reasonInput.className = 'ops-input';
    reasonInput.setAttribute('data-field', 'withdrawReason');
    reasonInput.placeholder = 'VD: Khách đổi thông tin công ty / không cần xuất hóa đơn nữa...';
    fReason.appendChild(reasonInput);
    form.appendChild(fReason);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    form.appendChild(errBox);

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xác nhận rút yêu cầu');
    confirmBtn.type = 'submit';
    confirmBtn.setAttribute('data-action', 'confirm-withdraw-vat');
    btnRow.append(cancelBtn, confirmBtn);
    form.appendChild(btnRow);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      confirmBtn.disabled = true;
      try {
        const reason = reasonInput.value.trim();
        if (ctx.client && typeof ctx.client.withdrawVatRequest === 'function') {
          await ctx.client.withdrawVatRequest({ requestId: reqId, orderCode: req.orderCode, reason });
        } else if (ctx.client && typeof ctx.client.withdrawInvoiceRequest === 'function') {
          await ctx.client.withdrawInvoiceRequest({ requestId: reqId, orderCode: req.orderCode, reason });
        } else if (ctx.client && typeof ctx.client._request === 'function') {
          await ctx.client._request('/api/ops-invoices', {
            method: 'POST',
            body: { action: 'withdraw_request', requestId: reqId, orderCode: req.orderCode, reason }
          });
        } else {
          throw new Error('Trình khách chưa hỗ trợ rút yêu cầu VAT.');
        }
        toast(`Đã rút yêu cầu hóa đơn VAT-${req.orderCode}.`, 'success');
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể rút yêu cầu hóa đơn VAT.';
        errBox.hidden = false;
        confirmBtn.disabled = false;
      }
    });

    modal.append(head, warn, form);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    rootEl.appendChild(backdrop);
  }

  function buildRequestFormCard() {
    const card = el(doc, 'section', 'ops-card');
    card.appendChild(el(doc, 'h2', 'ops-section-title', 'Yêu cầu xuất Hóa đơn VAT (1-1) & Tra cứu MST'));
    const sub = el(doc, 'p', 'ops-help', 'Mỗi đơn hàng gắn đúng 1 hồ sơ VAT-<MãĐơn> dùng chung giữa Danh sách đơn và Chi tiết đơn. Khóa hoa hồng không chặn yêu cầu VAT; chỉ khóa Sales sửa sau khi Kế toán đã phát hành.');
    sub.style.marginBottom = '12px';
    card.appendChild(sub);

    const existingReq = findExistingVatForOrder(formState.orderCode);
    const existingStatus = existingReq ? normalizeStatus(existingReq.status) : '';
    const isReadOnlyIssued = Boolean(
      formConflictState
      || (existingReq && (existingStatus === 'issued' || existingStatus === 'processing') && !isAccountant)
    );

    if (formConflictState) {
      const conflictBox = el(doc, 'div', 'ops-alert ops-alert-red');
      conflictBox.setAttribute('data-conflict-banner', formConflictState.code);
      conflictBox.appendChild(el(doc, 'div', '', formConflictState.message));
      const cActions = el(doc, 'div', '');
      cActions.style.display = 'flex';
      cActions.style.gap = '8px';
      cActions.style.marginTop = '6px';
      const copyDraftBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Sao chép nội dung vừa nhập');
      copyDraftBtn.type = 'button';
      copyDraftBtn.setAttribute('data-action', 'copy-unsaved-draft');
      copyDraftBtn.addEventListener('click', async () => {
        const txt = `Đơn: ${formState.orderCode}\nMST: ${formState.taxCode}\nTên đơn vị: ${formState.companyName}\nĐịa chỉ: ${formState.companyAddress}\nEmail: ${formState.buyerEmail}\nGhi chú: ${formState.note}`;
        try { await globalThis.navigator?.clipboard?.writeText?.(txt); } catch (_) {}
        toast('Đã sao chép nội dung VAT vừa nhập.', 'success');
      });
      const reloadDraftBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Tải lại bản mới nhất');
      reloadDraftBtn.type = 'button';
      reloadDraftBtn.setAttribute('data-action', 'reload-latest');
      reloadDraftBtn.addEventListener('click', async () => {
        formConflictState = null;
        await loadAllData();
        if (formState.orderCode) hydrateFormFromOrderVat(formState.orderCode);
      });
      cActions.append(copyDraftBtn, reloadDraftBtn);
      conflictBox.appendChild(cActions);
      card.appendChild(conflictBox);
    }

    if (existingReq) {
      const stMeta = STATUS_META[existingStatus] || STATUS_META.requested;
      const vatBannerCls = existingStatus === 'issued'
        ? 'ops-alert-green'
        : (existingStatus === 'returned' ? 'ops-alert-amber' : 'ops-alert-blue');
      const bannerParts = [`Hồ sơ 1-1: VAT-${formState.orderCode}`, `Trạng thái: ${stMeta.label}`];
      if (existingReq.invoiceNumber) bannerParts.push(`Số HĐ: ${existingReq.invoiceNumber}`);
      if (existingReq.issuedDate || existingReq.issuedAt) {
        bannerParts.push(`Phát hành: ${formatDateVi(existingReq.issuedDate || existingReq.issuedAt)}`);
      }
      if (existingStatus === 'processing' && !isAccountant) {
        bannerParts.push('Kế toán thuế đang xử lý — Sales chỉ xem cho tới khi được Trả lại yêu cầu.');
      } else if (existingStatus === 'issued' && !isAccountant) {
        bannerParts.push('Hóa đơn đã phát hành — Sales chỉ xem, vui lòng liên hệ Kế toán nếu cần điều chỉnh.');
      } else if (existingStatus === 'returned') {
        bannerParts.push('Yêu cầu đã được Kế toán trả lại — Sales có thể chỉnh sửa và gửi lại.');
      }
      const vatBanner = el(doc, 'div', `ops-alert ${vatBannerCls}`, bannerParts.join(' \u00b7 '));
      vatBanner.setAttribute('data-vat-record-id', `VAT-${formState.orderCode}`);
      card.appendChild(vatBanner);
    }

    const form = el(doc, 'form', 'ops-form-stack');

    // Row 1: OrderCode selector + Saved Company quick selector
    const row1 = el(doc, 'div', 'ops-grid-2');

    const fOrder = el(doc, 'label', 'ops-field');
    fOrder.appendChild(el(doc, 'span', 'ops-label', 'Mã đơn hàng nội bộ (orderCode) *'));
    const orderInputWrap = el(doc, 'div', '');
    orderInputWrap.style.display = 'flex';
    orderInputWrap.style.gap = '6px';

    const orderSelect = doc.createElement('select');
    orderSelect.className = 'ops-select';
    const defOpt = doc.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '-- Chọn đơn hàng --';
    orderSelect.appendChild(defOpt);

    // Locked orders remain 100% eligible for VAT requests; exclude only cancelled/deleted orders
    const openOrders = orders.filter((o) => o && o.status !== 'cancelled' && o.status !== 'deleted' && o.isDeleted !== true);
    for (const o of openOrders) {
      const opt = doc.createElement('option');
      opt.value = o.orderCode;
      // NV006 Tax Isolation: NEVER render NET/Profit/Payable in dropdown options
      opt.textContent = `${o.orderCode} · ${o.guestRepName || 'Khách'} · ${formatVnd(o.totalReceivable)}`;
      if (o.orderCode === formState.orderCode) opt.selected = true;
      orderSelect.appendChild(opt);
    }
    if (formState.orderCode && !openOrders.some((o) => o.orderCode === formState.orderCode)) {
      const customOpt = doc.createElement('option');
      customOpt.value = formState.orderCode;
      customOpt.textContent = formState.orderCode;
      customOpt.selected = true;
      orderSelect.appendChild(customOpt);
    }
    orderSelect.addEventListener('change', () => {
      formState.orderCode = orderSelect.value;
      formState.taxCode = '';
      formState.companyName = '';
      formState.companyAddress = '';
      formState.buyerEmail = '';
      formState.requestedInvoiceAmount = '';
      formState.invoiceContent = '';
      formState.note = '';
      formState.verificationStatus = '';
      formState.lookupStatus = '';
      formState.lookupMessage = '';
      if (formState.orderCode) {
        hydrateFormFromOrderVat(formState.orderCode);
        loadCustomerCompaniesForOrder(formState.orderCode);
      }
      render();
    });
    orderInputWrap.appendChild(orderSelect);
    fOrder.appendChild(orderInputWrap);

    const fSaved = el(doc, 'label', 'ops-field');
    fSaved.appendChild(el(doc, 'span', 'ops-label', 'Chọn công ty đã xác thực (tự điền nhanh)'));
    const savedSel = doc.createElement('select');
    savedSel.className = 'ops-select';
    savedSel.disabled = isReadOnlyIssued;
    const sDef = doc.createElement('option');
    sDef.value = '';
    sDef.textContent = savedCompanies.length
      ? `-- Chọn từ ${savedCompanies.length} công ty đã xác thực --`
      : 'Chưa có công ty đã xác thực GDT';
    savedSel.appendChild(sDef);

    savedCompanies.forEach((c, idx) => {
      const opt = doc.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${c.taxCode ? `[${c.taxCode}] ` : ''}${c.companyName}`;
      savedSel.appendChild(opt);
    });
    savedSel.addEventListener('change', () => {
      const idx = Number(savedSel.value);
      if (Number.isInteger(idx) && savedCompanies[idx]) {
        const picked = savedCompanies[idx];
        formState.taxCode = picked.taxCode || '';
        formState.companyName = picked.companyName || '';
        formState.companyAddress = picked.companyAddress || '';
        formState.buyerEmail = picked.buyerEmail || '';
        formState.verificationStatus = 'verified_gdt';
        formState.lookupStatus = 'found';
        formState.lookupMessage = 'Đã điền thông tin từ danh sách công ty đã xác thực GDT.';
        render();
      }
    });
    fSaved.appendChild(savedSel);

    row1.append(fOrder, fSaved);
    form.appendChild(row1);

    // Row 2: MST + Tra cứu MST button + Email nhận hóa đơn
    const row2 = el(doc, 'div', 'ops-grid-2');

    const fMst = el(doc, 'div', 'ops-field');
    fMst.appendChild(el(doc, 'span', 'ops-label', 'Mã số thuế doanh nghiệp (MST) *'));
    const mstBar = el(doc, 'div', '');
    mstBar.style.display = 'flex';
    mstBar.style.gap = '8px';

    const mstInput = doc.createElement('input');
    mstInput.type = 'text';
    mstInput.className = 'ops-input';
    mstInput.setAttribute('data-field', 'taxCode');
    mstInput.readOnly = isReadOnlyIssued;
    mstInput.value = formState.taxCode;
    mstInput.placeholder = 'VD: 0109876554 hoặc 0109876554-001';
    mstInput.addEventListener('input', () => {
      formState.taxCode = mstInput.value;
      formState.verificationStatus = 'unverified_manual';
    });

    const lookupBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', formState.lookupStatus === 'loading' ? 'Đang tra...' : 'Tra cứu MST');
    lookupBtn.type = 'button';
    lookupBtn.setAttribute('data-action', 'lookup-mst');
    lookupBtn.disabled = busy || isReadOnlyIssued || formState.lookupStatus === 'loading';
    lookupBtn.addEventListener('click', async () => {
      const cleanMst = mstInput.value.trim();
      formState.taxCode = cleanMst;
      const strictCheck = validateVietnamTaxCodeStrictClient(cleanMst);
      if (!strictCheck.ok) {
        formState.verificationStatus = 'failed';
        formState.lookupStatus = 'failed';
        formState.lookupMessage = `${strictCheck.message} (Mã lỗi: ${strictCheck.errorCode})`;
        render();
        return;
      }
      if (!ctx.client || typeof ctx.client.lookupTaxCode !== 'function') {
        formState.verificationStatus = 'unverified_manual';
        formState.lookupStatus = 'manual';
        formState.lookupMessage = 'Chưa xác thực GDT — cổng tra cứu MST chưa bật, vui lòng nhập tay thông tin công ty.';
        render();
        return;
      }
      formState.lookupStatus = 'loading';
      formState.lookupMessage = 'Đang tra cứu thông tin doanh nghiệp theo MST...';
      render();
      try {
        const res = await ctx.client.lookupTaxCode(strictCheck.normalized);
        if (destroyed) return;
        const company = res?.company || res?.data || res || {};
        const foundName = String(company.companyName || company.name || '').trim();
        const foundAddr = String(company.companyAddress || company.address || '').trim();
        const isVerified = res?.verificationStatus === 'verified_gdt' || (res?.found === true && res?.verifiedGdt !== false && Boolean(foundName));
        if (res?.found !== false && foundName) {
          formState.companyName = foundName;
          if (foundAddr) formState.companyAddress = foundAddr;
          formState.verificationStatus = isVerified ? 'verified_gdt' : 'unverified_manual';
          formState.lookupStatus = isVerified ? 'found' : 'manual';
          formState.lookupMessage = isVerified
            ? 'Đã xác thực GDT: Tự động điền Tên công ty & Địa chỉ từ MST. Vui lòng kiểm tra lại trước khi gửi.'
            : 'Chưa xác thực GDT: Vui lòng kiểm tra kỹ Tên công ty và Địa chỉ trước khi gửi.';
          toast('Tra cứu MST thành công.', 'success');
        } else {
          formState.verificationStatus = 'unverified_manual';
          formState.lookupStatus = 'manual';
          formState.lookupMessage = res?.message || 'Chưa xác thực GDT — không tìm thấy tự động MST này, vui lòng nhập tay Tên công ty và Địa chỉ bên dưới.';
        }
      } catch (err) {
        if (destroyed) return;
        const errCode = String(err?.code || err?.payload?.error || '');
        if (errCode === 'FAKE_TAX_CODE_REJECTED' || errCode === 'INVALID_TAX_CODE_CHECKSUM' || errCode === 'INVALID_TAX_CODE_FORMAT') {
          formState.verificationStatus = 'failed';
          formState.lookupStatus = 'failed';
          formState.lookupMessage = err?.message || 'Mã số thuế không hợp lệ theo chuẩn GDT.';
        } else {
          formState.verificationStatus = 'unverified_manual';
          formState.lookupStatus = 'manual';
          formState.lookupMessage = 'Chưa xác thực GDT — cổng tra cứu MST tạm không phản hồi, bạn có thể nhập tay Tên công ty và Địa chỉ.';
        }
      }
      render();
    });

    mstBar.append(mstInput, lookupBtn);
    fMst.appendChild(mstBar);

    const fEmail = el(doc, 'label', 'ops-field');
    fEmail.appendChild(el(doc, 'span', 'ops-label', 'Email nhận hóa đơn điện tử'));
    const emailInput = doc.createElement('input');
    emailInput.type = 'email';
    emailInput.className = 'ops-input';
    emailInput.readOnly = isReadOnlyIssued;
    emailInput.value = formState.buyerEmail;
    emailInput.placeholder = 'ketoan@congtykhach.vn';
    emailInput.addEventListener('input', () => {
      formState.buyerEmail = emailInput.value;
    });
    fEmail.appendChild(emailInput);

    row2.append(fMst, fEmail);
    form.appendChild(row2);

    if (formState.lookupMessage) {
      let alertCls = 'ops-alert-amber';
      if (formState.lookupStatus === 'found' && formState.verificationStatus === 'verified_gdt') {
        alertCls = 'ops-alert-green';
      } else if (formState.lookupStatus === 'loading') {
        alertCls = 'ops-alert-blue';
      } else if (formState.lookupStatus === 'failed' || formState.verificationStatus === 'failed') {
        alertCls = 'ops-alert-red';
      }
      const statusAlert = el(doc, 'div', `ops-alert ${alertCls}`, formState.lookupMessage);
      statusAlert.setAttribute('data-mst-feedback', formState.verificationStatus || formState.lookupStatus || 'manual');
      statusAlert.style.marginBottom = '0';
      form.appendChild(statusAlert);
    }

    // Row 3: Company Name, Address, Requested Invoice Amount, Invoice Content & Private Note
    const fName = el(doc, 'label', 'ops-field');
    fName.appendChild(el(doc, 'span', 'ops-label', 'Tên công ty xuất hóa đơn *'));
    const nameInput = doc.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'ops-input';
    nameInput.setAttribute('data-field', 'companyName');
    nameInput.readOnly = isReadOnlyIssued;
    nameInput.value = formState.companyName;
    nameInput.placeholder = 'CÔNG TY TNHH ...';
    nameInput.addEventListener('input', () => {
      formState.companyName = nameInput.value;
    });
    fName.appendChild(nameInput);

    const fAddr = el(doc, 'label', 'ops-field');
    fAddr.appendChild(el(doc, 'span', 'ops-label', 'Địa chỉ công ty *'));
    const addrInput = doc.createElement('input');
    addrInput.type = 'text';
    addrInput.className = 'ops-input';
    addrInput.setAttribute('data-field', 'companyAddress');
    addrInput.readOnly = isReadOnlyIssued;
    addrInput.value = formState.companyAddress;
    addrInput.placeholder = 'Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành phố';
    addrInput.addEventListener('input', () => {
      formState.companyAddress = addrInput.value;
    });
    fAddr.appendChild(addrInput);

    const selectedOrderTotal = getOrderTotalReceivable(formState.orderCode);
    const rowAmtContent = el(doc, 'div', 'ops-grid-2');

    const fReqAmt = el(doc, 'label', 'ops-field');
    fReqAmt.appendChild(el(
      doc,
      'span',
      'ops-label',
      selectedOrderTotal > 0
        ? `Số tiền yêu cầu xuất VAT (VND · Tối đa ${formatVnd(selectedOrderTotal)})`
        : 'Số tiền yêu cầu xuất VAT (VND)'
    ));
    const reqAmtInput = doc.createElement('input');
    reqAmtInput.type = 'number';
    reqAmtInput.min = '1';
    if (selectedOrderTotal > 0) reqAmtInput.max = String(selectedOrderTotal);
    reqAmtInput.step = '1000';
    reqAmtInput.className = 'ops-input';
    reqAmtInput.setAttribute('data-field', 'requestedInvoiceAmount');
    reqAmtInput.readOnly = isReadOnlyIssued;
    reqAmtInput.value = formState.requestedInvoiceAmount;
    reqAmtInput.placeholder = selectedOrderTotal > 0
      ? `Mặc định ${selectedOrderTotal} (VD: đơn 5tr chỉ xuất 3tr)`
      : 'Nhập số tiền cần xuất hóa đơn (VND)';
    reqAmtInput.addEventListener('input', () => {
      formState.requestedInvoiceAmount = reqAmtInput.value;
    });
    fReqAmt.appendChild(reqAmtInput);

    const fContent = el(doc, 'label', 'ops-field');
    fContent.appendChild(el(doc, 'span', 'ops-label', 'Nội dung hóa đơn'));
    const contentInput = doc.createElement('input');
    contentInput.type = 'text';
    contentInput.className = 'ops-input';
    contentInput.setAttribute('data-field', 'invoiceContent');
    contentInput.readOnly = isReadOnlyIssued;
    contentInput.value = formState.invoiceContent;
    contentInput.placeholder = 'VD: Dịch vụ lưu trú khách sạn / Tour du lịch trọn gói...';
    contentInput.addEventListener('input', () => {
      formState.invoiceContent = contentInput.value;
    });
    fContent.appendChild(contentInput);
    rowAmtContent.append(fReqAmt, fContent);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú riêng cho Kế toán (tùy chọn)'));
    const noteInput = doc.createElement('input');
    noteInput.type = 'text';
    noteInput.className = 'ops-input';
    noteInput.setAttribute('data-field', 'note');
    noteInput.readOnly = isReadOnlyIssued;
    noteInput.value = formState.note;
    noteInput.placeholder = 'VD: Xuất đúng ngày check-out, gửi bản nháp trước khi phát hành...';
    noteInput.addEventListener('input', () => {
      formState.note = noteInput.value;
    });
    fNote.appendChild(noteInput);

    form.append(fName, fAddr, rowAmtContent, fNote);

    const submitRow = el(doc, 'div', '');
    submitRow.style.display = 'flex';
    submitRow.style.justifyContent = 'flex-end';
    submitRow.style.flexWrap = 'wrap';
    submitRow.style.gap = '8px';

    const clearBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xóa form');
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      formState.taxCode = '';
      formState.companyName = '';
      formState.companyAddress = '';
      formState.buyerEmail = '';
      formState.requestedInvoiceAmount = selectedOrderTotal > 0 ? String(selectedOrderTotal) : '';
      formState.invoiceContent = '';
      formState.note = '';
      formState.verificationStatus = '';
      formState.lookupStatus = '';
      formState.lookupMessage = '';
      render();
    });

    const previewBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xem trước yêu cầu VAT');
    previewBtn.type = 'button';
    previewBtn.setAttribute('data-action', 'preview-vat-request');
    previewBtn.disabled = busy || isReadOnlyIssued;
    previewBtn.addEventListener('click', () => {
      const checked = validateRequestFormDraft();
      if (!checked.ok) {
        toast(checked.message, 'error');
        if (checked.rerender) render();
        return;
      }
      openVatPreviewModal(checked, existingReq);
    });

    const canWithdrawInForm = Boolean(existingReq && existingStatus !== 'issued' && existingStatus !== 'withdrawn');
    if (canWithdrawInForm) {
      const withdrawFormBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Rút yêu cầu');
      withdrawFormBtn.type = 'button';
      withdrawFormBtn.setAttribute('data-action', 'withdraw-vat-request');
      withdrawFormBtn.disabled = busy;
      withdrawFormBtn.addEventListener('click', () => openWithdrawRequestModal(existingReq));
      submitRow.appendChild(withdrawFormBtn);
    }

    const submitBtn = el(
      doc,
      'button',
      'ops-btn ops-btn-primary ops-btn-sm',
      isReadOnlyIssued
        ? 'Đã phát hành (Chỉ xem)'
        : (existingReq && existingStatus !== 'withdrawn' ? 'Cập nhật yêu cầu VAT' : 'Gửi yêu cầu xuất VAT')
    );
    submitBtn.type = 'submit';
    submitBtn.disabled = busy || isReadOnlyIssued;
    submitRow.append(clearBtn, previewBtn, submitBtn);
    form.appendChild(submitRow);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy || isReadOnlyIssued) return;
      const checked = validateRequestFormDraft();
      if (!checked.ok) {
        toast(checked.message, 'error');
        if (checked.rerender) render();
        return;
      }
      await submitVatRequestPayload(checked, existingReq);
    });

    card.appendChild(form);
    return card;
  }

  function buildCompanyBankUnrequestedList() {
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-vat-queue-panel', 'UNREQUESTED_COMPANY');

    const infoAlert = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Danh sách booking đã nhận chuyển khoản vào Tài khoản Công ty nhưng chưa lập yêu cầu xuất hóa đơn VAT. Kế toán thuế đối chiếu và nhắc Sales bổ sung để tránh sót hóa đơn.'
    );
    infoAlert.style.marginBottom = '4px';
    wrap.appendChild(infoAlert);

    const searchRow = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createInvIconSvg(doc, 'search'));
    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ops-fin-search-input';
    searchInput.value = searchQuery;
    searchInput.placeholder = 'Tìm mã đơn, tên khách, Sales...';
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      pageState.resetVisibleLimit();
      render();
    });
    searchBox.appendChild(searchInput);
    searchRow.appendChild(searchBox);
    wrap.appendChild(searchRow);

    const q = searchQuery.trim().toLowerCase();
    const filtered = unrequestedCompanyQueue.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (!q) return true;
      const hay = `${item.orderCode || ''} ${item.guestRepName || ''} ${item.salesName || ''} ${item.serviceSummary || ''} ${item.payerName || ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (!filtered.length) {
      wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có booking TK Công ty nào đang sót yêu cầu VAT.'));
      return wrap;
    }

    const list = el(doc, 'div', 'ops-form-stack');
    for (const item of filtered) {
      const card = el(doc, 'article', 'ops-fin-m-card');
      card.setAttribute('data-unrequested-order', item.orderCode || '');

      const top = el(doc, 'div', 'ops-fin-m-card-top');
      const pillsWrap = el(doc, 'div', 'ops-fin-inline-flex');
      pillsWrap.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-peach', 'TK CÔNG TY · CHƯA YÊU CẦU VAT'));
      const dueBadge = buildDueBadge(item);
      if (dueBadge) pillsWrap.appendChild(dueBadge);
      top.append(
        pillsWrap,
        el(doc, 'span', 'ops-help', item.checkOut ? `Check-out ${formatDateVi(item.checkOut)}` : formatDateVi(item.bookedDate))
      );
      card.appendChild(top);

      const codeBtn = el(doc, 'button', 'ops-fin-m-code-btn', item.orderCode || '—');
      codeBtn.type = 'button';
      codeBtn.addEventListener('click', () => {
        if (item.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
          ctx.onOpenOrderDetail(item.orderCode);
        }
      });
      card.appendChild(codeBtn);

      const metaParts = [
        item.guestRepName ? `Khách: ${item.guestRepName}` : '',
        item.serviceSummary || '',
        `Tổng thu: ${formatVnd(item.totalReceivable || 0)}`,
        `Đã vào TK Công ty: ${formatVnd(item.companyBankReceivedAmount || 0)}`
      ].filter(Boolean);
      card.appendChild(el(doc, 'div', 'ops-fin-m-meta', metaParts.join(' · ')));

      const mismatchBanner = buildPayerMismatchBanner(item);
      if (mismatchBanner) card.appendChild(mismatchBanner);

      const foot = el(doc, 'div', 'ops-fin-m-card-foot');
      foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', item.salesName ? `Phụ trách: ${item.salesName}` : 'Chưa có hồ sơ VAT'));
      const createBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', '+ Tạo yêu cầu VAT');
      createBtn.type = 'button';
      createBtn.setAttribute('data-action', 'create-vat-from-unrequested');
      createBtn.addEventListener('click', () => {
        formState.orderCode = String(item.orderCode || '').toUpperCase();
        formState.taxCode = '';
        formState.companyName = '';
        formState.companyAddress = '';
        formState.buyerEmail = '';
        formState.requestedInvoiceAmount = Number(item.totalReceivable) > 0 ? String(Math.round(Number(item.totalReceivable))) : '';
        formState.invoiceContent = '';
        formState.note = '';
        formState.verificationStatus = '';
        formState.lookupStatus = '';
        formState.lookupMessage = '';
        formExpanded = true;
        render();
      });
      foot.appendChild(createBtn);
      card.appendChild(foot);
      list.appendChild(card);
    }

    wrap.appendChild(list);
    return wrap;
  }

  function buildRequestsTableCard() {
    const wrap = el(doc, 'div', 'ops-form-stack');

    // Top-level 2-Queue selector: Có yêu cầu VAT | TK Công ty chưa yêu cầu VAT
    const queueBar = el(doc, 'div', 'ops-fin-seg-tabs is-2col');
    queueBar.setAttribute('data-vat-queue-bar', 'true');
    [
      { key: 'REQUESTED', label: `Có yêu cầu VAT (${requests.length})` },
      { key: 'UNREQUESTED_COMPANY', label: `TK Công ty chưa yêu cầu VAT (${unrequestedCompanyQueue.length})` }
    ].forEach((qt) => {
      const qb = el(doc, 'button', `ops-fin-seg-btn${queueTab === qt.key ? ' is-active' : ''}`, qt.label);
      qb.type = 'button';
      qb.setAttribute('data-vat-queue-tab', qt.key);
      qb.addEventListener('click', () => {
        queueTab = qt.key;
        pageState.resetVisibleLimit();
        render();
      });
      queueBar.appendChild(qb);
    });
    wrap.appendChild(queueBar);

    if (queueTab === 'UNREQUESTED_COMPANY') {
      wrap.appendChild(buildCompanyBankUnrequestedList());
      return wrap;
    }

    const pendingReqs = requests.filter((r) => normalizeStatus(r.status) !== 'issued');
    const issuedReqs = requests.filter((r) => normalizeStatus(r.status) === 'issued');
    const readyCount = pendingReqs.filter((r) => {
      const s = normalizeStatus(r.status);
      return s !== 'rejected' && s !== 'withdrawn' && isInvoiceMissingInfo(r).length === 0;
    }).length;
    const missingCount = pendingReqs.filter((r) => {
      const s = normalizeStatus(r.status);
      return s !== 'rejected' && s !== 'withdrawn' && isInvoiceMissingInfo(r).length > 0;
    }).length;

    // 1. Segmented 2-tab bar (Mẫu 4: Chờ xử lý | Đã xuất)
    const segBar = el(doc, 'div', 'ops-fin-seg-tabs is-2col');
    [
      { key: 'PENDING', label: 'Chờ xử lý' },
      { key: 'ISSUED', label: 'Đã xuất' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-fin-seg-btn${mainTab === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.setAttribute('data-vat-tab', t.key);
      b.addEventListener('click', () => {
        mainTab = t.key;
        pageState.resetVisibleLimit();
        render();
      });
      segBar.appendChild(b);
    });
    wrap.appendChild(segBar);

    // 2. 2-Column KPI Summary Cards (Mẫu 4: ĐỦ THÔNG TIN | THIẾU THÔNG TIN)
    const kpi2 = el(doc, 'div', 'ops-fin-m-kpi-2');
    const k1 = el(doc, 'button', 'ops-fin-m-kpi-card');
    k1.type = 'button';
    const k1Body = el(doc, 'div', '');
    k1Body.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'ĐỦ THÔNG TIN'),
      el(doc, 'div', 'ops-fin-m-kpi-val', `${readyCount} yêu cầu`)
    );
    k1.appendChild(k1Body);
    k1.addEventListener('click', () => {
      mainTab = 'PENDING';
      subFilter = subFilter === 'READY' ? 'ALL' : 'READY';
      pageState.resetVisibleLimit();
      render();
    });

    const k2 = el(doc, 'button', 'ops-fin-m-kpi-card');
    k2.type = 'button';
    const k2Body = el(doc, 'div', '');
    k2Body.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'THIẾU THÔNG TIN'),
      el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', `${missingCount} yêu cầu`)
    );
    k2.appendChild(k2Body);
    k2.addEventListener('click', () => {
      mainTab = 'PENDING';
      subFilter = subFilter === 'MISSING' ? 'ALL' : 'MISSING';
      pageState.resetVisibleLimit();
      render();
    });
    kpi2.append(k1, k2);
    wrap.appendChild(kpi2);

    // 3. Search + Filter Row (Mẫu 4)
    const searchRow = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createInvIconSvg(doc, 'search'));
    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ops-fin-search-input';
    searchInput.value = searchQuery;
    searchInput.placeholder = 'Tìm mã đơn, tên công ty, MST...';
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      pageState.resetVisibleLimit();
      render();
    });
    searchBox.appendChild(searchInput);

    const filtBtn = el(doc, 'button', `ops-fin-filter-btn${filterOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.append(createInvIconSvg(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', () => {
      filterOpen = !filterOpen;
      render();
    });
    searchRow.append(searchBox, filtBtn);
    wrap.appendChild(searchRow);

    if (filterOpen && mainTab === 'PENDING') {
      const fRow = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'ALL', label: `Tất cả (${pendingReqs.length})` },
        { key: 'PENDING_ACCEPT', label: 'Chờ tiếp nhận' },
        { key: 'PROCESSING', label: 'Đang xử lý' },
        { key: 'RETURNED', label: 'Trả lại yêu cầu' },
        { key: 'READY', label: `Đủ thông tin (${readyCount})` },
        { key: 'MISSING', label: `Thiếu thông tin (${missingCount})` },
        { key: 'REJECTED', label: 'Từ chối' },
        { key: 'WITHDRAWN', label: 'Đã rút' }
      ].forEach((opt) => {
        const pb = el(doc, 'button', `ops-fin-pill-btn${subFilter === opt.key ? ' is-active' : ''}`, opt.label);
        pb.type = 'button';
        pb.setAttribute('data-vat-subfilter', opt.key);
        pb.addEventListener('click', () => {
          subFilter = opt.key;
          pageState.resetVisibleLimit();
          render();
        });
        fRow.appendChild(pb);
      });
      wrap.appendChild(fRow);
    }

    wrap.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', mainTab === 'ISSUED' ? 'HÓA ĐƠN ĐÃ PHÁT HÀNH' : 'YÊU CẦU XUẤT HÓA ĐƠN'));

    const q = searchQuery.trim().toLowerCase();
    const baseList = mainTab === 'ISSUED' ? issuedReqs : pendingReqs;
    const seenInv = new Set();
    const filtered = baseList.filter((r) => {
      if (!r || typeof r !== 'object') return false;
      const dedupeKey = String(r.requestId || r.reqId || r.id || r.orderCode || '').trim().toUpperCase();
      if (dedupeKey) {
        if (seenInv.has(dedupeKey)) return false;
        seenInv.add(dedupeKey);
      }
      const st = normalizeStatus(r.status);
      const missingFields = isInvoiceMissingInfo(r);
      if (mainTab === 'PENDING') {
        if (subFilter === 'PENDING_ACCEPT' && st !== 'pending' && st !== 'requested') return false;
        if (subFilter === 'PROCESSING' && st !== 'processing') return false;
        if (subFilter === 'RETURNED' && st !== 'returned') return false;
        if (subFilter === 'READY' && (st === 'rejected' || st === 'withdrawn' || missingFields.length > 0)) return false;
        if (subFilter === 'MISSING' && (st === 'rejected' || st === 'withdrawn' || missingFields.length === 0)) return false;
        if (subFilter === 'REJECTED' && st !== 'rejected') return false;
        if (subFilter === 'WITHDRAWN' && st !== 'withdrawn') return false;
      }
      if (q) {
        const hay = `${r.orderCode || ''} ${r.taxCode || ''} ${r.companyName || ''} ${r.invoiceNumber || ''} ${r.buyerEmail || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sliced = pageState.slice(filtered);
    wrap.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'hóa đơn',
        pageSize: sliced.pageSize,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          render();
        }
      })
    );

    if (!filtered.length) {
      wrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có yêu cầu hóa đơn nào khớp bộ lọc hiện tại.'));
      return wrap;
    }

    const list = el(doc, 'div', 'ops-form-stack');
    for (const req of sliced.items) {
      const st = normalizeStatus(req.status);
      const missingFields = isInvoiceMissingInfo(req);
      const isMissing = st !== 'issued' && st !== 'rejected' && st !== 'withdrawn' && missingFields.length > 0;
      const comments = Array.isArray(req.comments) ? req.comments : [];

      const item = el(doc, 'article', 'ops-fin-m-card');
      item.setAttribute('data-vat-order', req.orderCode || '');

      const top = el(doc, 'div', 'ops-fin-m-card-top');
      let pillLabel = 'Chờ tiếp nhận';
      let pillTone = 'is-mint';
      if (st === 'issued') {
        pillLabel = req.invoiceNumber ? `Đã xuất VAT · ${req.invoiceNumber}` : 'Đã xuất VAT';
        pillTone = 'is-mint';
      } else if (st === 'processing') {
        pillLabel = 'Đang xử lý';
        pillTone = 'is-mint';
      } else if (st === 'returned') {
        pillLabel = 'Trả lại yêu cầu';
        pillTone = 'is-peach';
      } else if (st === 'rejected') {
        pillLabel = 'Từ chối';
        pillTone = 'is-peach';
      } else if (st === 'withdrawn') {
        pillLabel = 'Đã rút yêu cầu';
        pillTone = 'is-peach';
      } else if (isMissing) {
        pillLabel = 'Chờ tiếp nhận · Thiếu thông tin';
        pillTone = 'is-peach';
      }
      const badgeWrap = el(doc, 'div', 'ops-fin-inline-flex');
      badgeWrap.style.flexWrap = 'wrap';
      badgeWrap.style.gap = '6px';
      const stPillEl = el(doc, 'span', `ops-fin-pill-tag ${pillTone}`, pillLabel);
      stPillEl.setAttribute('data-vat-status', st);
      badgeWrap.appendChild(stPillEl);
      badgeWrap.appendChild(buildVerificationBadge(req));
      const dueBadge = buildDueBadge(req);
      if (dueBadge) badgeWrap.appendChild(dueBadge);

      top.append(
        badgeWrap,
        el(doc, 'span', 'ops-help', req.issuedDate ? `Xuất ${formatDateVi(req.issuedDate)}` : formatDateVi(req.createdAt || req.requestedAt))
      );
      item.appendChild(top);

      const codeBtn = el(doc, 'button', 'ops-fin-m-code-btn', req.orderCode || '—');
      codeBtn.type = 'button';
      codeBtn.addEventListener('click', () => {
        if (req.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
          ctx.onOpenOrderDetail(req.orderCode);
        }
      });
      item.appendChild(codeBtn);

      const descText = isMissing
        ? `Cần bổ sung ${missingFields.join(', ')}`
        : (st === 'issued'
            ? `${req.companyName || 'Công ty'}${req.taxCode ? ` · MST: ${req.taxCode}` : ''}`
            : `Đã điền tên công ty, MST${req.buyerEmail ? ' và email nhận' : ''} · ${req.companyName || ''}`);
      item.appendChild(el(doc, 'div', 'ops-fin-m-meta', descText));

      // Safe financial summary (ONLY totalReceivable & requestedInvoiceAmount — NEVER NET/profit/commission/payable/actualPaid for NV006!)
      const reqAmtVal = Math.max(0, Math.round(Number(req.requestedInvoiceAmount ?? req.totalAmount) || 0));
      const recVal = Math.max(0, Math.round(Number(req.totalReceivable) || 0));
      if (recVal > 0 || reqAmtVal > 0) {
        const amtText = reqAmtVal > 0 && recVal > 0 && reqAmtVal !== recVal
          ? `Yêu cầu xuất VAT: ${formatVnd(reqAmtVal)} / Tổng thu đơn: ${formatVnd(recVal)}`
          : `Tổng thu đơn: ${formatVnd(recVal || reqAmtVal)}`;
        const recLine = el(doc, 'div', 'ops-help', amtText);
        recLine.setAttribute('data-vat-requested-amount', String(reqAmtVal || recVal));
        item.appendChild(recLine);
      }

      if (req.invoiceContent) {
        item.appendChild(el(doc, 'div', 'ops-help', `Nội dung HĐ: ${req.invoiceContent}`));
      }

      if (req.inputInvoiceNumber) {
        const inParts = [
          `HĐ đầu vào: ${req.inputInvoiceSymbol ? `${req.inputInvoiceSymbol}-` : ''}${req.inputInvoiceNumber}`,
          req.inputInvoiceSupplierName ? `NCC: ${req.inputInvoiceSupplierName}` : '',
          req.inputInvoiceAmount != null ? formatVnd(req.inputInvoiceAmount) : ''
        ].filter(Boolean);
        const inLine = el(doc, 'div', 'ops-help', inParts.join(' · '));
        inLine.setAttribute('data-input-invoice-summary', 'true');
        item.appendChild(inLine);
      }

      const mismatchBanner = buildPayerMismatchBanner(req);
      if (mismatchBanner) item.appendChild(mismatchBanner);

      if (req.note) {
        item.appendChild(el(doc, 'div', 'ops-help', `${st === 'rejected' ? 'Lý do từ chối: ' : 'Ghi chú: '}${req.note}`));
      }

      const foot = el(doc, 'div', 'ops-fin-m-card-foot');
      const leftHint = st === 'issued'
        ? `Hồ sơ 1-1: VAT-${req.orderCode || ''}`
        : (isMissing ? 'Sales có thể bổ sung' : 'Yêu cầu duy nhất của đơn');
      foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', leftHint));

      const actWrap = el(doc, 'div', 'ops-fin-inline-flex');
      const cmtOpen = openCommentOrderCodes.has(req.orderCode);
      const cmtBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', `Trao đổi (${comments.length})`);
      cmtBtn.type = 'button';
      cmtBtn.setAttribute('data-action', 'toggle-vat-comments');
      cmtBtn.addEventListener('click', () => {
        if (openCommentOrderCodes.has(req.orderCode)) openCommentOrderCodes.delete(req.orderCode);
        else openCommentOrderCodes.add(req.orderCode);
        render();
      });
      actWrap.appendChild(cmtBtn);

      const openBtn = el(
        doc,
        'button',
        'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm',
        (st === 'issued' || (st === 'processing' && !isAccountant))
          ? 'Xem hồ sơ'
          : (isMissing ? 'Bổ sung hồ sơ' : (st === 'withdrawn' || st === 'returned' ? 'Sửa & gửi lại' : 'Sửa yêu cầu'))
      );
      openBtn.type = 'button';
      openBtn.setAttribute('data-action', (st === 'issued' || (st === 'processing' && !isAccountant)) ? 'view-vat-request' : 'edit-vat-request');
      openBtn.addEventListener('click', () => {
        formConflictState = null;
        formState.orderCode = String(req.orderCode || '').toUpperCase();
        hydrateFormFromOrderVat(formState.orderCode);
        formExpanded = true;
        render();
      });
      actWrap.appendChild(openBtn);

      if (st !== 'issued' && st !== 'withdrawn' && !(st === 'processing' && !isAccountant)) {
        const cardWithdrawBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Rút yêu cầu');
        cardWithdrawBtn.type = 'button';
        cardWithdrawBtn.setAttribute('data-action', 'withdraw-vat-request');
        cardWithdrawBtn.disabled = busy;
        cardWithdrawBtn.addEventListener('click', () => openWithdrawRequestModal(req));
        actWrap.appendChild(cardWithdrawBtn);
      }

      if (isAccountant) {
        // Thẻ 31 M03: Explicit Tiếp nhận / Mở xử lý (NEVER auto-locks on list browse!)
        if (st === 'pending' || st === 'requested' || st === 'returned') {
          const acceptBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Tiếp nhận / Mở xử lý');
          acceptBtn.type = 'button';
          acceptBtn.setAttribute('data-action', 'accept-vat-processing');
          acceptBtn.disabled = busy;
          acceptBtn.addEventListener('click', () => handleAcceptProcessing(req));
          actWrap.appendChild(acceptBtn);
        }
        if (st === 'pending' || st === 'requested') {
          const verifyBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xác minh');
          verifyBtn.type = 'button';
          verifyBtn.disabled = busy;
          verifyBtn.addEventListener('click', () => handleQuickVerify(req));
          actWrap.appendChild(verifyBtn);
        }
        if (st === 'pending' || st === 'requested' || st === 'processing' || st === 'verified') {
          const returnBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Trả lại yêu cầu');
          returnBtn.type = 'button';
          returnBtn.setAttribute('data-action', 'return-vat-request');
          returnBtn.disabled = busy;
          returnBtn.addEventListener('click', () => openReturnRequestModal(req));
          actWrap.appendChild(returnBtn);
        }
        if (st === 'pending' || st === 'requested' || st === 'processing' || st === 'verified') {
          const issueBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xuất HĐ');
          issueBtn.type = 'button';
          issueBtn.setAttribute('data-action', 'issue-vat-invoice');
          issueBtn.disabled = busy;
          issueBtn.addEventListener('click', () => openAccountantActionModal(req, 'issued'));
          const rejectBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Từ chối');
          rejectBtn.type = 'button';
          rejectBtn.disabled = busy;
          rejectBtn.addEventListener('click', () => openAccountantActionModal(req, 'rejected'));
          actWrap.append(issueBtn, rejectBtn);
        } else if (st === 'issued') {
          const editBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Sửa số HĐ');
          editBtn.type = 'button';
          editBtn.disabled = busy;
          editBtn.addEventListener('click', () => openAccountantActionModal(req, 'issued'));
          actWrap.appendChild(editBtn);
        }
      }

      foot.appendChild(actWrap);
      item.appendChild(foot);

      // 2-way VAT comment box
      if (cmtOpen) {
        const cmtBox = el(doc, 'div', 'ops-card');
        cmtBox.setAttribute('data-vat-comment-box', req.orderCode || '');
        cmtBox.style.marginTop = '8px';
        cmtBox.style.padding = '10px';

        if (!comments.length) {
          cmtBox.appendChild(el(doc, 'div', 'ops-help', 'Chưa có trao đổi VAT nào. Nhập ghi chú 2 chiều giữa Kế toán Thuế và Sales bên dưới.'));
        } else {
          for (const c of comments) {
            const cRow = el(doc, 'div', 'ops-help');
            cRow.style.marginBottom = '4px';
            cRow.textContent = `${c.authorName || c.authorEmail || 'Nhân sự'} (${formatDateVi(c.createdAt)}): ${c.text || ''}`;
            cmtBox.appendChild(cRow);
          }
        }

        const cForm = el(doc, 'div', '');
        cForm.style.display = 'flex';
        cForm.style.gap = '8px';
        cForm.style.marginTop = '8px';
        const cInput = doc.createElement('input');
        cInput.type = 'text';
        cInput.className = 'ops-input';
        cInput.setAttribute('data-vat-comment-input', req.orderCode || '');
        cInput.value = commentDraftByOrder.get(req.orderCode) || '';
        cInput.placeholder = 'Nhập trao đổi VAT (VD: Đề nghị bổ sung email nhận HĐĐT)...';
        cInput.addEventListener('input', () => {
          commentDraftByOrder.set(req.orderCode, cInput.value);
        });
        const sendCmtBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Gửi trao đổi');
        sendCmtBtn.type = 'button';
        sendCmtBtn.disabled = busy;
        sendCmtBtn.addEventListener('click', () => handleSubmitVatComment(req, cInput.value));
        cForm.append(cInput, sendCmtBtn);
        cmtBox.appendChild(cForm);
        item.appendChild(cmtBox);
      }

      list.appendChild(item);
    }

    wrap.appendChild(list);

    if (sliced.isProgressiveAll && sliced.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: sliced.remainingCount,
        batchSize: 100,
        unitLabel: 'hóa đơn',
        onLoadMore: () => {
          pageState.loadMore();
          render();
        }
      });
      if (moreBtn) wrap.appendChild(moreBtn);
    }

    // Bottom mint note card (Mẫu 4)
    const mintBox = el(doc, 'div', 'ops-fin-mint-note');
    mintBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Kế toán phát hành'),
      el(doc, 'div', 'ops-fin-mint-note-desc', 'Hóa đơn đã xuất: Sales chỉ xem, không sửa dữ liệu.')
    );
    wrap.appendChild(mintBox);
    return wrap;
  }

  function render() {
    if (destroyed) return;
    container.innerHTML = '';

    const head = el(doc, 'div', embeddedInReconcile ? 'ops-fin-m1-head is-embedded-reconcile' : 'ops-fin-m1-head');
    if (embeddedInReconcile) {
      head.style.margin = '0';
      head.style.padding = '0';
    }
    const titleCol = el(doc, 'div', '');
    if (embeddedInReconcile) {
      const ctxBadge = el(doc, 'div', 'ops-fin-pill-tag is-mint ops-inv-embedded-badge', 'Thuộc khu Đối soát \u2022 Hóa đơn VAT');
      ctxBadge.setAttribute('data-vat-reconcile-context', 'true');
      ctxBadge.style.display = 'inline-flex';
      ctxBadge.style.alignItems = 'center';
      ctxBadge.style.marginBottom = '4px';
      const embeddedTitle = el(doc, 'h2', 'ops-section-title', 'Hóa đơn (VAT)');
      embeddedTitle.style.margin = '0';
      const embeddedSub = el(doc, 'p', 'ops-fin-m1-sub', 'Một hồ sơ của mỗi đơn, đồng bộ trực tiếp trong khu Đối soát');
      embeddedSub.style.margin = '2px 0 0';
      titleCol.append(ctxBadge, embeddedTitle, embeddedSub);
    } else {
      titleCol.append(
        el(doc, 'h1', 'ops-fin-m1-title', 'Hóa đơn (VAT)'),
        el(doc, 'p', 'ops-fin-m1-sub', isTaxAccountant
          ? 'Kế toán Thuế (NV006) — Quản lý xuất hóa đơn VAT & đối chiếu TK Công ty (cô lập NET/Lợi nhuận)'
          : 'Một hồ sơ của mỗi đơn, dù mở từ hai vị trí')
      );
    }

    const actionsCol = el(doc, 'div', 'ops-fin-m1-head-actions');
    if (!isPaymentAccountant) {
      const exportBtn = el(
        doc,
        'button',
        'ops-btn ops-btn-outline ops-btn-sm',
        exportingExcel ? 'Đang xuất...' : 'Xuất Excel VAT 2 tab'
      );
      exportBtn.type = 'button';
      exportBtn.setAttribute('data-action', 'export-vat-excel-2tabs');
      exportBtn.disabled = loading || exportingExcel;
      exportBtn.addEventListener('click', handleExportVatExcel2Tabs);
      actionsCol.appendChild(exportBtn);
    }
    const canRequestVat75 = (isCheckboxRbacSource(actor?.rbacSource) && !actor?.pilotPersonaActive)
      ? Boolean(actor.canRequestVatInvoice === true || actor.canManageVatInvoice === true)
      : true;
    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.disabled = loading || busy;
    refreshBtn.addEventListener('click', () => loadAllData());
    if (canRequestVat75) {
      const toggleFormBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', formExpanded ? 'Thu gọn form VAT' : '+ Yêu cầu xuất VAT');
      toggleFormBtn.type = 'button';
      toggleFormBtn.addEventListener('click', () => {
        formExpanded = !formExpanded;
        render();
      });
      actionsCol.append(toggleFormBtn, refreshBtn);
    } else {
      actionsCol.append(refreshBtn);
    }

    head.append(titleCol, actionsCol);
    container.appendChild(head);

    if (isPaymentAccountant) {
      const roPay = el(doc, 'div', 'ops-fin-readonly-strip');
      roPay.setAttribute('data-readonly-finance', 'true');
      roPay.append(createInvIconSvg(doc, 'lock'), el(doc, 'span', '', 'Kế toán Thanh toán (NV007) không có quyền phát hành hóa đơn VAT'));
      container.appendChild(roPay);
    } else if (!isAccountant && (actor?.isSuperAdmin || actor?.isFounderViewer || actor?.isManager)) {
      const ro = el(doc, 'div', 'ops-fin-readonly-strip');
      ro.setAttribute('data-readonly-finance', 'true');
      ro.append(createInvIconSvg(doc, 'lock'), el(doc, 'span', '', 'Chế độ Chỉ xem (chỉ Kế toán Tổng hợp / Kế toán Thuế được xác minh & phát hành hóa đơn VAT)'));
      container.appendChild(ro);
    }

    if (loading) {
      container.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải danh sách yêu cầu hóa đơn...'));
      return;
    }

    if (loadError) {
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', loadError);
      const retry = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Thử lại');
      retry.type = 'button';
      retry.style.alignSelf = 'flex-start';
      retry.addEventListener('click', () => loadAllData());
      errBox.appendChild(retry);
      container.appendChild(errBox);
      return;
    }

    if (formExpanded) {
      container.appendChild(buildRequestFormCard());
    }
    container.appendChild(buildRequestsTableCard());
  }

  render();
  await loadAllData();
  if (formState.orderCode) {
    loadCustomerCompaniesForOrder(formState.orderCode);
  }
  return cleanup;
}
