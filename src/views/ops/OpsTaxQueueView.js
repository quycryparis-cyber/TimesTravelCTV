/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — Wave 1 w1-b1-tax-queue)
 * Tax Accountant VAT Workspace Module (src/views/ops/OpsTaxQueueView.js)
 *
 * Strictly 3 internal sub-tabs (NO Tax Report tab here — Tax Report lives inline on Tax Dashboard):
 *   1. Yêu cầu VAT (default: Còn mở · mọi kỳ, unified 4 open bucket counters Desktop & Mobile,
 *      read-only open before Tiếp nhận, 2-col Desktop / inline Mobile detail, editable Hạn nội bộ,
 *      neutral diff-check discussion + checked confirmation, Nhắc Sales web bell only,
 *      single 1-click "Xác nhận đã xuất VAT" with anti-double-click & retail support,
 *      and dedicated 1-tab Excel export ONLY for orders WITH VAT request)
 *   2. HĐ đầu ra (output VAT invoices list & upsert matching Excel Tab 4 columns)
 *   3. HĐ đầu vào (supplier input VAT invoices 0..N per order matching Excel Tab 3 columns)
 *
 * Hard Guarantees:
 *   - 0 NET / supplier cost / disbursement / payment voucher / profit / commission / CRM fields rendered
 *   - 0 hardcoded staff IDs (uses isTaxAccountantActorUi / dynamic role permissions)
 *   - 0 Unicode Emoji, 0 external CDN, lazy-loaded inside /KLV only (0 KB CTV isolation)
 */

import {
  OPS_TAX_CSS_CLASSES,
  VALID_MST_PLACEHOLDER,
  formatVndDots,
  parseVndDots,
  resolveOrderVatBadgeState,
  resolveVatOpenQueueBucket,
  validateVietnamTaxCodeStrictClient
} from '../../utils/OpsVatShared.js';
import {
  buildTaxOrderStatus1TabXlsx,
  triggerXlsxDownload
} from '../../utils/OpsXlsxBuilder.js';
import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import { OPS_UI_EVENTS } from '../../utils/OpsClient.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const TAX_QUEUE_SUBTABS = Object.freeze([
  Object.freeze({ key: 'requests', label: 'Yêu cầu VAT' }),
  Object.freeze({ key: 'output', label: 'HĐ đầu ra' }),
  Object.freeze({ key: 'input', label: 'HĐ đầu vào' })
]);

export const TAX_OPEN_QUEUE_BUCKETS = Object.freeze([
  Object.freeze({ key: 'unaccepted', label: 'Chưa tiếp nhận', desc: 'Mở xem chưa khóa Sales' }),
  Object.freeze({ key: 'sales_updated', label: 'Sales đã bổ sung', desc: 'Đã sửa sau khi trả lại' }),
  Object.freeze({ key: 'processing', label: 'Đang xử lý', desc: 'Đã khóa riêng yêu cầu VAT' }),
  Object.freeze({ key: 'waiting_sales', label: 'Chờ Sales', desc: 'Đã trả lại cho Sales bổ sung' })
]);

const TAX_BRANCH_OPTIONS = Object.freeze([
  Object.freeze({ value: 'ALL', label: 'Tất cả chi nhánh' }),
  Object.freeze({ value: 'VPHN', label: 'Hà Nội' }),
  Object.freeze({ value: 'VPDN', label: 'Đà Nẵng' }),
  Object.freeze({ value: 'VPPT', label: 'Phú Thọ' }),
  Object.freeze({ value: 'HQ', label: 'Trụ sở' })
]);

const RESTRICTED_FINANCIAL_KEYS = new Set([
  'totalNet',
  'unitNet',
  'netCost',
  'netPrice',
  'netPriceVnd',
  'actualPaid',
  'totalPayable',
  'remainingPayable',
  'supplierPaid',
  'orderProfit',
  'profit',
  'commission',
  'commissionAmount',
  'salesCommission',
  'paymentSchedules',
  'creditOffsetProposals',
  'pendingCreditOffsets',
  'hasPendingCreditOffset',
  'pendingCreditOffsetCount',
  'pendingCreditOffsetTotalVnd',
  'uncReminders',
  'disbursementRequests',
  'paymentVouchers',
  'crmCustomer',
  'rawBankTransactions',
  'bankStatement',
  'fundLedgers'
]);

const VAT_RATE_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: '-- Để trống --' }),
  Object.freeze({ value: '0', label: '0%' }),
  Object.freeze({ value: '0.05', label: '5%' }),
  Object.freeze({ value: '0.08', label: '8%' }),
  Object.freeze({ value: '0.1', label: '10%' })
]);

function getVnTodayIso() {
  const now = new Date();
  const vnMs = now.getTime() + (7 * 60 + now.getTimezoneOffset()) * 60000;
  const vn = new Date(vnMs);
  return `${vn.getFullYear()}-${String(vn.getMonth() + 1).padStart(2, '0')}-${String(vn.getDate()).padStart(2, '0')}`;
}

function normalizeIsoDateOnly(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
  }
  return '';
}

function parseIsoDayMs(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return ms;
}

function formatDateVi(raw) {
  const iso = normalizeIsoDateOnly(raw);
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function formatMoneyVnd(val, emptyFallback = '—') {
  if (val === null || val === undefined || val === '') return emptyFallback;
  const num = typeof val === 'number' ? val : parseVndDots(val);
  if (num === null || !Number.isFinite(num)) return emptyFallback;
  return `${formatVndDots(num)}đ`;
}

function foldSearch(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeBranchLabel(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const f = foldSearch(s);
  if (f === 'vphn' || f === 'hn' || f === 'ha noi') return 'Hà Nội';
  if (f === 'vpdn' || f === 'dn' || f === 'da nang') return 'Đà Nẵng';
  if (f === 'vppt' || f === 'pt' || f === 'phu tho') return 'Phú Thọ';
  if (f === 'hq' || f === 'tru so') return 'Trụ sở';
  return s;
}

function normalizeVatRateDecimal(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(String(raw).replace('%', '').trim());
  if (!Number.isFinite(n) || n < 0) return null;
  if (n > 1 && n <= 100) return Number((n / 100).toFixed(4));
  if (n >= 0 && n <= 1) return Number(n.toFixed(4));
  return null;
}

function formatVatRatePct(raw) {
  const dec = normalizeVatRateDecimal(raw);
  if (dec === null) return '—';
  const pct = Number((dec * 100).toFixed(2));
  return `${pct}%`;
}

/**
 * Strip any restricted financial/cost/profit/commission/CRM keys defensively before using records in UI.
 */
export function sanitizeTaxQueueRecord(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (RESTRICTED_FINANCIAL_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Resolve effective internal deadline without EVER fabricating today's date when all sources are empty.
 * Priority: internalDeadline -> dueDate -> checkOut -> serviceDate -> '' (none).
 */
export function resolveEffectiveInternalDeadlineUi(req = {}, todayIso = getVnTodayIso()) {
  const r = req && typeof req === 'object' ? req : {};
  let isoDate = '';
  let source = 'none';

  const manual = normalizeIsoDateOnly(r.internalDeadline || r.dueDate || '');
  if (manual) {
    isoDate = manual;
    source = 'manual';
  } else {
    const checkOut = normalizeIsoDateOnly(r.checkOut || r.orderCheckOut || '');
    if (checkOut) {
      isoDate = checkOut;
      source = 'checkout';
    } else {
      const svc = normalizeIsoDateOnly(r.serviceDate || r.orderServiceDate || '');
      if (svc) {
        isoDate = svc;
        source = 'service_date';
      }
    }
  }

  if (!isoDate) {
    return { isoDate: '', source: 'none', dueState: 'none', daysDiff: null, labelVi: 'Chưa có hạn' };
  }

  const targetMs = parseIsoDayMs(isoDate);
  const todayMs = parseIsoDayMs(todayIso);
  if (targetMs === null || todayMs === null) {
    return { isoDate, source, dueState: 'none', daysDiff: null, labelVi: formatDateVi(isoDate) };
  }

  const daysDiff = Math.round((targetMs - todayMs) / 86400000);
  if (daysDiff < 0) {
    return {
      isoDate,
      source,
      dueState: 'overdue',
      daysDiff,
      labelVi: `Quá hạn ${Math.abs(daysDiff)} ngày`
    };
  }
  if (daysDiff === 0) {
    return {
      isoDate,
      source,
      dueState: 'due_today',
      daysDiff: 0,
      labelVi: 'Đến hạn hôm nay'
    };
  }
  return {
    isoDate,
    source,
    dueState: 'upcoming',
    daysDiff,
    labelVi: formatDateVi(isoDate)
  };
}

function getDeadlineSourceHint(source) {
  if (source === 'manual') return 'Hạn nội bộ KT thuế đã chỉnh';
  if (source === 'checkout') return 'Mặc định theo ngày Check-out';
  if (source === 'service_date') return 'Mặc định theo ngày dịch vụ';
  return 'Chưa có ngày Check-out / ngày dịch vụ (không tự gán hạn)';
}

function normalizeQueueItem(raw = {}, todayIso = getVnTodayIso()) {
  const clean = sanitizeTaxQueueRecord(raw);
  const orderCode = String(clean.orderCode || clean.id || '').trim().toUpperCase();
  const requestId = String(clean.requestId || clean.reqId || (orderCode ? `VAT-${orderCode}` : '')).trim();
  const bucketInfo = resolveVatOpenQueueBucket(clean);
  const deadline = resolveEffectiveInternalDeadlineUi(clean, todayIso);
  const requestedBySales = clean.requestedBySales !== false;

  const rawRequested = clean.requestedAmount ?? clean.requestedInvoiceAmount ?? clean.invoiceAmount ?? clean.totalAmount ?? clean.amount;
  const parsedRequested = requestedBySales ? parseVndDots(rawRequested) : null;
  const totalReceivable = Math.max(0, parseVndDots(clean.totalReceivable ?? clean.orderTotalReceivable) ?? 0);

  const paymentSources = Array.isArray(clean.paymentSources)
    ? clean.paymentSources.filter(Boolean)
    : (clean.paymentSourcesLabel ? String(clean.paymentSourcesLabel).split(',').map((s) => s.trim()).filter(Boolean) : []);
  const payerNames = Array.isArray(clean.payerNames)
    ? clean.payerNames.filter(Boolean)
    : (clean.payerNamesLabel ? String(clean.payerNamesLabel).split(',').map((s) => s.trim()).filter(Boolean) : []);

  const isOrderCancelled = Boolean(
    clean.isOrderCancelled === true
    || clean.orderCancelled === true
    || String(clean.orderStatus || '').trim().toLowerCase() === 'cancelled'
    || String(clean.orderStatus || '').trim().toLowerCase() === 'canceled'
    || String(clean.status || '').trim().toLowerCase() === 'cancelled_order'
  );
  const isIssuedItem = bucketInfo.bucket === 'issued';
  const orderCancelledAfterIssue = Boolean(clean.orderCancelledAfterIssue === true || (isOrderCancelled && isIssuedItem));
  const canIssueNewVat = clean.canIssueNewVat !== undefined
    ? Boolean(clean.canIssueNewVat)
    : (!isOrderCancelled && !isIssuedItem);
  const resolvedInvoiceNumber = String(clean.invoiceNumber || clean.orderInvoiceNumber || '').trim();

  return {
    ...clean,
    orderCode,
    requestId,
    orderStatus: isOrderCancelled ? 'cancelled' : String(clean.orderStatus || 'confirmed').trim().toLowerCase(),
    isOrderCancelled,
    orderCancelled: isOrderCancelled,
    orderCancelledAfterIssue,
    canIssueNewVat,
    invoiceNumber: resolvedInvoiceNumber,
    requestedBySales,
    companyName: String(clean.companyName || clean.buyerName || clean.customerOrCompanyName || clean.guestRepName || '').trim(),
    guestRepName: String(clean.guestRepName || clean.customerName || '').trim(),
    taxCode: String(clean.taxCode || clean.mst || '').trim(),
    companyAddress: String(clean.companyAddress || clean.buyerAddress || '').trim(),
    buyerEmail: String(clean.buyerEmail || clean.receiverEmail || '').trim(),
    invoiceContent: String(clean.invoiceContent || clean.description || clean.serviceSummary || '').trim(),
    serviceSummary: String(clean.serviceSummary || clean.serviceName || clean.hotelName || '').trim(),
    roomSummary: String(clean.roomSummary || clean.roomName || '').trim(),
    branchCode: String(clean.branchCode || clean.branch || '').trim(),
    branchLabel: normalizeBranchLabel(clean.branchName || clean.branchCode || clean.branch || ''),
    salesName: String(clean.salesName || clean.createdByName || clean.requestedByName || clean.salesEmail || clean.createdBy || '').trim(),
    salesEmail: String(clean.salesEmail || clean.createdBy || clean.requestedBy || '').trim(),
    bookedDate: normalizeIsoDateOnly(clean.bookedDate || clean.bookingDate || clean.createdAt || ''),
    checkIn: normalizeIsoDateOnly(clean.checkIn || ''),
    checkOut: normalizeIsoDateOnly(clean.checkOut || ''),
    serviceDate: normalizeIsoDateOnly(clean.serviceDate || ''),
    note: String(clean.note || clean.salesNote || clean.effectiveNote || '').trim(),
    totalReceivable,
    requestedInvoiceAmount: parsedRequested,
    paymentSources,
    paymentSourcesLabel: clean.paymentSourcesLabel || paymentSources.join(', '),
    payerNames,
    payerNamesLabel: clean.payerNamesLabel || payerNames.join(', '),
    diffReasonChecked: clean.diffReasonChecked === true || clean.diffChecked === true,
    diffReasonNote: String(clean.diffReasonNote || clean.diffNote || '').trim(),
    comments: Array.isArray(clean.comments) ? clean.comments : [],
    lockVersion: Number.isFinite(Number(clean.lockVersion)) ? Math.floor(Number(clean.lockVersion)) : 0,
    updatedAt: String(clean.updatedAt || clean.createdAt || '').trim(),
    vatBucket: bucketInfo,
    deadline,
    isOpen: bucketInfo.isOpen
  };
}

export function sortVatQueueItems(items = [], sortKey = 'deadline_asc') {
  const list = [...(Array.isArray(items) ? items : [])];
  if (sortKey === 'updated_desc') {
    return list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }
  if (sortKey === 'amount_desc') {
    return list.sort((a, b) => {
      const av = a.requestedInvoiceAmount ?? a.totalReceivable ?? 0;
      const bv = b.requestedInvoiceAmount ?? b.totalReceivable ?? 0;
      return bv - av;
    });
  }
  // Default: nearest deadline first (overdue -> due_today -> upcoming asc -> no deadline last)
  return list.sort((a, b) => {
    const aIso = a.deadline?.isoDate || '';
    const bIso = b.deadline?.isoDate || '';
    if (aIso && bIso) {
      if (aIso !== bIso) return aIso.localeCompare(bIso);
    } else if (aIso && !bIso) {
      return -1;
    } else if (!aIso && bIso) {
      return 1;
    }
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
}

function createTaxIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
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
  if (kind === 'download') {
    addPath('M10 3.5v9M6.5 9.5L10 13l3.5-3.5M4 15.5h12');
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'bell') {
    addPath('M15 13H5l1.2-1.8V8.5a3.8 3.8 0 1 1 7.6 0v2.7L15 13zM8.5 15.8a1.8 1.8 0 0 0 3 0');
  } else if (kind === 'plus') {
    addPath('M10 4v12M4 10h12');
  } else if (kind === 'refresh') {
    addPath('M16 10a6 6 0 1 1-1.7-4.2L16 7.5M16 4v3.5h-3.5');
  } else if (kind === 'lock') {
    addPath('M6 9V6.8a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v5.8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z');
  }
  return svg;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') {
    node.textContent = String(text);
  }
  return node;
}

function canMutateTaxQueue(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.canPilotTestVatIssue === true) return true;
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return false;
  return true;
}

function getBucketDisplayLabel(bucketKey) {
  const found = TAX_OPEN_QUEUE_BUCKETS.find((b) => b.key === bucketKey);
  if (found) return found.label;
  if (bucketKey === 'issued') return 'Đã xuất';
  return 'Chưa yêu cầu';
}

function buildLocalVatRequestExportRow(item) {
  return {
    orderCode: item.orderCode,
    createdBy: item.salesEmail,
    createdByName: item.salesName,
    branchCode: item.branchCode,
    bookedDate: item.bookedDate,
    checkIn: item.checkIn,
    checkOut: item.checkOut,
    serviceDate: item.serviceDate,
    serviceSummary: item.serviceSummary,
    roomSummary: item.roomSummary,
    roomCountDisplay: item.roomCountDisplay ?? '',
    totalReceivable: item.totalReceivable,
    paymentSources: item.paymentSources,
    paymentSourcesLabel: item.paymentSourcesLabel,
    payerNames: item.payerNames,
    payerNamesLabel: item.payerNamesLabel,
    customerOrCompanyName: item.companyName || item.guestRepName,
    hasVatRequest: true,
    vatRequestLabel: 'Có',
    requestedInvoiceAmount: item.requestedInvoiceAmount,
    effectiveNote: item.note,
    vatStatusLabel: item.vatBucket?.labelVi || getBucketDisplayLabel(item.vatBucket?.bucket)
  };
}

/**
 * Render the 3-subtab Tax Accountant VAT Queue view.
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup function
 */
export async function renderOpsTaxQueueView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const client = ctx.client || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const allowMutate = canMutateTaxQueue(actor);

  let destroyed = false;
  const todayIso = normalizeIsoDateOnly(params.todayIso || '') || getVnTodayIso();

  // Sub-tab state (STRICTLY 3 tabs: requests | output | input)
  const validSubTabs = new Set(TAX_QUEUE_SUBTABS.map((t) => t.key));
  let activeSubTab = validSubTabs.has(params.initialSubTab) ? params.initialSubTab : 'requests';

  // Tab 1: Yêu cầu VAT state (Default: Còn mở · mọi kỳ)
  let queueItems = [];
  let retailUnrequestedItems = [];
  let loadingQueue = true;
  let queueError = '';
  let scopeFilter = params.initialBucket === 'issued' ? 'issued' : 'open_all_periods';
  let bucketFilter = params.initialBucket && ['unaccepted', 'sales_updated', 'processing', 'waiting_sales', 'issued'].includes(params.initialBucket)
    ? params.initialBucket
    : 'OPEN_ALL';
  let filterOverdue = params.filterOverdue === true;
  let filterDueToday = params.filterDueToday === true;
  let searchQuery = '';
  let branchFilter = 'ALL';
  let sortBy = 'deadline_asc';
  let expandedOrderCode = String(params.orderCode || '').trim().toUpperCase();
  let exportingRequests = false;
  let retailConfirmOpen = false;
  let retailOrderCodeInput = '';
  const openDiffOrderCodes = new Set();
  const openReturnOrderCodes = new Set();
  const confirmingOrderCodes = new Set();
  const confirmInvNoDraftByOrder = new Map();
  const inlineInvNoDraftByOrder = new Map();
  const busyActionKeys = new Set();
  const diffNoteDraftByOrder = new Map();
  const diffCheckedDraftByOrder = new Map();
  const returnReasonDraftByOrder = new Map();
  const deadlineDraftByOrder = new Map();
  const queuePageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  // Tab 2: HĐ đầu ra state
  let outputInvoices = [];
  let outputLoaded = false;
  let loadingOutput = false;
  let outputError = '';
  let outputSearch = '';
  let outputBranch = 'ALL';
  let outputFormOpen = false;
  let outputSaving = false;
  let outputFormError = '';
  let outputForm = createEmptyOutputForm();

  // Tab 3: HĐ đầu vào state
  let inputInvoices = [];
  let inputLoaded = false;
  let loadingInput = false;
  let inputError = '';
  let inputSearch = '';
  let inputBranch = 'ALL';
  let inputDocStatus = 'ALL';
  let inputFormOpen = false;
  let inputSaving = false;
  let inputFormError = '';
  let pendingDeleteInputId = '';
  let inputForm = createEmptyInputForm();

  function createEmptyOutputForm(src = null) {
    const r = src && typeof src === 'object' ? sanitizeTaxQueueRecord(src) : {};
    const dec = normalizeVatRateDecimal(r.vatRate);
    return {
      requestId: String(r.requestId || r.id || '').trim(),
      orderCode: String(r.orderCode || '').trim().toUpperCase(),
      branchCode: String(r.branchCode || r.branchName || '').trim(),
      invoiceNumber: String(r.invoiceNumber || '').trim(),
      issuedDate: normalizeIsoDateOnly(r.issuedDate || r.invoiceDate || ''),
      buyerName: String(r.buyerName || r.companyName || '').trim(),
      taxCode: String(r.taxCode || '').trim(),
      description: String(r.description || r.invoiceContent || '').trim(),
      amountBeforeVatText: r.amountBeforeVat !== null && r.amountBeforeVat !== undefined ? formatVndDots(r.amountBeforeVat) : '',
      vatRate: dec !== null ? String(dec) : '',
      totalAmountText: r.totalAmount !== null && r.totalAmount !== undefined ? formatVndDots(r.totalAmount) : '',
      note: String(r.note || '').trim()
    };
  }

  function createEmptyInputForm(src = null) {
    const r = src && typeof src === 'object' ? sanitizeTaxQueueRecord(src) : {};
    const dec = normalizeVatRateDecimal(r.vatRate);
    const st = String(r.docStatus || '').trim().toLowerCase();
    return {
      inputInvoiceId: String(r.inputInvoiceId || r.id || '').trim(),
      orderCode: String(r.orderCode || '').trim().toUpperCase(),
      branchCode: String(r.branchCode || r.branchName || '').trim(),
      supplierName: String(r.supplierName || '').trim(),
      invoiceNumber: String(r.invoiceNumber || '').trim(),
      invoiceDate: normalizeIsoDateOnly(r.invoiceDate || ''),
      supplierTaxCode: String(r.supplierTaxCode || r.taxCode || '').trim(),
      description: String(r.description || '').trim(),
      amountBeforeVatText: r.amountBeforeVat !== null && r.amountBeforeVat !== undefined ? formatVndDots(r.amountBeforeVat) : '',
      vatRate: dec !== null ? String(dec) : '',
      docStatus: st === 'missing' ? 'missing' : (st === 'received' ? 'received' : (r.invoiceNumber ? 'received' : 'missing')),
      note: String(r.note || '').trim()
    };
  }

  function dispatchNotificationSync() {
    try {
      if (globalThis?.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
        globalThis.window.dispatchEvent(new globalThis.window.CustomEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC));
      }
    } catch (_) {}
  }

  async function loadQueueData() {
    loadingQueue = true;
    queueError = '';
    render();
    try {
      let res = null;
      if (typeof client.listVatQueues === 'function') {
        res = await client.listVatQueues({ includeAllPeriods: true });
      } else if (typeof client.listInvoiceRequests === 'function') {
        res = await client.listInvoiceRequests({ includeAllPeriods: true });
      }
      if (destroyed) return;
      const rawReqList = Array.isArray(res?.requestedQueue)
        ? res.requestedQueue
        : (Array.isArray(res?.requests) ? res.requests : (Array.isArray(res?.items) ? res.items : []));
      const rawUnreqList = Array.isArray(res?.companyBankUnrequestedQueue) ? res.companyBankUnrequestedQueue : [];

      queueItems = rawReqList
        .map((r) => normalizeQueueItem(r, todayIso))
        .filter((r) => r.orderCode);
      retailUnrequestedItems = rawUnreqList
        .map((r) => normalizeQueueItem({ ...r, requestedBySales: false }, todayIso))
        .filter((r) => r.orderCode);

      // If opened with a specific orderCode that lives in queue or retail unrequested list, highlight it seamlessly
      if (expandedOrderCode) {
        const foundInReq = queueItems.find((x) => x.orderCode === expandedOrderCode);
        if (foundInReq) {
          if (foundInReq.vatBucket.bucket === 'issued') {
            scopeFilter = 'issued';
            bucketFilter = 'issued';
          }
        } else {
          const foundRetail = retailUnrequestedItems.find((x) => x.orderCode === expandedOrderCode);
          if (foundRetail) {
            retailConfirmOpen = true;
            retailOrderCodeInput = foundRetail.orderCode;
          }
        }
      }
    } catch (err) {
      if (destroyed) return;
      queueError = err?.message || 'Không thể tải hàng chờ yêu cầu VAT.';
    } finally {
      loadingQueue = false;
      if (!destroyed) render();
    }
  }

  async function loadOutputInvoices() {
    loadingOutput = true;
    outputError = '';
    render();
    try {
      const res = typeof client.listTaxOutputInvoices === 'function'
        ? await client.listTaxOutputInvoices({ branchCode: outputBranch !== 'ALL' ? outputBranch : '' })
        : { items: [] };
      if (destroyed) return;
      const raw = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.rows) ? res.rows : (Array.isArray(res?.invoices) ? res.invoices : []));
      outputInvoices = raw.map((r) => sanitizeTaxQueueRecord(r));
      outputLoaded = true;
    } catch (err) {
      if (destroyed) return;
      outputError = err?.message || 'Không thể tải danh sách hóa đơn đầu ra.';
    } finally {
      loadingOutput = false;
      if (!destroyed) render();
    }
  }

  async function loadInputInvoices() {
    loadingInput = true;
    inputError = '';
    render();
    try {
      const res = typeof client.listTaxInputInvoices === 'function'
        ? await client.listTaxInputInvoices({ branchCode: inputBranch !== 'ALL' ? inputBranch : '' })
        : { items: [] };
      if (destroyed) return;
      const raw = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.rows) ? res.rows : (Array.isArray(res?.invoices) ? res.invoices : []));
      inputInvoices = raw.map((r) => sanitizeTaxQueueRecord(r));
      inputLoaded = true;
    } catch (err) {
      if (destroyed) return;
      inputError = err?.message || 'Không thể tải danh sách hóa đơn đầu vào.';
    } finally {
      loadingInput = false;
      if (!destroyed) render();
    }
  }

  function updateLocalItem(orderCode, updater) {
    const code = String(orderCode || '').trim().toUpperCase();
    let updated = false;
    queueItems = queueItems.map((item) => {
      if (item.orderCode !== code) return item;
      updated = true;
      return normalizeQueueItem(updater(item), todayIso);
    });
    if (!updated) {
      const retail = retailUnrequestedItems.find((x) => x.orderCode === code);
      if (retail) {
        const nextRetail = normalizeQueueItem(updater(retail), todayIso);
        retailUnrequestedItems = retailUnrequestedItems.filter((x) => x.orderCode !== code);
        queueItems = [nextRetail, ...queueItems];
      }
    }
  }

  function computeQueueCounts() {
    const counts = {
      openAll: 0,
      unaccepted: 0,
      sales_updated: 0,
      processing: 0,
      waiting_sales: 0,
      issued: 0,
      overdue: 0,
      dueToday: 0
    };
    for (const item of queueItems) {
      const b = item.vatBucket.bucket;
      if (b === 'unaccepted' || b === 'sales_updated' || b === 'processing' || b === 'waiting_sales') {
        counts.openAll += 1;
        counts[b] += 1;
        if (item.deadline.dueState === 'overdue') counts.overdue += 1;
        else if (item.deadline.dueState === 'due_today') counts.dueToday += 1;
      } else if (b === 'issued') {
        counts.issued += 1;
      }
    }
    return counts;
  }

  function getFilteredQueueItems() {
    const qNorm = foldSearch(searchQuery);
    const wantBranch = branchFilter !== 'ALL' ? foldSearch(normalizeBranchLabel(branchFilter)) : '';

    const filtered = queueItems.filter((item) => {
      const b = item.vatBucket.bucket;
      if (bucketFilter === 'OPEN_ALL') {
        if (!item.isOpen) return false;
      } else if (bucketFilter === 'ALL') {
        // show both open & issued
      } else if (b !== bucketFilter) {
        return false;
      }

      if (filterOverdue && item.deadline.dueState !== 'overdue') return false;
      if (filterDueToday && item.deadline.dueState !== 'due_today') return false;

      if (wantBranch) {
        const itemBranch = foldSearch(item.branchLabel || item.branchCode);
        if (itemBranch !== wantBranch) return false;
      }

      if (qNorm) {
        const hay = foldSearch([
          item.orderCode,
          item.companyName,
          item.guestRepName,
          item.taxCode,
          item.salesName,
          item.serviceSummary,
          item.payerNamesLabel
        ].join(' '));
        if (!hay.includes(qNorm)) return false;
      }
      return true;
    });

    return sortVatQueueItems(filtered, sortBy);
  }

  /* ==================== ACTION HANDLERS (TAB 1) ==================== */

  async function handleAcceptRequest(item) {
    if (!allowMutate || busyActionKeys.has(`accept_${item.orderCode}`)) return;
    if (typeof client.acceptVatInvoice !== 'function') {
      toast('Chưa kết nối API tiếp nhận yêu cầu VAT.', 'error');
      return;
    }
    busyActionKeys.add(`accept_${item.orderCode}`);
    render();
    try {
      const res = await client.acceptVatInvoice({
        reqId: item.requestId,
        requestId: item.requestId,
        orderCode: item.orderCode,
        expectedLockVersion: item.lockVersion
      });
      if (destroyed) return;
      const srv = res?.request && typeof res.request === 'object' ? res.request : {};
      updateLocalItem(item.orderCode, (cur) => ({
        ...cur,
        ...srv,
        status: 'processing',
        vatStatus: 'processing',
        resubmittedAfterReturn: false,
        canEditBySales: false,
        lockVersion: Number.isFinite(Number(srv.lockVersion)) ? Number(srv.lockVersion) : cur.lockVersion + 1
      }));
      toast(`Đã tiếp nhận ${item.orderCode} — khóa riêng yêu cầu VAT (không khóa toàn đơn).`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể tiếp nhận yêu cầu VAT.', 'error');
    } finally {
      busyActionKeys.delete(`accept_${item.orderCode}`);
      if (!destroyed) render();
    }
  }

  async function handleReturnToSales(item) {
    if (!allowMutate || busyActionKeys.has(`return_${item.orderCode}`)) return;
    const reason = String(returnReasonDraftByOrder.get(item.orderCode) || '').trim();
    if (!reason) {
      toast('Vui lòng nhập lý do cần Sales bổ sung trước khi trả lại.', 'error');
      return;
    }
    if (typeof client.returnVatInvoice !== 'function') {
      toast('Chưa kết nối API trả Sales bổ sung.', 'error');
      return;
    }
    busyActionKeys.add(`return_${item.orderCode}`);
    render();
    try {
      const res = await client.returnVatInvoice({
        reqId: item.requestId,
        requestId: item.requestId,
        orderCode: item.orderCode,
        reason,
        expectedLockVersion: item.lockVersion
      });
      if (destroyed) return;
      const srv = res?.request && typeof res.request === 'object' ? res.request : {};
      updateLocalItem(item.orderCode, (cur) => ({
        ...cur,
        ...srv,
        status: 'returned',
        vatStatus: 'returned',
        returnReason: reason,
        resubmittedAfterReturn: false,
        canEditBySales: true,
        lockVersion: Number.isFinite(Number(srv.lockVersion)) ? Number(srv.lockVersion) : cur.lockVersion + 1
      }));
      openReturnOrderCodes.delete(item.orderCode);
      returnReasonDraftByOrder.delete(item.orderCode);
      dispatchNotificationSync();
      toast(`Đã trả ${item.orderCode} cho Sales bổ sung — mở lại quyền sửa yêu cầu VAT.`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể trả yêu cầu VAT cho Sales.', 'error');
    } finally {
      busyActionKeys.delete(`return_${item.orderCode}`);
      if (!destroyed) render();
    }
  }

  async function handleSaveInternalDeadline(item) {
    if (!allowMutate || busyActionKeys.has(`deadline_${item.orderCode}`)) return;
    const nextDeadline = normalizeIsoDateOnly(deadlineDraftByOrder.get(item.orderCode) ?? item.deadline.isoDate);
    if (typeof client.updateVatInternalDeadline !== 'function') {
      toast('Chưa kết nối API cập nhật hạn nội bộ.', 'error');
      return;
    }
    busyActionKeys.add(`deadline_${item.orderCode}`);
    render();
    try {
      const res = await client.updateVatInternalDeadline({
        orderCode: item.orderCode,
        requestId: item.requestId,
        internalDeadline: nextDeadline,
        expectedLockVersion: item.lockVersion
      });
      if (destroyed) return;
      const srv = res?.request && typeof res.request === 'object' ? res.request : {};
      updateLocalItem(item.orderCode, (cur) => ({
        ...cur,
        ...srv,
        internalDeadline: nextDeadline,
        dueDate: nextDeadline,
        lockVersion: Number.isFinite(Number(srv.lockVersion)) ? Number(srv.lockVersion) : cur.lockVersion + 1
      }));
      toast(nextDeadline ? `Đã lưu hạn nội bộ ${formatDateVi(nextDeadline)} cho ${item.orderCode}.` : `Đã xóa hạn nội bộ thủ công của ${item.orderCode}.`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể lưu hạn nội bộ.', 'error');
    } finally {
      busyActionKeys.delete(`deadline_${item.orderCode}`);
      if (!destroyed) render();
    }
  }

  async function handleSaveDiffReason(item) {
    if (!allowMutate || busyActionKeys.has(`diff_${item.orderCode}`)) return;
    if (typeof client.checkVatDiffReason !== 'function') {
      toast('Chưa kết nối API xác nhận lý do chênh lệch.', 'error');
      return;
    }
    const checked = diffCheckedDraftByOrder.has(item.orderCode)
      ? Boolean(diffCheckedDraftByOrder.get(item.orderCode))
      : Boolean(item.diffReasonChecked);
    const note = String(diffNoteDraftByOrder.has(item.orderCode) ? diffNoteDraftByOrder.get(item.orderCode) : item.diffReasonNote).trim();
    busyActionKeys.add(`diff_${item.orderCode}`);
    render();
    try {
      const res = await client.checkVatDiffReason({
        orderCode: item.orderCode,
        requestId: item.requestId,
        checked,
        note,
        expectedLockVersion: item.lockVersion
      });
      if (destroyed) return;
      const srv = res?.request && typeof res.request === 'object' ? res.request : {};
      updateLocalItem(item.orderCode, (cur) => ({
        ...cur,
        ...srv,
        diffReasonChecked: checked,
        diffReasonNote: note,
        comments: Array.isArray(srv.comments) ? srv.comments : (
          note && note !== cur.diffReasonNote
            ? [...cur.comments, { text: note, authorName: actor.name || 'KT thuế', createdAt: new Date().toISOString() }]
            : cur.comments
        ),
        lockVersion: Number.isFinite(Number(srv.lockVersion)) ? Number(srv.lockVersion) : cur.lockVersion + 1
      }));
      toast(checked ? `Đã đánh dấu kiểm tra lý do chênh lệch cho ${item.orderCode}.` : `Đã lưu trao đổi lý do chênh lệch cho ${item.orderCode}.`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể lưu kiểm tra lý do chênh lệch.', 'error');
    } finally {
      busyActionKeys.delete(`diff_${item.orderCode}`);
      if (!destroyed) render();
    }
  }

  async function handleRemindSales(item) {
    if (!allowMutate || busyActionKeys.has(`remind_${item.orderCode}`)) return;
    if (typeof client.remindVatSales !== 'function') {
      toast('Chưa kết nối API nhắc Sales.', 'error');
      return;
    }
    busyActionKeys.add(`remind_${item.orderCode}`);
    render();
    try {
      await client.remindVatSales({
        orderCode: item.orderCode,
        requestId: item.requestId,
        message: `KT thuế nhắc kiểm tra / bổ sung hồ sơ VAT đơn ${item.orderCode}.`
      });
      if (destroyed) return;
      dispatchNotificationSync();
      toast(`Đã gửi nhắc Sales qua chuông thông báo web cho đơn ${item.orderCode}.`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể gửi nhắc Sales.', 'error');
    } finally {
      busyActionKeys.delete(`remind_${item.orderCode}`);
      if (!destroyed) render();
    }
  }

  /**
   * Single 1-click "Xác nhận đã xuất VAT":
   * - Anti-double-click in-flight Set lock + immediate disabled state
   * - Does NOT require manual Invoice Number / Invoice Date / PDF
   * - Supports both Sales VAT requests AND retail orders without Sales request
   */
  async function handleConfirmVatIssued({ orderCode, requestId = '', expectedLockVersion = undefined, requestedBySales = true }) {
    const code = String(orderCode || '').trim().toUpperCase();
    if (!allowMutate || !code || confirmingOrderCodes.has(code)) return;
    if (typeof client.confirmVatIssued !== 'function') {
      toast('Chưa kết nối API xác nhận đã xuất VAT.', 'error');
      return;
    }
    confirmingOrderCodes.add(code);
    render();
    try {
      const res = await client.confirmVatIssued({
        orderCode: code,
        ...(requestId ? { requestId } : {}),
        ...(expectedLockVersion !== undefined ? { expectedLockVersion } : {}),
        ...(String(confirmInvNoDraftByOrder.get(code) || '').trim()
          ? { invoiceNumber: String(confirmInvNoDraftByOrder.get(code)).trim() }
          : {})
      });
      if (destroyed) return;
      const srv = res?.request && typeof res.request === 'object' ? res.request : {};
      const confirmedInvNo = String(srv.invoiceNumber || confirmInvNoDraftByOrder.get(code) || '').trim();
      confirmInvNoDraftByOrder.delete(code);
      const nowIso = srv.vatConfirmedAt || new Date().toISOString();
      const existsInQueue = queueItems.some((x) => x.orderCode === code);
      if (existsInQueue) {
        updateLocalItem(code, (cur) => ({
          ...cur,
          ...srv,
          invoiceNumber: confirmedInvNo || cur.invoiceNumber || '',
          status: 'issued',
          vatStatus: 'issued',
          resubmittedAfterReturn: false,
          vatConfirmedAt: nowIso,
          vatConfirmedByName: srv.vatConfirmedByName || actor.name || '',
          lockVersion: Number.isFinite(Number(srv.lockVersion)) ? Number(srv.lockVersion) : cur.lockVersion + 1
        }));
      } else {
        const nextRetail = normalizeQueueItem({
          ...srv,
          orderCode: code,
          requestId: srv.requestId || `VAT-${code}`,
          invoiceNumber: confirmedInvNo,
          requestedBySales: srv.requestedBySales !== undefined ? srv.requestedBySales : requestedBySales,
          status: 'issued',
          vatStatus: 'issued',
          vatConfirmedAt: nowIso,
          vatConfirmedByName: srv.vatConfirmedByName || actor.name || ''
        }, todayIso);
        retailUnrequestedItems = retailUnrequestedItems.filter((x) => x.orderCode !== code);
        queueItems = [nextRetail, ...queueItems];
      }
      retailConfirmOpen = false;
      retailOrderCodeInput = '';
      outputLoaded = false; // refresh HĐ đầu ra on next switch
      dispatchNotificationSync();
      toast(
        res?.alreadyIssued
          ? `Đơn ${code} đã được xác nhận xuất VAT trước đó.`
          : `Đã xác nhận xuất VAT cho đơn ${code} (nhãn VAT chuyển đỏ và đã báo chuông Sales).`,
        'success'
      );
    } catch (err) {
      if (!destroyed) toast(err?.message || `Không thể xác nhận đã xuất VAT cho đơn ${code}.`, 'error');
    } finally {
      confirmingOrderCodes.delete(code);
      if (!destroyed) render();
    }
  }

  async function handleSaveInlineInvoiceNumber(itemOrRow, nextNumberRaw, { fromOutputTab = false } = {}) {
    const code = String(itemOrRow?.orderCode || '').trim().toUpperCase();
    const nextNumber = String(nextNumberRaw || '').trim();
    if (!allowMutate || !code) return;
    if (!nextNumber || /^[0\-\s._/]+$/.test(nextNumber)) {
      toast('Vui lòng nhập số hóa đơn hợp lệ (không bỏ trống hoặc toàn số 0).', 'error');
      return;
    }
    const busyKey = `invno_${code}`;
    if (busyActionKeys.has(busyKey)) return;
    busyActionKeys.add(busyKey);
    render();
    try {
      if (typeof client.upsertTaxOutputInvoice === 'function') {
        await client.upsertTaxOutputInvoice({
          requestId: itemOrRow.requestId || `VAT-${code}`,
          orderCode: code,
          invoiceNumber: nextNumber,
          buyerName: itemOrRow.buyerName || itemOrRow.companyName || '',
          taxCode: itemOrRow.taxCode || ''
        });
      } else if (typeof client.confirmVatIssued === 'function') {
        await client.confirmVatIssued({
          orderCode: code,
          requestId: itemOrRow.requestId || `VAT-${code}`,
          invoiceNumber: nextNumber
        });
      } else {
        throw new Error('Chưa kết nối API lưu số hóa đơn.');
      }
      if (destroyed) return;
      inlineInvNoDraftByOrder.delete(code);
      updateLocalItem(code, (cur) => ({ ...cur, invoiceNumber: nextNumber }));
      outputInvoices = outputInvoices.map((r) => (
        String(r.orderCode || '').toUpperCase() === code ? { ...r, invoiceNumber: nextNumber } : r
      ));
      if (!fromOutputTab) outputLoaded = false;
      toast(`Đã lưu số hóa đơn ${nextNumber} cho đơn ${code}.`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể lưu số hóa đơn.', 'error');
    } finally {
      busyActionKeys.delete(busyKey);
      if (!destroyed) render();
    }
  }

  async function handleExportVatRequestsExcel() {
    if (exportingRequests) return;
    exportingRequests = true;
    render();
    try {
      const filters = {
        onlyVatRequested: true,
        ...(branchFilter !== 'ALL' ? { branchCode: branchFilter } : {}),
        ...(bucketFilter !== 'OPEN_ALL' && bucketFilter !== 'ALL' ? { vatBucket: bucketFilter } : {}),
        ...(searchQuery.trim() ? { q: searchQuery.trim() } : {})
      };
      let rows = [];
      let fileName = `YeuCauVAT_TimesTravel_${todayIso}.xlsx`;
      let periodLabel = 'Mọi kỳ (Có yêu cầu VAT)';
      if (typeof client.exportVatRequests1Tab === 'function') {
        const res = await client.exportVatRequests1Tab(filters);
        rows = Array.isArray(res?.rows) ? res.rows.filter((r) => r && r.hasVatRequest !== false) : [];
        if (res?.fileName) fileName = res.fileName;
        if (res?.periodLabel) periodLabel = res.periodLabel;
      } else {
        rows = getFilteredQueueItems()
          .filter((item) => item.requestedBySales !== false)
          .map(buildLocalVatRequestExportRow);
      }
      const xlsxBytes = buildTaxOrderStatus1TabXlsx({
        rows,
        periodLabel,
        sheetName: 'Tình trạng đơn'
      });
      triggerXlsxDownload(xlsxBytes, fileName);
      toast(`Đã xuất Excel ${rows.length} đơn có yêu cầu VAT.`, 'success');
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể xuất Excel yêu cầu VAT.', 'error');
    } finally {
      exportingRequests = false;
      if (!destroyed) render();
    }
  }

  /* ==================== ACTION HANDLERS (TAB 2 & TAB 3) ==================== */

  async function handleSaveOutputInvoice(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (!allowMutate || outputSaving) return;
    outputFormError = '';

    const orderCode = String(outputForm.orderCode || '').trim().toUpperCase();
    if (!orderCode) {
      outputFormError = 'Vui lòng nhập Mã đơn cho hóa đơn đầu ra.';
      render();
      return;
    }
    const taxCodeClean = String(outputForm.taxCode || '').trim();
    if (taxCodeClean) {
      const mstRes = validateVietnamTaxCodeStrictClient(taxCodeClean);
      if (!mstRes.ok) {
        outputFormError = mstRes.message;
        render();
        return;
      }
    }
    const amtBefore = parseVndDots(outputForm.amountBeforeVatText);
    const rateDec = normalizeVatRateDecimal(outputForm.vatRate);
    const explicitTotal = parseVndDots(outputForm.totalAmountText);
    const vatAmount = (amtBefore !== null && rateDec !== null) ? Math.round(amtBefore * rateDec) : null;
    const totalAmount = (amtBefore !== null && vatAmount !== null) ? (amtBefore + vatAmount) : explicitTotal;

    if (typeof client.upsertTaxOutputInvoice !== 'function') {
      outputFormError = 'Chưa kết nối API lưu hóa đơn đầu ra.';
      render();
      return;
    }

    outputSaving = true;
    render();
    try {
      const payload = {
        ...(outputForm.requestId ? { requestId: outputForm.requestId } : {}),
        orderCode,
        branchCode: outputForm.branchCode.trim(),
        invoiceNumber: outputForm.invoiceNumber.trim(),
        issuedDate: normalizeIsoDateOnly(outputForm.issuedDate),
        invoiceDate: normalizeIsoDateOnly(outputForm.issuedDate),
        buyerName: outputForm.buyerName.trim(),
        companyName: outputForm.buyerName.trim(),
        taxCode: taxCodeClean,
        description: outputForm.description.trim(),
        invoiceContent: outputForm.description.trim(),
        amountBeforeVat: amtBefore,
        vatRate: rateDec,
        vatAmount,
        totalAmount,
        note: outputForm.note.trim()
      };
      const res = await client.upsertTaxOutputInvoice(payload);
      if (destroyed) return;
      const saved = sanitizeTaxQueueRecord(res?.invoice || res?.item || res?.request || payload);
      const savedKey = String(saved.requestId || saved.orderCode || orderCode).toUpperCase();
      const idx = outputInvoices.findIndex((x) => String(x.requestId || x.orderCode || '').toUpperCase() === savedKey);
      if (idx >= 0) outputInvoices[idx] = saved;
      else outputInvoices = [saved, ...outputInvoices];
      outputFormOpen = false;
      outputForm = createEmptyOutputForm();
      toast(`Đã lưu hóa đơn đầu ra cho đơn ${orderCode}.`, 'success');
    } catch (err) {
      if (!destroyed) outputFormError = err?.message || 'Không thể lưu hóa đơn đầu ra.';
    } finally {
      outputSaving = false;
      if (!destroyed) render();
    }
  }

  async function handleSaveInputInvoice(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (!allowMutate || inputSaving) return;
    inputFormError = '';

    const orderCode = String(inputForm.orderCode || '').trim().toUpperCase();
    const supplierName = String(inputForm.supplierName || '').trim();
    if (!orderCode && !supplierName) {
      inputFormError = 'Vui lòng nhập Mã đơn hoặc Tên NCC trên hóa đơn.';
      render();
      return;
    }
    const taxCodeClean = String(inputForm.supplierTaxCode || '').trim();
    if (taxCodeClean) {
      const mstRes = validateVietnamTaxCodeStrictClient(taxCodeClean);
      if (!mstRes.ok) {
        inputFormError = mstRes.message;
        render();
        return;
      }
    }
    const amtBefore = parseVndDots(inputForm.amountBeforeVatText);
    const rateDec = normalizeVatRateDecimal(inputForm.vatRate);
    const vatAmount = (amtBefore !== null && rateDec !== null) ? Math.round(amtBefore * rateDec) : null;
    const totalAmount = (amtBefore !== null && vatAmount !== null) ? (amtBefore + vatAmount) : null;

    if (typeof client.upsertTaxInputInvoice !== 'function') {
      inputFormError = 'Chưa kết nối API lưu hóa đơn đầu vào.';
      render();
      return;
    }

    inputSaving = true;
    render();
    try {
      const payload = {
        ...(inputForm.inputInvoiceId ? { inputInvoiceId: inputForm.inputInvoiceId } : {}),
        orderCode,
        branchCode: inputForm.branchCode.trim(),
        supplierName,
        invoiceNumber: inputForm.invoiceNumber.trim(),
        invoiceDate: normalizeIsoDateOnly(inputForm.invoiceDate),
        supplierTaxCode: taxCodeClean,
        description: inputForm.description.trim(),
        amountBeforeVat: amtBefore,
        vatRate: rateDec,
        vatAmount,
        totalAmount,
        docStatus: inputForm.docStatus === 'received' ? 'received' : 'missing',
        note: inputForm.note.trim()
      };
      const res = await client.upsertTaxInputInvoice(payload);
      if (destroyed) return;
      const saved = sanitizeTaxQueueRecord(res?.invoice || res?.item || { ...payload, inputInvoiceId: payload.inputInvoiceId || `TIN-${Date.now()}` });
      const savedId = String(saved.inputInvoiceId || saved.id || '').trim();
      const idx = inputInvoices.findIndex((x) => String(x.inputInvoiceId || x.id || '').trim() === savedId);
      if (idx >= 0) inputInvoices[idx] = saved;
      else inputInvoices = [saved, ...inputInvoices];
      inputFormOpen = false;
      inputForm = createEmptyInputForm();
      toast(`Đã lưu hóa đơn đầu vào${orderCode ? ` đơn ${orderCode}` : ''}.`, 'success');
    } catch (err) {
      if (!destroyed) inputFormError = err?.message || 'Không thể lưu hóa đơn đầu vào.';
    } finally {
      inputSaving = false;
      if (!destroyed) render();
    }
  }

  async function handleDeleteInputInvoice(inputInvoiceId) {
    if (!allowMutate || !inputInvoiceId) return;
    if (typeof client.deleteTaxInputInvoice !== 'function') {
      toast('Chưa kết nối API xóa hóa đơn đầu vào.', 'error');
      return;
    }
    try {
      await client.deleteTaxInputInvoice({ inputInvoiceId });
      if (destroyed) return;
      inputInvoices = inputInvoices.filter((x) => String(x.inputInvoiceId || x.id || '').trim() !== inputInvoiceId);
      pendingDeleteInputId = '';
      toast('Đã xóa chứng từ hóa đơn đầu vào.', 'success');
      render();
    } catch (err) {
      if (!destroyed) toast(err?.message || 'Không thể xóa hóa đơn đầu vào.', 'error');
    }
  }

  /* ==================== RENDERERS ==================== */

  function renderVatBadge(item) {
    const state = resolveOrderVatBadgeState({
      vatStatus: item.vatBucket?.bucket === 'issued' ? 'issued' : (item.status || item.vatStatus),
      vatConfirmedAt: item.vatConfirmedAt,
      invoiceNumber: item.invoiceNumber,
      needsInvoice: item.requestedBySales !== false,
      hasVatRequest: item.requestedBySales !== false,
      invoiceRequestId: item.requestId
    });
    if (!state.visible) return null;
    const badge = el(doc, 'span', state.className, state.label);
    badge.title = state.title;
    badge.setAttribute('data-vat-badge-variant', state.variant);
    return badge;
  }

  function renderDetailPanel(item) {
    const panel = el(doc, 'div', 'ops-tax-detail-panel');
    panel.setAttribute('data-tax-detail-panel', item.orderCode);

    const bKey = item.vatBucket.bucket;
    const isIssued = bKey === 'issued';
    const isLockedForSales = bKey === 'processing' || isIssued;

    // Lock status indicator bar
    const lockBar = el(doc, 'div', 'ops-tax-detail-lock-bar');
    const lockText = el(doc, 'span', '');
    if (isIssued) {
      lockText.textContent = `Đã xác nhận xuất VAT${item.vatConfirmedAt ? ` (${formatDateVi(item.vatConfirmedAt)})` : ''}${item.vatConfirmedByName ? ` · ${item.vatConfirmedByName}` : ''}`;
    } else if (bKey === 'processing') {
      lockText.textContent = 'Đã tiếp nhận — khóa riêng yêu cầu VAT đối với Sales (không khóa toàn đơn).';
    } else if (bKey === 'waiting_sales') {
      lockText.textContent = 'Đã trả Sales bổ sung — yêu cầu VAT đang mở cho Sales cập nhật lại.';
    } else {
      lockText.textContent = 'Đang mở xem — chưa khóa quyền chỉnh sửa yêu cầu VAT của Sales cho đến khi bấm Tiếp nhận.';
    }
    lockBar.appendChild(lockText);
    const lockTag = el(doc, 'span', `ops-tax-pill ops-tax-pill--${bKey}`, getBucketDisplayLabel(bKey));
    lockTag.setAttribute('data-tax-lock-state', isLockedForSales ? 'locked' : 'unlocked');
    lockBar.appendChild(lockTag);
    panel.appendChild(lockBar);

    // 2-Column Grid: Thông tin xuất hóa đơn | Đối chiếu số tiền
    const grid = el(doc, 'div', OPS_TAX_CSS_CLASSES.detailGrid2Col);
    grid.setAttribute('data-tax-detail-grid', '2col');

    // Column 1: Thông tin xuất hóa đơn
    const colLeft = el(doc, 'section', 'ops-tax-detail-col');
    colLeft.setAttribute('data-tax-col', 'invoice-info');
    colLeft.appendChild(el(doc, 'h4', 'ops-tax-detail-col-title', 'Thông tin xuất hóa đơn'));

    const kvLeft = el(doc, 'div', 'ops-tax-kv-list');
    const addKv = (parent, label, val) => {
      parent.appendChild(el(doc, 'div', 'ops-tax-kv-label', label));
      parent.appendChild(el(doc, 'div', 'ops-tax-kv-val', val || '—'));
    };
    addKv(kvLeft, 'Đơn vị / Người mua', item.companyName || item.guestRepName || 'Khách lẻ');
    addKv(kvLeft, 'Mã số thuế', item.taxCode ? `${item.taxCode}${item.verifiedGdt ? ' (Đã xác thực GDT)' : ''}` : 'Chưa có MST');
    addKv(kvLeft, 'Địa chỉ', item.companyAddress || '—');
    addKv(kvLeft, 'Email nhận HĐ', item.buyerEmail || '—');
    addKv(kvLeft, 'Nội dung hóa đơn', item.invoiceContent || item.serviceSummary || '—');
    kvLeft.appendChild(el(doc, 'div', 'ops-tax-kv-label', 'Số hóa đơn'));
    const invNoValCell = el(doc, 'div', 'ops-tax-kv-val');
    if (item.invoiceNumber) {
      invNoValCell.setAttribute('data-tax-detail-invoice-no', item.invoiceNumber);
      invNoValCell.textContent = item.invoiceNumber;
    } else if (isIssued) {
      const missSpan = el(doc, 'span', '', 'Chưa nhập số HĐ');
      missSpan.setAttribute('data-tax-missing-invoice-no', item.orderCode);
      missSpan.style.color = '#B91C1C';
      missSpan.style.fontWeight = '600';
      invNoValCell.appendChild(missSpan);
      if (allowMutate) {
        const inlineWrap = el(doc, 'div', 'ops-tax-action-group');
        inlineWrap.style.marginTop = '4px';
        const inlineInp = el(doc, 'input', 'ops-tax-input');
        inlineInp.type = 'text';
        inlineInp.style.maxWidth = '150px';
        inlineInp.placeholder = 'Nhập số HĐ...';
        inlineInp.value = inlineInvNoDraftByOrder.get(item.orderCode) || '';
        inlineInp.setAttribute('data-tax-inline-invoice-no', item.orderCode);
        inlineInp.addEventListener('input', () => {
          inlineInvNoDraftByOrder.set(item.orderCode, inlineInp.value);
        });
        const inlineSaveBtn = el(
          doc,
          'button',
          'ops-tax-btn ops-tax-btn--primary',
          busyActionKeys.has(`invno_${item.orderCode}`) ? 'Đang lưu...' : 'Lưu số HĐ'
        );
        inlineSaveBtn.type = 'button';
        inlineSaveBtn.disabled = busyActionKeys.has(`invno_${item.orderCode}`);
        inlineSaveBtn.setAttribute('data-tax-inline-invoice-save', item.orderCode);
        inlineSaveBtn.addEventListener('click', () => handleSaveInlineInvoiceNumber(item, inlineInvNoDraftByOrder.get(item.orderCode) || inlineInp.value));
        inlineWrap.appendChild(inlineInp);
        inlineWrap.appendChild(inlineSaveBtn);
        invNoValCell.appendChild(inlineWrap);
      }
    } else {
      invNoValCell.textContent = '—';
    }
    kvLeft.appendChild(invNoValCell);
    addKv(kvLeft, 'Chi nhánh / Sales', [item.branchLabel || item.branchCode, item.salesName].filter(Boolean).join(' · ') || '—');
    addKv(kvLeft, 'Check-in / Check-out', item.checkIn || item.checkOut ? `${formatDateVi(item.checkIn)} — ${formatDateVi(item.checkOut)}` : (item.serviceDate ? `Ngày DV: ${formatDateVi(item.serviceDate)}` : '—'));
    addKv(kvLeft, 'Ghi chú Sales', item.note || '—');
    colLeft.appendChild(kvLeft);

    // Editable Hạn nội bộ
    const deadlineRow = el(doc, 'div', 'ops-tax-deadline-row');
    const dlLabel = el(doc, 'label', 'ops-tax-kv-label', 'Hạn nội bộ:');
    const dlInput = el(doc, 'input', 'ops-tax-input');
    dlInput.type = 'date';
    dlInput.value = deadlineDraftByOrder.has(item.orderCode) ? deadlineDraftByOrder.get(item.orderCode) : item.deadline.isoDate;
    dlInput.disabled = !allowMutate || isIssued;
    dlInput.setAttribute('data-tax-deadline-input', item.orderCode);
    dlInput.addEventListener('change', () => {
      deadlineDraftByOrder.set(item.orderCode, dlInput.value);
    });
    const dlSaveBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft', busyActionKeys.has(`deadline_${item.orderCode}`) ? 'Đang lưu...' : 'Lưu hạn');
    dlSaveBtn.type = 'button';
    dlSaveBtn.disabled = !allowMutate || isIssued || busyActionKeys.has(`deadline_${item.orderCode}`);
    dlSaveBtn.setAttribute('data-tax-deadline-save', item.orderCode);
    dlSaveBtn.addEventListener('click', () => handleSaveInternalDeadline(item));

    deadlineRow.appendChild(dlLabel);
    deadlineRow.appendChild(dlInput);
    deadlineRow.appendChild(dlSaveBtn);
    colLeft.appendChild(deadlineRow);
    colLeft.appendChild(el(doc, 'div', 'ops-tax-submeta', getDeadlineSourceHint(item.deadline.source)));

    // Column 2: Đối chiếu số tiền (100% Tax-Safe — ZERO NET/Cost/Profit/Commission)
    const colRight = el(doc, 'section', 'ops-tax-detail-col');
    colRight.setAttribute('data-tax-col', 'amount-reconcile');
    colRight.appendChild(el(doc, 'h4', 'ops-tax-detail-col-title', 'Đối chiếu số tiền'));

    const kvRight = el(doc, 'div', 'ops-tax-kv-list');
    addKv(kvRight, 'Tổng thu khách', formatMoneyVnd(item.totalReceivable, '0đ'));
    addKv(
      kvRight,
      'Tiền yêu cầu xuất VAT',
      item.requestedBySales ? formatMoneyVnd(item.requestedInvoiceAmount, 'Chưa nhập') : 'Khách lẻ (không qua yêu cầu Sales)'
    );
    addKv(kvRight, 'Nguồn thu đối soát', item.paymentSourcesLabel || 'Chưa có phiếu thu xác minh');
    addKv(kvRight, 'Người chuyển xác minh', item.payerNamesLabel || '—');
    colRight.appendChild(kvRight);

    // Neutral Money Difference Check Box
    const hasRequestedAmt = item.requestedBySales && item.requestedInvoiceAmount !== null;
    const diffVal = hasRequestedAmt ? (item.requestedInvoiceAmount - item.totalReceivable) : 0;
    const hasDiff = hasRequestedAmt && diffVal !== 0;

    const diffBox = el(
      doc,
      'div',
      `${OPS_TAX_CSS_CLASSES.diffCheckBox}${hasDiff ? ' has-diff' : ''}${item.diffReasonChecked ? ' is-checked' : ''}`
    );
    diffBox.setAttribute('data-tax-diff-box', item.orderCode);

    const diffHead = el(doc, 'div', 'ops-tax-diff-head');
    const diffSummary = el(doc, 'div', '');
    const diffTitle = el(
      doc,
      'div',
      'ops-tax-amount',
      hasDiff
        ? `Chênh lệch: ${diffVal > 0 ? '+' : ''}${formatMoneyVnd(diffVal)}`
        : (hasRequestedAmt ? 'Khớp tổng thu khách (chênh lệch 0đ)' : 'Đơn khách lẻ / chưa có tiền yêu cầu Sales')
    );
    const diffSub = el(
      doc,
      'div',
      'ops-tax-submeta',
      item.diffReasonChecked
        ? `Đã xác nhận kiểm tra lý do${item.diffReasonNote ? `: ${item.diffReasonNote}` : ''}`
        : (hasDiff
          ? 'Chênh lệch không mặc định là lỗi (khách có thể xuất một phần hoặc tách hóa đơn).'
          : 'Có thể ghi chú trao đổi lý do nếu cần đối chiếu thêm với Sales.')
    );
    diffSummary.appendChild(diffTitle);
    diffSummary.appendChild(diffSub);

    const diffToggleBtn = el(
      doc,
      'button',
      'ops-tax-btn ops-tax-btn--soft',
      openDiffOrderCodes.has(item.orderCode) ? 'Ẩn trao đổi lý do' : 'Kiểm tra lý do'
    );
    diffToggleBtn.type = 'button';
    diffToggleBtn.setAttribute('data-tax-diff-toggle', item.orderCode);
    diffToggleBtn.addEventListener('click', () => {
      if (openDiffOrderCodes.has(item.orderCode)) openDiffOrderCodes.delete(item.orderCode);
      else openDiffOrderCodes.add(item.orderCode);
      render();
    });

    diffHead.appendChild(diffSummary);
    diffHead.appendChild(diffToggleBtn);
    diffBox.appendChild(diffHead);

    if (openDiffOrderCodes.has(item.orderCode)) {
      const diffPanel = el(doc, 'div', 'ops-tax-diff-panel');
      diffPanel.setAttribute('data-tax-diff-panel', item.orderCode);

      if (item.comments.length > 0) {
        const hist = el(doc, 'div', 'ops-tax-submeta');
        hist.textContent = `Trao đổi gần nhất: ${item.comments.slice(-3).map((c) => `${c.authorName || 'NV'}: ${c.text || ''}`).join(' | ')}`;
        diffPanel.appendChild(hist);
      }

      const noteInput = el(doc, 'textarea', 'ops-tax-textarea');
      noteInput.rows = 2;
      noteInput.placeholder = 'Ghi nhận lý do chênh lệch / nội dung trao đổi với Sales...';
      noteInput.value = diffNoteDraftByOrder.has(item.orderCode) ? diffNoteDraftByOrder.get(item.orderCode) : item.diffReasonNote;
      noteInput.disabled = !allowMutate;
      noteInput.setAttribute('data-tax-diff-note', item.orderCode);
      noteInput.addEventListener('input', () => {
        diffNoteDraftByOrder.set(item.orderCode, noteInput.value);
      });
      diffPanel.appendChild(noteInput);

      const checkWrap = el(doc, 'label', 'ops-tax-check-label');
      const checkInput = doc.createElement('input');
      checkInput.type = 'checkbox';
      checkInput.checked = diffCheckedDraftByOrder.has(item.orderCode)
        ? Boolean(diffCheckedDraftByOrder.get(item.orderCode))
        : Boolean(item.diffReasonChecked);
      checkInput.disabled = !allowMutate;
      checkInput.setAttribute('data-tax-diff-checked', item.orderCode);
      checkInput.addEventListener('change', () => {
        diffCheckedDraftByOrder.set(item.orderCode, checkInput.checked);
      });
      checkWrap.appendChild(checkInput);
      checkWrap.appendChild(doc.createTextNode('Xác nhận đã kiểm tra lý do chênh lệch'));
      diffPanel.appendChild(checkWrap);

      const saveDiffBtn = el(
        doc,
        'button',
        'ops-tax-btn ops-tax-btn--primary',
        busyActionKeys.has(`diff_${item.orderCode}`) ? 'Đang lưu...' : 'Lưu kiểm tra lý do'
      );
      saveDiffBtn.type = 'button';
      saveDiffBtn.disabled = !allowMutate || busyActionKeys.has(`diff_${item.orderCode}`);
      saveDiffBtn.setAttribute('data-tax-diff-save', item.orderCode);
      saveDiffBtn.addEventListener('click', () => handleSaveDiffReason(item));
      diffPanel.appendChild(saveDiffBtn);

      diffBox.appendChild(diffPanel);
    }

    colRight.appendChild(diffBox);
    grid.appendChild(colLeft);
    grid.appendChild(colRight);
    panel.appendChild(grid);

    // Inline Return-to-Sales Reason Box
    if (openReturnOrderCodes.has(item.orderCode) && !isIssued) {
      const retBox = el(doc, 'div', 'ops-tax-inline-box');
      retBox.setAttribute('data-tax-return-box', item.orderCode);
      retBox.appendChild(el(doc, 'div', 'ops-tax-amount', 'Trả Sales bổ sung thông tin (mở lại quyền sửa yêu cầu VAT)'));
      const retTa = el(doc, 'textarea', 'ops-tax-textarea');
      retTa.rows = 2;
      retTa.placeholder = 'Nhập rõ thông tin Sales cần kiểm tra/bổ sung (MST, địa chỉ, email nhận hóa đơn, số tiền...)';
      retTa.value = returnReasonDraftByOrder.get(item.orderCode) || '';
      retTa.setAttribute('data-tax-return-reason', item.orderCode);
      retTa.addEventListener('input', () => {
        returnReasonDraftByOrder.set(item.orderCode, retTa.value);
      });
      retBox.appendChild(retTa);
      const retBtns = el(doc, 'div', 'ops-tax-action-group');
      const retSubmit = el(doc, 'button', 'ops-tax-btn ops-tax-btn--warn', busyActionKeys.has(`return_${item.orderCode}`) ? 'Đang gửi...' : 'Xác nhận trả Sales bổ sung');
      retSubmit.type = 'button';
      retSubmit.disabled = !allowMutate || busyActionKeys.has(`return_${item.orderCode}`);
      retSubmit.setAttribute('data-tax-action', 'return-submit');
      retSubmit.setAttribute('data-order-code', item.orderCode);
      retSubmit.addEventListener('click', () => handleReturnToSales(item));
      const retCancel = el(doc, 'button', 'ops-tax-btn', 'Hủy');
      retCancel.type = 'button';
      retCancel.addEventListener('click', () => {
        openReturnOrderCodes.delete(item.orderCode);
        render();
      });
      retBtns.appendChild(retSubmit);
      retBtns.appendChild(retCancel);
      retBox.appendChild(retBtns);
      panel.appendChild(retBox);
    }

    if (item.orderCancelledAfterIssue) {
      const warnBan = el(doc, 'div', 'ops-tax-banner-err', 'Cảnh báo: Đơn đã hủy sau khi xuất HĐ — giữ lịch sử để Kế toán Thuế xử lý điều chỉnh/thay thế.');
      warnBan.setAttribute('data-tax-cancelled-after-issue', item.orderCode);
      panel.appendChild(warnBan);
    } else if (item.isOrderCancelled) {
      const stopBan = el(doc, 'div', 'ops-tax-banner-err', 'Đã hủy — Đơn hàng đã hủy, dừng xuất hóa đơn VAT mới.');
      stopBan.setAttribute('data-tax-cancelled-stop', item.orderCode);
      panel.appendChild(stopBan);
    }

    // Action Bar
    const actionBar = el(doc, 'div', 'ops-tax-action-bar');
    const leftGroup = el(doc, 'div', 'ops-tax-action-group');
    const rightGroup = el(doc, 'div', 'ops-tax-action-group');

    if (!isIssued && !item.isOrderCancelled && (bKey === 'unaccepted' || bKey === 'sales_updated')) {
      const acceptBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft');
      acceptBtn.type = 'button';
      acceptBtn.appendChild(createTaxIconSvg(doc, 'lock'));
      acceptBtn.appendChild(doc.createTextNode(busyActionKeys.has(`accept_${item.orderCode}`) ? 'Đang tiếp nhận...' : 'Tiếp nhận'));
      acceptBtn.disabled = !allowMutate || busyActionKeys.has(`accept_${item.orderCode}`);
      acceptBtn.setAttribute('data-tax-action', 'accept');
      acceptBtn.setAttribute('data-order-code', item.orderCode);
      acceptBtn.addEventListener('click', () => handleAcceptRequest(item));
      leftGroup.appendChild(acceptBtn);
    }

    if (!isIssued && !item.isOrderCancelled && item.requestedBySales) {
      const returnBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--warn', 'Trả Sales bổ sung');
      returnBtn.type = 'button';
      returnBtn.disabled = !allowMutate;
      returnBtn.setAttribute('data-tax-action', 'return-toggle');
      returnBtn.setAttribute('data-order-code', item.orderCode);
      returnBtn.addEventListener('click', () => {
        if (openReturnOrderCodes.has(item.orderCode)) openReturnOrderCodes.delete(item.orderCode);
        else openReturnOrderCodes.add(item.orderCode);
        render();
      });
      leftGroup.appendChild(returnBtn);

      const remindBtn = el(doc, 'button', 'ops-tax-btn');
      remindBtn.type = 'button';
      remindBtn.appendChild(createTaxIconSvg(doc, 'bell'));
      remindBtn.appendChild(doc.createTextNode(busyActionKeys.has(`remind_${item.orderCode}`) ? 'Đang nhắc...' : 'Nhắc Sales'));
      remindBtn.title = 'Gửi thông báo chuông web tới Sales phụ trách (không gửi email)';
      remindBtn.disabled = !allowMutate || busyActionKeys.has(`remind_${item.orderCode}`);
      remindBtn.setAttribute('data-tax-action', 'remind-sales');
      remindBtn.setAttribute('data-order-code', item.orderCode);
      remindBtn.addEventListener('click', () => handleRemindSales(item));
      leftGroup.appendChild(remindBtn);
    }

    if (typeof ctx.onNavigate === 'function') {
      const openOrdBtn = el(doc, 'button', 'ops-tax-btn', 'Mở đơn hàng');
      openOrdBtn.type = 'button';
      openOrdBtn.addEventListener('click', () => ctx.onNavigate('orders', { orderCode: item.orderCode }));
      leftGroup.appendChild(openOrdBtn);
    }

    // Single 1-click button "Xác nhận đã xuất VAT" with optional inline Số hóa đơn input (NO required gate)
    if (!isIssued && !item.isOrderCancelled) {
      const isConfirming = confirmingOrderCodes.has(item.orderCode);
      const optInvInput = el(doc, 'input', 'ops-tax-input');
      optInvInput.type = 'text';
      optInvInput.style.maxWidth = '150px';
      optInvInput.placeholder = 'Số HĐ (tùy chọn)';
      optInvInput.value = confirmInvNoDraftByOrder.get(item.orderCode) || item.invoiceNumber || '';
      optInvInput.disabled = !allowMutate || isConfirming;
      optInvInput.setAttribute('data-tax-confirm-invoice-no', item.orderCode);
      optInvInput.addEventListener('input', () => {
        confirmInvNoDraftByOrder.set(item.orderCode, optInvInput.value);
      });
      rightGroup.appendChild(optInvInput);

      const confirmBtn = el(doc, 'button', OPS_TAX_CSS_CLASSES.confirmIssuedBtn);
      confirmBtn.type = 'button';
      confirmBtn.appendChild(createTaxIconSvg(doc, 'check'));
      confirmBtn.appendChild(doc.createTextNode(isConfirming ? 'Đang xác nhận...' : 'Xác nhận đã xuất VAT'));
      confirmBtn.disabled = !allowMutate || isConfirming;
      confirmBtn.setAttribute('data-tax-action', 'confirm-issued');
      confirmBtn.setAttribute('data-order-code', item.orderCode);
      confirmBtn.addEventListener('click', () => handleConfirmVatIssued({
        orderCode: item.orderCode,
        requestId: item.requestId,
        expectedLockVersion: item.lockVersion,
        requestedBySales: item.requestedBySales
      }));
      rightGroup.appendChild(confirmBtn);
    } else if (!isIssued && item.isOrderCancelled) {
      const stoppedPill = el(doc, 'span', 'ops-tax-pill ops-tax-pill--overdue', 'Đã hủy · Dừng xuất');
      stoppedPill.setAttribute('data-tax-order-cancelled', 'true');
      rightGroup.appendChild(stoppedPill);
    } else {
      const donePill = el(doc, 'span', 'ops-tax-pill ops-tax-pill--issued', 'Đã xác nhận xuất VAT');
      donePill.setAttribute('data-tax-confirmed-badge', item.orderCode);
      rightGroup.appendChild(donePill);
    }

    actionBar.appendChild(leftGroup);
    actionBar.appendChild(rightGroup);
    panel.appendChild(actionBar);
    return panel;
  }

  function renderRequestsSubTab(root) {
    const counts = computeQueueCounts();

    // Scope Strip: Default "Còn mở · mọi kỳ" + quick overdue / due today / issued filters + retail 1-click trigger
    const scopeStrip = el(doc, 'div', 'ops-tax-scope-strip');

    const openAllBtn = el(
      doc,
      'button',
      `ops-tax-open-pill${bucketFilter === 'OPEN_ALL' && !filterOverdue && !filterDueToday ? ' is-active' : ''}`
    );
    openAllBtn.type = 'button';
    openAllBtn.setAttribute('data-tax-bucket-filter', 'OPEN_ALL');
    openAllBtn.appendChild(doc.createTextNode('Còn mở · mọi kỳ'));
    openAllBtn.appendChild(el(doc, 'span', 'ops-tax-open-pill-badge', String(counts.openAll)));
    openAllBtn.addEventListener('click', () => {
      scopeFilter = 'open_all_periods';
      bucketFilter = 'OPEN_ALL';
      filterOverdue = false;
      filterDueToday = false;
      queuePageState.resetVisibleLimit();
      render();
    });
    scopeStrip.appendChild(openAllBtn);

    const chips = el(doc, 'div', 'ops-tax-quick-chips');

    const overdueBtn = el(doc, 'button', `ops-tax-chip-btn ops-tax-chip-btn--danger${filterOverdue ? ' is-active' : ''}`, `Quá hạn (${counts.overdue})`);
    overdueBtn.type = 'button';
    overdueBtn.setAttribute('data-tax-filter-overdue', '1');
    overdueBtn.addEventListener('click', () => {
      filterOverdue = !filterOverdue;
      if (filterOverdue) {
        filterDueToday = false;
        if (bucketFilter === 'issued') bucketFilter = 'OPEN_ALL';
      }
      queuePageState.resetVisibleLimit();
      render();
    });
    chips.appendChild(overdueBtn);

    const dueTodayBtn = el(doc, 'button', `ops-tax-chip-btn ops-tax-chip-btn--amber${filterDueToday ? ' is-active' : ''}`, `Đến hạn hôm nay (${counts.dueToday})`);
    dueTodayBtn.type = 'button';
    dueTodayBtn.setAttribute('data-tax-filter-due-today', '1');
    dueTodayBtn.addEventListener('click', () => {
      filterDueToday = !filterDueToday;
      if (filterDueToday) {
        filterOverdue = false;
        if (bucketFilter === 'issued') bucketFilter = 'OPEN_ALL';
      }
      queuePageState.resetVisibleLimit();
      render();
    });
    chips.appendChild(dueTodayBtn);

    const issuedBtn = el(doc, 'button', `ops-tax-chip-btn${bucketFilter === 'issued' ? ' is-active' : ''}`, `Đã xuất (${counts.issued})`);
    issuedBtn.type = 'button';
    issuedBtn.setAttribute('data-tax-bucket-filter', 'issued');
    issuedBtn.addEventListener('click', () => {
      bucketFilter = bucketFilter === 'issued' ? 'OPEN_ALL' : 'issued';
      scopeFilter = bucketFilter === 'issued' ? 'issued' : 'open_all_periods';
      filterOverdue = false;
      filterDueToday = false;
      queuePageState.resetVisibleLimit();
      render();
    });
    chips.appendChild(issuedBtn);

    const retailBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft', retailConfirmOpen ? 'Đóng xuất VAT khách lẻ' : 'Xác nhận VAT khách lẻ');
    retailBtn.type = 'button';
    retailBtn.setAttribute('data-tax-retail-toggle', '1');
    retailBtn.addEventListener('click', () => {
      retailConfirmOpen = !retailConfirmOpen;
      render();
    });
    chips.appendChild(retailBtn);

    scopeStrip.appendChild(chips);
    root.appendChild(scopeStrip);

    // Unified 4 Open Bucket Counters (identical Desktop & Mobile)
    const countersGrid = el(doc, 'div', OPS_TAX_CSS_CLASSES.queueCounters);
    countersGrid.setAttribute('data-tax-open-counters', '4');
    for (const bSpec of TAX_OPEN_QUEUE_BUCKETS) {
      const card = el(doc, 'button', `ops-tax-bucket-card${bucketFilter === bSpec.key ? ' is-active' : ''}`);
      card.type = 'button';
      card.setAttribute('data-bucket', bSpec.key);
      card.setAttribute('data-tax-bucket-filter', bSpec.key);
      const info = el(doc, 'div', '');
      info.appendChild(el(doc, 'div', 'ops-tax-bucket-name', bSpec.label));
      info.appendChild(el(doc, 'div', 'ops-tax-bucket-sub', bSpec.desc));
      const cnt = el(doc, 'div', 'ops-tax-bucket-count', String(counts[bSpec.key] || 0));
      cnt.setAttribute('data-tax-bucket-count', bSpec.key);
      card.appendChild(info);
      card.appendChild(cnt);
      card.addEventListener('click', () => {
        bucketFilter = bucketFilter === bSpec.key ? 'OPEN_ALL' : bSpec.key;
        scopeFilter = 'open_all_periods';
        queuePageState.resetVisibleLimit();
        render();
      });
      countersGrid.appendChild(card);
    }
    root.appendChild(countersGrid);

    // Optional Inline Retail 1-Click Confirm Box (for orders without Sales VAT request)
    if (retailConfirmOpen) {
      const retailBox = el(doc, 'div', 'ops-tax-form-card');
      retailBox.setAttribute('data-tax-retail-box', '1');
      retailBox.appendChild(el(doc, 'div', 'ops-tax-amount', 'Xác nhận đã xuất VAT cho đơn khách lẻ (không có yêu cầu từ Sales)'));
      retailBox.appendChild(el(doc, 'div', 'ops-tax-submeta', 'Không cần nhập Số HĐ, Ngày HĐ hay PDF. Xác nhận trạng thái nội bộ, cập nhật nhãn VAT đỏ và báo chuông Sales.'));

      const row = el(doc, 'div', 'ops-tax-action-group');
      const codeInput = el(doc, 'input', 'ops-tax-input');
      codeInput.style.maxWidth = '240px';
      codeInput.placeholder = 'Nhập mã đơn (VD: TIMESBK2601)';
      codeInput.value = retailOrderCodeInput;
      codeInput.setAttribute('data-tax-retail-order-input', '1');
      codeInput.addEventListener('input', () => {
        retailOrderCodeInput = codeInput.value;
      });
      const goBtn = el(doc, 'button', OPS_TAX_CSS_CLASSES.confirmIssuedBtn, 'Xác nhận đã xuất VAT');
      goBtn.type = 'button';
      goBtn.disabled = !allowMutate || confirmingOrderCodes.has(String(retailOrderCodeInput || '').trim().toUpperCase());
      goBtn.setAttribute('data-tax-retail-confirm-btn', '1');
      goBtn.addEventListener('click', () => {
        const code = String(retailOrderCodeInput || '').trim().toUpperCase();
        if (!code) {
          toast('Vui lòng nhập Mã đơn khách lẻ cần xác nhận đã xuất VAT.', 'error');
          return;
        }
        handleConfirmVatIssued({ orderCode: code, requestedBySales: false });
      });
      row.appendChild(codeInput);
      row.appendChild(goBtn);
      retailBox.appendChild(row);

      if (retailUnrequestedItems.length > 0) {
        const listHint = el(doc, 'div', 'ops-tax-submeta', 'Đơn đã thu TK Công ty chưa có yêu cầu Sales:');
        retailBox.appendChild(listHint);
        const quickList = el(doc, 'div', 'ops-tax-action-group');
        for (const rItem of retailUnrequestedItems.slice(0, 8)) {
          const btn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft', `${rItem.orderCode} · ${formatMoneyVnd(rItem.totalReceivable, '0đ')}`);
          btn.type = 'button';
          btn.addEventListener('click', () => {
            retailOrderCodeInput = rItem.orderCode;
            codeInput.value = rItem.orderCode;
          });
          quickList.appendChild(btn);
        }
        retailBox.appendChild(quickList);
      }

      root.appendChild(retailBox);
    }

    // Filter Toolbar + Dedicated Export Excel (compact 2-row Desktop filter)
    const toolbar = el(doc, 'div', 'ops-tax-toolbar ops-tax-filter-2row');

    const searchWrap = el(doc, 'div', 'ops-tax-search-wrap');
    const searchInput = el(doc, 'input', 'ops-tax-search-input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Tìm mã đơn, công ty, MST, Sales...';
    searchInput.value = searchQuery;
    searchInput.setAttribute('data-tax-search', '1');
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      queuePageState.resetVisibleLimit();
      render();
    });
    searchWrap.appendChild(searchInput);
    toolbar.appendChild(searchWrap);

    const branchSel = el(doc, 'select', 'ops-tax-select');
    branchSel.setAttribute('data-tax-branch-filter', '1');
    for (const opt of TAX_BRANCH_OPTIONS) {
      const o = el(doc, 'option', '', opt.label);
      o.value = opt.value;
      if (branchFilter === opt.value) o.selected = true;
      branchSel.appendChild(o);
    }
    branchSel.addEventListener('change', () => {
      branchFilter = branchSel.value;
      queuePageState.resetVisibleLimit();
      render();
    });
    toolbar.appendChild(branchSel);

    const sortSel = el(doc, 'select', 'ops-tax-select');
    sortSel.setAttribute('data-tax-sort', '1');
    const sortOpts = [
      { value: 'deadline_asc', label: 'Sắp xếp: Hạn gần nhất' },
      { value: 'updated_desc', label: 'Sắp xếp: Mới cập nhật' },
      { value: 'amount_desc', label: 'Sắp xếp: Tiền VAT cao nhất' }
    ];
    for (const opt of sortOpts) {
      const o = el(doc, 'option', '', opt.label);
      o.value = opt.value;
      if (sortBy === opt.value) o.selected = true;
      sortSel.appendChild(o);
    }
    sortSel.addEventListener('change', () => {
      sortBy = sortSel.value;
      render();
    });
    toolbar.appendChild(sortSel);

    const exportBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--primary');
    exportBtn.type = 'button';
    exportBtn.appendChild(createTaxIconSvg(doc, 'download'));
    exportBtn.appendChild(doc.createTextNode(exportingRequests ? 'Đang xuất...' : 'Xuất Excel'));
    exportBtn.title = 'Xuất Excel 1 tab chỉ gồm các đơn CÓ yêu cầu VAT theo bộ lọc hiện hành';
    exportBtn.disabled = exportingRequests;
    exportBtn.setAttribute('data-tax-export-vat-requests', '1');
    exportBtn.addEventListener('click', handleExportVatRequestsExcel);
    toolbar.appendChild(exportBtn);

    root.appendChild(toolbar);

    if (queueError) {
      root.appendChild(el(doc, 'div', 'ops-tax-banner-err', queueError));
    }

    if (loadingQueue) {
      root.appendChild(el(doc, 'div', 'ops-tax-empty', 'Đang tải hàng chờ yêu cầu VAT...'));
      return;
    }

    const filtered = getFilteredQueueItems();
    const sliced = queuePageState.slice(filtered);

    root.appendChild(renderOpsPageSizeBar({
      doc,
      totalCount: sliced.totalCount,
      shownCount: sliced.shownCount,
      unitLabel: 'hồ sơ VAT',
      pageSize: sliced.pageSize,
      onPageSizeChange: (nextVal) => {
        queuePageState.setPageSize(nextVal);
        render();
      }
    }));

    if (sliced.items.length === 0) {
      root.appendChild(el(doc, 'div', 'ops-tax-empty', 'Không có yêu cầu VAT nào khớp bộ lọc hiện tại.'));
      return;
    }

    const listEl = el(doc, 'div', 'ops-tax-queue-list');
    listEl.setAttribute('data-tax-queue-list', '1');

    for (const item of sliced.items) {
      const isExpanded = expandedOrderCode === item.orderCode;
      const bKey = item.vatBucket.bucket;
      const dueState = bKey === 'issued' ? 'none' : item.deadline.dueState;
      const cardCls = [
        'ops-tax-item',
        isExpanded ? 'is-expanded' : '',
        dueState === 'overdue' ? 'is-overdue' : '',
        dueState === 'due_today' ? 'is-due-today' : ''
      ].filter(Boolean).join(' ');

      const card = el(doc, 'article', cardCls);
      card.setAttribute('data-tax-item', item.orderCode);
      card.setAttribute('data-tax-item-bucket', bKey);

      const summary = el(doc, 'div', 'ops-tax-item-summary');
      summary.setAttribute('data-tax-item-toggle', item.orderCode);
      summary.addEventListener('click', () => {
        // Opening detail NEVER locks Sales or triggers any mutation
        expandedOrderCode = isExpanded ? '' : item.orderCode;
        render();
      });

      // Cell 1: Code + VAT badge + branch/Sales
      const c1 = el(doc, 'div', '');
      const codeRow = el(doc, 'div', 'ops-tax-item-code-row');
      codeRow.appendChild(el(doc, 'span', 'ops-tax-order-code', item.orderCode));
      const badge = renderVatBadge(item);
      if (badge) codeRow.appendChild(badge);
      if (item.isOrderCancelled) {
        const cBadge = el(doc, 'span', 'ops-tax-pill ops-tax-pill--overdue', 'Đã hủy');
        cBadge.setAttribute('data-tax-order-cancelled', 'true');
        codeRow.appendChild(cBadge);
      }
      c1.appendChild(codeRow);
      c1.appendChild(el(doc, 'div', 'ops-tax-submeta', [item.branchLabel || item.branchCode, item.salesName].filter(Boolean).join(' · ') || '—'));

      // Cell 2: Company + MST
      const c2 = el(doc, 'div', '');
      c2.appendChild(el(doc, 'div', 'ops-tax-amount', item.companyName || item.guestRepName || 'Khách lẻ'));
      c2.appendChild(el(doc, 'div', 'ops-tax-submeta', item.taxCode ? `MST: ${item.taxCode}` : 'Chưa có MST'));

      // Cell 3: Requested VAT vs Receivable
      const c3 = el(doc, 'div', '');
      c3.appendChild(el(doc, 'div', 'ops-tax-amount', item.requestedBySales ? formatMoneyVnd(item.requestedInvoiceAmount, 'Chưa nhập') : formatMoneyVnd(item.totalReceivable, '0đ')));
      c3.appendChild(el(doc, 'div', 'ops-tax-submeta', `Thu khách: ${formatMoneyVnd(item.totalReceivable, '0đ')}`));

      // Cell 4: Internal Deadline + Overdue/Today alert
      const c4 = el(doc, 'div', '');
      const dlPillCls = dueState === 'overdue'
        ? 'ops-tax-pill ops-tax-pill--overdue'
        : (dueState === 'due_today' ? 'ops-tax-pill ops-tax-pill--due-today' : 'ops-tax-pill ops-tax-pill--neutral');
      const dlPill = el(doc, 'span', dlPillCls, item.deadline.labelVi);
      dlPill.setAttribute('data-tax-due-state', dueState);
      c4.appendChild(dlPill);
      if (item.deadline.isoDate) {
        c4.appendChild(el(doc, 'div', 'ops-tax-submeta', `Hạn: ${formatDateVi(item.deadline.isoDate)}`));
      }

      // Cell 5: Queue Status Pill
      const c5 = el(doc, 'div', '');
      c5.appendChild(el(doc, 'span', `ops-tax-pill ops-tax-pill--${bKey}`, getBucketDisplayLabel(bKey)));

      summary.appendChild(c1);
      summary.appendChild(c2);
      summary.appendChild(c3);
      summary.appendChild(c4);
      summary.appendChild(c5);
      card.appendChild(summary);

      if (isExpanded) {
        card.appendChild(renderDetailPanel(item));
      }

      listEl.appendChild(card);
    }

    root.appendChild(listEl);

    if (sliced.hasMore) {
      root.appendChild(renderOpsLoadMoreButton({
        doc,
        remainingCount: sliced.remainingCount,
        unitLabel: 'hồ sơ VAT',
        onClick: () => {
          queuePageState.loadMore(100);
          render();
        }
      }));
    }
  }

  function renderOutputSubTab(root) {
    const toolbar = el(doc, 'div', 'ops-tax-toolbar');
    const searchWrap = el(doc, 'div', 'ops-tax-search-wrap');
    const sInput = el(doc, 'input', 'ops-tax-search-input');
    sInput.type = 'search';
    sInput.placeholder = 'Tìm mã đơn, số hóa đơn, người mua, MST...';
    sInput.value = outputSearch;
    sInput.setAttribute('data-tax-output-search', '1');
    sInput.addEventListener('input', () => {
      outputSearch = sInput.value;
      render();
    });
    searchWrap.appendChild(sInput);
    toolbar.appendChild(searchWrap);

    const bSel = el(doc, 'select', 'ops-tax-select');
    for (const opt of TAX_BRANCH_OPTIONS) {
      const o = el(doc, 'option', '', opt.label);
      o.value = opt.value;
      if (outputBranch === opt.value) o.selected = true;
      bSel.appendChild(o);
    }
    bSel.addEventListener('change', () => {
      outputBranch = bSel.value;
      loadOutputInvoices();
    });
    toolbar.appendChild(bSel);

    const addBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--primary');
    addBtn.type = 'button';
    addBtn.appendChild(createTaxIconSvg(doc, 'plus'));
    addBtn.appendChild(doc.createTextNode(outputFormOpen ? 'Đóng biểu mẫu' : 'Thêm / Cập nhật HĐ đầu ra'));
    addBtn.disabled = !allowMutate;
    addBtn.setAttribute('data-tax-output-add', '1');
    addBtn.addEventListener('click', () => {
      outputFormOpen = !outputFormOpen;
      if (outputFormOpen) outputForm = createEmptyOutputForm();
      outputFormError = '';
      render();
    });
    toolbar.appendChild(addBtn);
    root.appendChild(toolbar);

    if (outputFormOpen) {
      const form = el(doc, 'form', 'ops-tax-form-card');
      form.setAttribute('data-tax-output-form', '1');
      form.addEventListener('submit', handleSaveOutputInvoice);
      form.appendChild(el(doc, 'h4', 'ops-tax-section-title', outputForm.requestId ? `Cập nhật HĐ đầu ra · ${outputForm.orderCode}` : 'Thêm / Bổ sung chứng từ HĐ đầu ra'));

      if (outputFormError) {
        form.appendChild(el(doc, 'div', 'ops-tax-banner-err', outputFormError));
      }

      const grid = el(doc, 'div', 'ops-tax-form-grid');
      const addField = (label, name, value, onChange, { type = 'text', placeholder = '', span2 = false } = {}) => {
        const wrap = el(doc, 'div', `ops-tax-field${span2 ? ' ops-tax-field--span2' : ''}`);
        wrap.appendChild(el(doc, 'label', '', label));
        const inp = el(doc, 'input', 'ops-tax-input');
        inp.type = type;
        inp.name = name;
        inp.value = value;
        if (placeholder) inp.placeholder = placeholder;
        inp.setAttribute(`data-output-field`, name);
        inp.addEventListener('input', () => onChange(inp.value));
        wrap.appendChild(inp);
        grid.appendChild(wrap);
      };

      addField('Mã đơn *', 'orderCode', outputForm.orderCode, (v) => { outputForm.orderCode = v; }, { placeholder: 'VD: TIMESBK2601' });
      addField('Văn phòng', 'branchCode', outputForm.branchCode, (v) => { outputForm.branchCode = v; }, { placeholder: 'Hà Nội / Đà Nẵng / Phú Thọ' });
      addField('Số hóa đơn', 'invoiceNumber', outputForm.invoiceNumber, (v) => { outputForm.invoiceNumber = v; }, { placeholder: 'VD: 00001234' });
      addField('Ngày xuất', 'issuedDate', outputForm.issuedDate, (v) => { outputForm.issuedDate = v; }, { type: 'date' });
      addField('Người mua', 'buyerName', outputForm.buyerName, (v) => { outputForm.buyerName = v; }, { placeholder: 'Tên công ty hoặc Khách lẻ' });
      addField('MST', 'taxCode', outputForm.taxCode, (v) => { outputForm.taxCode = v; }, { placeholder: VALID_MST_PLACEHOLDER });
      addField('Nội dung hóa đơn', 'description', outputForm.description, (v) => { outputForm.description = v; }, { span2: true, placeholder: 'Dịch vụ lưu trú / vé tham quan...' });
      addField('Tiền trước VAT (VND)', 'amountBeforeVat', outputForm.amountBeforeVatText, (v) => { outputForm.amountBeforeVatText = v; }, { placeholder: 'VD: 10.000.000' });

      const rateWrap = el(doc, 'div', 'ops-tax-field');
      rateWrap.appendChild(el(doc, 'label', '', 'Thuế suất'));
      const rateSel = el(doc, 'select', 'ops-tax-input');
      rateSel.setAttribute('data-output-field', 'vatRate');
      for (const ro of VAT_RATE_OPTIONS) {
        const o = el(doc, 'option', '', ro.label);
        o.value = ro.value;
        if (outputForm.vatRate === ro.value) o.selected = true;
        rateSel.appendChild(o);
      }
      rateSel.addEventListener('change', () => { outputForm.vatRate = rateSel.value; });
      rateWrap.appendChild(rateSel);
      grid.appendChild(rateWrap);

      addField('Tổng tiền (nếu chưa tách thuế)', 'totalAmount', outputForm.totalAmountText, (v) => { outputForm.totalAmountText = v; }, { placeholder: 'VD: 10.800.000' });
      addField('Ghi chú', 'note', outputForm.note, (v) => { outputForm.note = v; }, { span2: true });

      form.appendChild(grid);
      const btns = el(doc, 'div', 'ops-tax-action-group');
      const saveBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--primary', outputSaving ? 'Đang lưu...' : 'Lưu hóa đơn đầu ra');
      saveBtn.type = 'submit';
      saveBtn.disabled = outputSaving;
      saveBtn.setAttribute('data-tax-output-save', '1');
      const cancelBtn = el(doc, 'button', 'ops-tax-btn', 'Hủy');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { outputFormOpen = false; render(); });
      btns.appendChild(saveBtn);
      btns.appendChild(cancelBtn);
      form.appendChild(btns);
      root.appendChild(form);
    }

    if (outputError) root.appendChild(el(doc, 'div', 'ops-tax-banner-err', outputError));
    if (loadingOutput) {
      root.appendChild(el(doc, 'div', 'ops-tax-empty', 'Đang tải danh sách hóa đơn đầu ra...'));
      return;
    }

    const qNorm = foldSearch(outputSearch);
    const filtered = outputInvoices.filter((r) => {
      if (!qNorm) return true;
      return foldSearch([r.orderCode, r.invoiceNumber, r.buyerName, r.companyName, r.taxCode, r.description].join(' ')).includes(qNorm);
    });

    if (filtered.length === 0) {
      root.appendChild(el(doc, 'div', 'ops-tax-empty', 'Chưa có hóa đơn đầu ra nào khớp bộ lọc.'));
      return;
    }

    // Desktop Table (exact 13 columns of Tab 4 Đầu ra + Actions)
    const tableWrap = el(doc, 'div', 'ops-tax-table-wrap ops-tax-table-wrap--responsive');
    const table = el(doc, 'table', 'ops-tax-table');
    table.setAttribute('data-tax-output-table', '1');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const headers = [
      'Mã đơn', 'VP', 'Số HĐ', 'Ngày HĐ', 'Người mua', 'MST', 'Nội dung',
      'Tiền trước VAT', 'Thuế suất', 'Tiền VAT', 'Tổng tiền', 'Trạng thái', 'Ghi chú', 'Thao tác'
    ];
    for (const h of headers) hr.appendChild(el(doc, 'th', '', h));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    const mobList = el(doc, 'div', 'ops-tax-mobile-cards');

    for (const r of filtered) {
      const beforeAmt = parseVndDots(r.amountBeforeVat ?? r.preTaxAmount);
      const rateDec = normalizeVatRateDecimal(r.vatRate);
      const vatAmt = r.vatAmount !== undefined && r.vatAmount !== null
        ? parseVndDots(r.vatAmount)
        : (beforeAmt !== null && rateDec !== null ? Math.round(beforeAmt * rateDec) : null);
      const totalAmt = r.totalAmount !== undefined && r.totalAmount !== null
        ? parseVndDots(r.totalAmount)
        : (beforeAmt !== null && vatAmt !== null ? beforeAmt + vatAmt : null);

      const tr = doc.createElement('tr');
      tr.appendChild(el(doc, 'td', '', r.orderCode || '—'));
      tr.appendChild(el(doc, 'td', '', normalizeBranchLabel(r.branchName || r.branchCode) || '—'));
      const invTd = doc.createElement('td');
      if (String(r.invoiceNumber || '').trim()) {
        invTd.setAttribute('data-tax-output-invoice-no', r.invoiceNumber);
        invTd.textContent = r.invoiceNumber;
      } else {
        const missLbl = el(doc, 'div', '', 'Chưa nhập số HĐ');
        missLbl.setAttribute('data-tax-output-missing-invoice-no', r.orderCode || '1');
        missLbl.style.color = '#B91C1C';
        missLbl.style.fontWeight = '600';
        invTd.appendChild(missLbl);
        if (allowMutate && r.orderCode) {
          const qRow = el(doc, 'div', 'ops-tax-action-group');
          qRow.style.marginTop = '4px';
          const qInp = el(doc, 'input', 'ops-tax-input');
          qInp.type = 'text';
          qInp.style.maxWidth = '115px';
          qInp.placeholder = 'Số HĐ...';
          qInp.value = inlineInvNoDraftByOrder.get(r.orderCode) || '';
          qInp.setAttribute('data-tax-output-inline-invoice-no', r.orderCode);
          qInp.addEventListener('input', () => {
            inlineInvNoDraftByOrder.set(r.orderCode, qInp.value);
          });
          const qSave = el(doc, 'button', 'ops-tax-btn ops-tax-btn--primary', 'Lưu');
          qSave.type = 'button';
          qSave.disabled = busyActionKeys.has(`invno_${r.orderCode}`);
          qSave.setAttribute('data-tax-output-inline-invoice-save', r.orderCode);
          qSave.addEventListener('click', () => handleSaveInlineInvoiceNumber(r, inlineInvNoDraftByOrder.get(r.orderCode) || qInp.value, { fromOutputTab: true }));
          qRow.appendChild(qInp);
          qRow.appendChild(qSave);
          invTd.appendChild(qRow);
        }
      }
      tr.appendChild(invTd);
      tr.appendChild(el(doc, 'td', '', formatDateVi(r.issuedDate || r.invoiceDate || r.vatConfirmedAt)));
      tr.appendChild(el(doc, 'td', '', r.buyerName || r.companyName || '—'));
      tr.appendChild(el(doc, 'td', '', r.taxCode || '—'));
      tr.appendChild(el(doc, 'td', '', r.description || r.invoiceContent || '—'));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatMoneyVnd(beforeAmt)));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatVatRatePct(rateDec)));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatMoneyVnd(vatAmt)));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatMoneyVnd(totalAmt)));
      tr.appendChild(el(doc, 'td', '', r.statusLabel || 'Đã xuất'));
      tr.appendChild(el(doc, 'td', '', r.note || '—'));

      const actTd = doc.createElement('td');
      const editBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft', 'Sửa');
      editBtn.type = 'button';
      editBtn.disabled = !allowMutate;
      editBtn.addEventListener('click', () => {
        outputForm = createEmptyOutputForm(r);
        outputFormOpen = true;
        outputFormError = '';
        render();
      });
      actTd.appendChild(editBtn);
      tr.appendChild(actTd);
      tbody.appendChild(tr);

      // Mobile card
      const mCard = el(doc, 'div', 'ops-tax-mobile-card');
      mCard.appendChild(el(doc, 'div', 'ops-tax-amount', `${r.orderCode || '—'} · ${r.invoiceNumber || 'Chưa nhập số HĐ'}`));
      mCard.appendChild(el(doc, 'div', 'ops-tax-submeta', `${r.buyerName || r.companyName || '—'} · MST: ${r.taxCode || '—'}`));
      mCard.appendChild(el(doc, 'div', 'ops-tax-submeta', `Tổng tiền: ${formatMoneyVnd(totalAmt)} · Ngày: ${formatDateVi(r.issuedDate || r.invoiceDate)}`));
      const mEdit = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft', 'Sửa chứng từ');
      mEdit.type = 'button';
      mEdit.disabled = !allowMutate;
      mEdit.addEventListener('click', () => {
        outputForm = createEmptyOutputForm(r);
        outputFormOpen = true;
        outputFormError = '';
        render();
      });
      mCard.appendChild(mEdit);
      mobList.appendChild(mCard);
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    root.appendChild(tableWrap);
    root.appendChild(mobList);
  }

  function renderInputSubTab(root) {
    const receivedCount = inputInvoices.filter((r) => String(r.docStatus || '').toLowerCase() === 'received').length;
    const missingCount = inputInvoices.length - receivedCount;

    const infoBar = el(doc, 'div', 'ops-tax-banner-info');
    infoBar.textContent = `Tổng ${inputInvoices.length} hóa đơn đầu vào · Đã nhận: ${receivedCount} · Thiếu chứng từ: ${missingCount} (Hỗ trợ nhiều HĐ đầu vào trên 1 đơn; tách biệt hoàn toàn với giá vốn/phiếu chi nội bộ).`;
    root.appendChild(infoBar);

    const toolbar = el(doc, 'div', 'ops-tax-toolbar');
    const searchWrap = el(doc, 'div', 'ops-tax-search-wrap');
    const sInput = el(doc, 'input', 'ops-tax-search-input');
    sInput.type = 'search';
    sInput.placeholder = 'Tìm mã đơn, NCC trên hóa đơn, số HĐ, MST NCC...';
    sInput.value = inputSearch;
    sInput.setAttribute('data-tax-input-search', '1');
    sInput.addEventListener('input', () => {
      inputSearch = sInput.value;
      render();
    });
    searchWrap.appendChild(sInput);
    toolbar.appendChild(searchWrap);

    const statusSel = el(doc, 'select', 'ops-tax-select');
    statusSel.setAttribute('data-tax-input-doc-status-filter', '1');
    for (const opt of [
      { value: 'ALL', label: 'Tình trạng: Tất cả' },
      { value: 'received', label: 'Đã nhận' },
      { value: 'missing', label: 'Thiếu chứng từ' }
    ]) {
      const o = el(doc, 'option', '', opt.label);
      o.value = opt.value;
      if (inputDocStatus === opt.value) o.selected = true;
      statusSel.appendChild(o);
    }
    statusSel.addEventListener('change', () => {
      inputDocStatus = statusSel.value;
      render();
    });
    toolbar.appendChild(statusSel);

    const bSel = el(doc, 'select', 'ops-tax-select');
    for (const opt of TAX_BRANCH_OPTIONS) {
      const o = el(doc, 'option', '', opt.label);
      o.value = opt.value;
      if (inputBranch === opt.value) o.selected = true;
      bSel.appendChild(o);
    }
    bSel.addEventListener('change', () => {
      inputBranch = bSel.value;
      loadInputInvoices();
    });
    toolbar.appendChild(bSel);

    const addBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--primary');
    addBtn.type = 'button';
    addBtn.appendChild(createTaxIconSvg(doc, 'plus'));
    addBtn.appendChild(doc.createTextNode(inputFormOpen ? 'Đóng biểu mẫu' : 'Thêm HĐ đầu vào'));
    addBtn.disabled = !allowMutate;
    addBtn.setAttribute('data-tax-input-add', '1');
    addBtn.addEventListener('click', () => {
      inputFormOpen = !inputFormOpen;
      if (inputFormOpen) inputForm = createEmptyInputForm();
      inputFormError = '';
      render();
    });
    toolbar.appendChild(addBtn);
    root.appendChild(toolbar);

    if (inputFormOpen) {
      const form = el(doc, 'form', 'ops-tax-form-card');
      form.setAttribute('data-tax-input-form', '1');
      form.addEventListener('submit', handleSaveInputInvoice);
      form.appendChild(el(doc, 'h4', 'ops-tax-section-title', inputForm.inputInvoiceId ? 'Cập nhật hóa đơn đầu vào NCC' : 'Thêm hóa đơn VAT đầu vào NCC'));

      if (inputFormError) {
        form.appendChild(el(doc, 'div', 'ops-tax-banner-err', inputFormError));
      }

      const grid = el(doc, 'div', 'ops-tax-form-grid');
      const addField = (label, name, value, onChange, { type = 'text', placeholder = '', span2 = false } = {}) => {
        const wrap = el(doc, 'div', `ops-tax-field${span2 ? ' ops-tax-field--span2' : ''}`);
        wrap.appendChild(el(doc, 'label', '', label));
        const inp = el(doc, 'input', 'ops-tax-input');
        inp.type = type;
        inp.name = name;
        inp.value = value;
        if (placeholder) inp.placeholder = placeholder;
        inp.setAttribute('data-input-field', name);
        inp.addEventListener('input', () => onChange(inp.value));
        wrap.appendChild(inp);
        grid.appendChild(wrap);
      };

      addField('Mã đơn', 'orderCode', inputForm.orderCode, (v) => { inputForm.orderCode = v; }, { placeholder: 'VD: TIMESBK2601' });
      addField('Văn phòng', 'branchCode', inputForm.branchCode, (v) => { inputForm.branchCode = v; }, { placeholder: 'Hà Nội / Đà Nẵng / Phú Thọ' });
      addField('NCC trên hóa đơn *', 'supplierName', inputForm.supplierName, (v) => { inputForm.supplierName = v; }, { placeholder: 'Tên đơn vị cung cấp trên HĐ' });
      addField('Số hóa đơn', 'invoiceNumber', inputForm.invoiceNumber, (v) => { inputForm.invoiceNumber = v; }, { placeholder: 'VD: 00005678' });
      addField('Ngày HĐ', 'invoiceDate', inputForm.invoiceDate, (v) => { inputForm.invoiceDate = v; }, { type: 'date' });
      addField('MST NCC', 'supplierTaxCode', inputForm.supplierTaxCode, (v) => { inputForm.supplierTaxCode = v; }, { placeholder: VALID_MST_PLACEHOLDER });
      addField('Nội dung', 'description', inputForm.description, (v) => { inputForm.description = v; }, { span2: true, placeholder: 'Dịch vụ phòng / vé / dịch vụ NCC' });
      addField('Tiền trước VAT (VND)', 'amountBeforeVat', inputForm.amountBeforeVatText, (v) => { inputForm.amountBeforeVatText = v; }, { placeholder: 'Để trống nếu thiếu chứng từ' });

      const rateWrap = el(doc, 'div', 'ops-tax-field');
      rateWrap.appendChild(el(doc, 'label', '', 'Thuế suất'));
      const rateSel = el(doc, 'select', 'ops-tax-input');
      rateSel.setAttribute('data-input-field', 'vatRate');
      for (const ro of VAT_RATE_OPTIONS) {
        const o = el(doc, 'option', '', ro.label);
        o.value = ro.value;
        if (inputForm.vatRate === ro.value) o.selected = true;
        rateSel.appendChild(o);
      }
      rateSel.addEventListener('change', () => { inputForm.vatRate = rateSel.value; });
      rateWrap.appendChild(rateSel);
      grid.appendChild(rateWrap);

      const stWrap = el(doc, 'div', 'ops-tax-field');
      stWrap.appendChild(el(doc, 'label', '', 'Tình trạng chứng từ'));
      const stSel = el(doc, 'select', 'ops-tax-input');
      stSel.setAttribute('data-input-field', 'docStatus');
      for (const so of [
        { value: 'received', label: 'Đã nhận' },
        { value: 'missing', label: 'Thiếu chứng từ' }
      ]) {
        const o = el(doc, 'option', '', so.label);
        o.value = so.value;
        if (inputForm.docStatus === so.value) o.selected = true;
        stSel.appendChild(o);
      }
      stSel.addEventListener('change', () => { inputForm.docStatus = stSel.value; });
      stWrap.appendChild(stSel);
      grid.appendChild(stWrap);

      addField('Ghi chú', 'note', inputForm.note, (v) => { inputForm.note = v; }, { span2: true });

      form.appendChild(grid);
      const btns = el(doc, 'div', 'ops-tax-action-group');
      const saveBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--primary', inputSaving ? 'Đang lưu...' : 'Lưu hóa đơn đầu vào');
      saveBtn.type = 'submit';
      saveBtn.disabled = inputSaving;
      saveBtn.setAttribute('data-tax-input-save', '1');
      const cancelBtn = el(doc, 'button', 'ops-tax-btn', 'Hủy');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inputFormOpen = false; render(); });
      btns.appendChild(saveBtn);
      btns.appendChild(cancelBtn);
      form.appendChild(btns);
      root.appendChild(form);
    }

    if (inputError) root.appendChild(el(doc, 'div', 'ops-tax-banner-err', inputError));
    if (loadingInput) {
      root.appendChild(el(doc, 'div', 'ops-tax-empty', 'Đang tải danh sách hóa đơn đầu vào...'));
      return;
    }

    const qNorm = foldSearch(inputSearch);
    const filtered = inputInvoices.filter((r) => {
      const st = String(r.docStatus || '').toLowerCase() === 'received' ? 'received' : 'missing';
      if (inputDocStatus !== 'ALL' && st !== inputDocStatus) return false;
      if (!qNorm) return true;
      return foldSearch([r.orderCode, r.supplierName, r.invoiceNumber, r.supplierTaxCode, r.taxCode, r.description].join(' ')).includes(qNorm);
    });

    if (filtered.length === 0) {
      root.appendChild(el(doc, 'div', 'ops-tax-empty', 'Chưa có chứng từ hóa đơn đầu vào nào khớp bộ lọc.'));
      return;
    }

    const tableWrap = el(doc, 'div', 'ops-tax-table-wrap ops-tax-table-wrap--responsive');
    const table = el(doc, 'table', 'ops-tax-table');
    table.setAttribute('data-tax-input-table', '1');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const headers = [
      'Mã đơn', 'VP', 'NCC trên hóa đơn', 'Số HĐ', 'Ngày HĐ', 'MST NCC', 'Nội dung',
      'Tiền trước VAT', 'Thuế suất', 'Tiền VAT', 'Tổng tiền', 'Tình trạng chứng từ', 'Ghi chú', 'Thao tác'
    ];
    for (const h of headers) hr.appendChild(el(doc, 'th', '', h));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    const mobList = el(doc, 'div', 'ops-tax-mobile-cards');

    for (const r of filtered) {
      const invId = String(r.inputInvoiceId || r.id || '').trim();
      const beforeAmt = parseVndDots(r.amountBeforeVat ?? r.preTaxAmount);
      const rateDec = normalizeVatRateDecimal(r.vatRate);
      const vatAmt = r.vatAmount !== undefined && r.vatAmount !== null
        ? parseVndDots(r.vatAmount)
        : (beforeAmt !== null && rateDec !== null ? Math.round(beforeAmt * rateDec) : null);
      const totalAmt = r.totalAmount !== undefined && r.totalAmount !== null
        ? parseVndDots(r.totalAmount)
        : (beforeAmt !== null && vatAmt !== null ? beforeAmt + vatAmt : null);
      const isRec = String(r.docStatus || '').toLowerCase() === 'received';
      const statusLabel = isRec ? 'Đã nhận' : 'Thiếu chứng từ';

      const tr = doc.createElement('tr');
      tr.appendChild(el(doc, 'td', '', r.orderCode || '—'));
      tr.appendChild(el(doc, 'td', '', normalizeBranchLabel(r.branchName || r.branchCode) || '—'));
      tr.appendChild(el(doc, 'td', '', r.supplierName || '—'));
      tr.appendChild(el(doc, 'td', '', r.invoiceNumber || '—'));
      tr.appendChild(el(doc, 'td', '', formatDateVi(r.invoiceDate)));
      tr.appendChild(el(doc, 'td', '', r.supplierTaxCode || r.taxCode || '—'));
      tr.appendChild(el(doc, 'td', '', r.description || '—'));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatMoneyVnd(beforeAmt)));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatVatRatePct(rateDec)));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatMoneyVnd(vatAmt)));
      tr.appendChild(el(doc, 'td', 'ops-tax-num', formatMoneyVnd(totalAmt)));
      const stTd = doc.createElement('td');
      stTd.appendChild(el(doc, 'span', `ops-tax-pill ${isRec ? 'ops-tax-pill--processing' : 'ops-tax-pill--waiting_sales'}`, statusLabel));
      tr.appendChild(stTd);
      tr.appendChild(el(doc, 'td', '', r.note || '—'));

      const actTd = doc.createElement('td');
      const actGrp = el(doc, 'div', 'ops-tax-action-group');
      const editBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--soft', 'Sửa');
      editBtn.type = 'button';
      editBtn.disabled = !allowMutate;
      editBtn.addEventListener('click', () => {
        inputForm = createEmptyInputForm(r);
        inputFormOpen = true;
        inputFormError = '';
        render();
      });
      actGrp.appendChild(editBtn);

      if (invId) {
        if (pendingDeleteInputId === invId) {
          const confirmDel = el(doc, 'button', 'ops-tax-btn ops-tax-btn--danger', 'Xác nhận xóa');
          confirmDel.type = 'button';
          confirmDel.setAttribute('data-tax-input-delete-confirm', invId);
          confirmDel.addEventListener('click', () => handleDeleteInputInvoice(invId));
          actGrp.appendChild(confirmDel);
        } else {
          const delBtn = el(doc, 'button', 'ops-tax-btn ops-tax-btn--danger', 'Xóa');
          delBtn.type = 'button';
          delBtn.disabled = !allowMutate;
          delBtn.setAttribute('data-tax-input-delete', invId);
          delBtn.addEventListener('click', () => {
            pendingDeleteInputId = invId;
            render();
          });
          actGrp.appendChild(delBtn);
        }
      }
      actTd.appendChild(actGrp);
      tr.appendChild(actTd);
      tbody.appendChild(tr);

      // Mobile Card
      const mCard = el(doc, 'div', 'ops-tax-mobile-card');
      mCard.appendChild(el(doc, 'div', 'ops-tax-amount', `${r.orderCode || '—'} · ${r.supplierName || '—'}`));
      mCard.appendChild(el(doc, 'div', 'ops-tax-submeta', `Số HĐ: ${r.invoiceNumber || '—'} · MST NCC: ${r.supplierTaxCode || r.taxCode || '—'}`));
      mCard.appendChild(el(doc, 'div', 'ops-tax-submeta', `Trước VAT: ${formatMoneyVnd(beforeAmt)} · VAT: ${formatMoneyVnd(vatAmt)} · Tổng: ${formatMoneyVnd(totalAmt)}`));
      mCard.appendChild(el(doc, 'span', `ops-tax-pill ${isRec ? 'ops-tax-pill--processing' : 'ops-tax-pill--waiting_sales'}`, statusLabel));
      mobList.appendChild(mCard);
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    root.appendChild(tableWrap);
    root.appendChild(mobList);
  }

  function render() {
    if (destroyed || !hostEl) return;
    let restoreFocusAttr = '';
    let restoreSelStart = null;
    try {
      const ae = doc.activeElement;
      if (ae && hostEl.contains(ae)) {
        for (const attr of ['data-tax-search', 'data-tax-output-search', 'data-tax-input-search']) {
          if (ae.hasAttribute(attr)) {
            restoreFocusAttr = attr;
            restoreSelStart = typeof ae.selectionStart === 'number' ? ae.selectionStart : null;
            break;
          }
        }
      }
    } catch (_) {}

    hostEl.innerHTML = '';

    const wrap = el(doc, 'div', 'ops-tax-view');
    wrap.setAttribute('data-ops-tax-queue-view', '1');
    wrap.setAttribute('data-tax-scope', scopeFilter);

    // Header (compact Desktop header, Mobile untouched)
    const header = el(doc, 'div', 'ops-tax-header ops-tax-header--compact');
    const titleWrap = el(doc, 'div', '');
    titleWrap.appendChild(el(doc, 'h2', 'ops-tax-header-title', 'Hóa đơn VAT'));
    titleWrap.appendChild(el(doc, 'p', 'ops-tax-header-sub', 'Quản lý yêu cầu xuất VAT, hóa đơn đầu ra và chứng từ hóa đơn đầu vào NCC.'));
    header.appendChild(titleWrap);

    const hActions = el(doc, 'div', 'ops-tax-header-actions');
    const reloadBtn = el(doc, 'button', 'ops-tax-btn');
    reloadBtn.type = 'button';
    reloadBtn.appendChild(createTaxIconSvg(doc, 'refresh'));
    reloadBtn.appendChild(doc.createTextNode('Tải lại'));
    reloadBtn.addEventListener('click', () => {
      if (activeSubTab === 'requests') loadQueueData();
      else if (activeSubTab === 'output') loadOutputInvoices();
      else loadInputInvoices();
    });
    hActions.appendChild(reloadBtn);
    header.appendChild(hActions);
    wrap.appendChild(header);

    if (!allowMutate) {
      wrap.appendChild(el(doc, 'div', 'ops-tax-banner-info', 'Chế độ chỉ xem (Read-Only): các thao tác cập nhật trạng thái VAT đang tạm khóa.'));
    }

    // Strictly 3 Internal Sub-tabs Bar
    const counts = computeQueueCounts();
    const subtabsBar = el(doc, 'div', OPS_TAX_CSS_CLASSES.subtabsBar);
    subtabsBar.setAttribute('role', 'tablist');
    subtabsBar.setAttribute('data-tax-subtabs', '3');

    for (const tab of TAX_QUEUE_SUBTABS) {
      const btn = el(doc, 'button', `ops-tax-subtab-btn${activeSubTab === tab.key ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activeSubTab === tab.key ? 'true' : 'false');
      btn.setAttribute('data-tax-subtab', tab.key);
      btn.appendChild(doc.createTextNode(tab.label));
      if (tab.key === 'requests') {
        btn.appendChild(el(doc, 'span', 'ops-tax-subtab-count', String(counts.openAll)));
      } else if (tab.key === 'output' && outputLoaded) {
        btn.appendChild(el(doc, 'span', 'ops-tax-subtab-count', String(outputInvoices.length)));
      } else if (tab.key === 'input' && inputLoaded) {
        btn.appendChild(el(doc, 'span', 'ops-tax-subtab-count', String(inputInvoices.length)));
      }
      btn.addEventListener('click', () => {
        if (activeSubTab === tab.key) return;
        activeSubTab = tab.key;
        if (tab.key === 'output' && !outputLoaded && !loadingOutput) {
          loadOutputInvoices();
        } else if (tab.key === 'input' && !inputLoaded && !loadingInput) {
          loadInputInvoices();
        } else {
          render();
        }
      });
      subtabsBar.appendChild(btn);
    }
    wrap.appendChild(subtabsBar);

    // Active Sub-tab Content
    if (activeSubTab === 'requests') {
      renderRequestsSubTab(wrap);
    } else if (activeSubTab === 'output') {
      renderOutputSubTab(wrap);
    } else {
      renderInputSubTab(wrap);
    }

    hostEl.appendChild(wrap);

    if (restoreFocusAttr) {
      try {
        const nextFocus = hostEl.querySelector(`[${restoreFocusAttr}]`);
        if (nextFocus && typeof nextFocus.focus === 'function') {
          nextFocus.focus();
          if (restoreSelStart !== null && typeof nextFocus.setSelectionRange === 'function') {
            nextFocus.setSelectionRange(restoreSelStart, restoreSelStart);
          }
        }
      } catch (_) {}
    }
  }

  // Initial load
  render();
  if (activeSubTab === 'output') {
    await Promise.all([loadQueueData(), loadOutputInvoices()]);
  } else if (activeSubTab === 'input') {
    await Promise.all([loadQueueData(), loadInputInvoices()]);
  } else {
    await loadQueueData();
  }

  return function cleanup() {
    destroyed = true;
    if (hostEl) hostEl.innerHTML = '';
  };
}
