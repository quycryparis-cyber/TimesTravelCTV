/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — M03 Tra cứu MST & M04 Form Sales VAT chốt 10:51)
 * VAT Invoice Hub & Sales VAT Request Form (src/views/ops/OpsInvoiceView.js)
 *  - Delegates Tax Accountant 3-tab queue to OpsTaxQueueView.js (renderOpsTaxQueueView)
 *    when actor is Tax Accountant (isTaxAccountantActorUi) and not in Sales form mode.
 *  - M03 MST lookup: supports 10 digits & 10-3 branch using OpsVatShared validator & valid placeholder,
 *    clearly displays per-state feedback next to MST input (invalid format / not found / service busy),
 *    never auto-fills or marks verified on error, never wipes user-entered fields, keeps manual entry flow.
 *  - M04 Sales VAT form (10:51 Desktop 2-col & Mobile 1-col):
 *      * Desktop 2 columns: Left "Thông tin xuất hóa đơn" | Right read-only "Dịch vụ trong đơn" ("Tự đồng bộ")
 *      * Mobile 1 vertical block with inline "Chi tiết" toggle expanding services in-place
 *      * Auto-fills current order Total Receivable formatted with dots (5.000.000), saves integer VND,
 *        direct inline edit with amountDirtyByUser guard & live over-limit warning/block
 *      * Lock policy: locks only VAT request after Tax Accountant clicks Tiếp nhận; unlocks on Trả lại
 *  - Zero Emoji Unicode, Zero external CDN, Zero hardcoded staff IDs, returns cleanup function.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import {
  VALID_MST_PLACEHOLDER,
  VAT_BUYER_TYPES,
  VAT_BUYER_TYPE_LABELS,
  validateVietnamTaxCodeStrictClient,
  formatVndDots,
  parseVndDots,
  isTaxAccountantActorUi,
  normalizeVatBuyerType,
  getVatBuyerFieldLabels,
  validateVatBuyerAndTaxCode,
  renderVatBuyerTypeToggle
} from '../../utils/OpsVatShared.js';

export {
  VALID_MST_PLACEHOLDER,
  validateVietnamTaxCodeStrictClient,
  formatVndDots,
  parseVndDots
};

const SVG_NS = 'http://www.w3.org/2000/svg';

const STATUS_META = Object.freeze({
  pending: { label: 'Chờ tiếp nhận', badgeCls: 'ops-status-waiting_supplier' },
  requested: { label: 'Chờ tiếp nhận', badgeCls: 'ops-status-waiting_supplier' },
  processing: { label: 'Đang xử lý', badgeCls: 'ops-status-draft_unsent' },
  returned: { label: 'Trả lại yêu cầu', badgeCls: 'ops-status-cancelled' },
  verified: { label: 'Đã xác minh', badgeCls: 'ops-status-draft_unsent' },
  issued: { label: 'Đã xuất VAT', badgeCls: 'ops-status-confirmed' },
  rejected: { label: 'Từ chối', badgeCls: 'ops-status-cancelled' },
  withdrawn: { label: 'Đã rút yêu cầu', badgeCls: 'ops-status-cancelled' },
  cancelled_order: { label: 'Đã hủy', badgeCls: 'ops-status-cancelled' }
});

function isCheckboxRbacSource(rbacSource) {
  const s = String(rbacSource || '').trim().toLowerCase();
  return s === 'phan_quyen_75col_a_bw' || s === 'phan_quyen_76col_a_bx' || s === 'phan_quyen_78col_a_bz';
}

async function loadTaxQueueViewRenderer(ctx) {
  if (typeof ctx?.renderOpsTaxQueueView === 'function') {
    return ctx.renderOpsTaxQueueView;
  }
  try {
    const mod = await import('./OpsTaxQueueView.js');
    if (typeof mod?.renderOpsTaxQueueView === 'function') {
      return mod.renderOpsTaxQueueView;
    }
  } catch (err) {
    if (err && err.code !== 'ERR_MODULE_NOT_FOUND') {
      throw err;
    }
  }
  return null;
}

function shouldDelegateToTaxQueueView(actor, ctx = {}, params = {}) {
  if (!isTaxAccountantActorUi(actor)) return false;
  if (params?.forceSalesForm === true || params?.mode === 'sales_form') return false;
  return Boolean(
    typeof ctx?.renderOpsTaxQueueView === 'function'
    || typeof ctx?.client?.confirmVatIssued === 'function'
    || typeof ctx?.client?.listTaxInputInvoices === 'function'
    || typeof ctx?.client?.listTaxOutputInvoices === 'function'
    || typeof ctx?.client?.exportVatRequests1Tab === 'function'
    || Boolean(params?.initialSubTab)
    || Boolean(params?.initialBucket)
    || params?.filterOverdue === true
    || params?.filterDueToday === true
  );
}

function resolveClientAccountingSubrole(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  // v6.11.68 (Item 10): Exclude ados@timestravel.vn from accountant_payment so ADOS requests VAT like Sales on her own orders (cannot issue VAT)
  const actorEmailLower = String(actor.email || '').trim().toLowerCase();
  if (actorEmailLower === 'ados@timestravel.vn') return '';
  if (isTaxAccountantActorUi(actor)) return 'accountant_tax';
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax' || persona === 'accountant_payment') return persona;
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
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
    || perms.ops_finance === true
    || perms.col_AS === true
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
  const buyerType = normalizeVatBuyerType(req.buyerType);
  const missingFields = [];
  if (buyerType === VAT_BUYER_TYPES.INDIVIDUAL) {
    if (!String(req.companyName || req.buyerName || '').trim()) missingFields.push('tên người mua');
    if (!String(req.buyerEmail || '').trim()) missingFields.push('email nhận hóa đơn');
    return missingFields;
  }
  if (!String(req.taxCode || '').trim()) missingFields.push('MST');
  if (!String(req.companyName || req.buyerName || '').trim()) missingFields.push('tên công ty');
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

function resolveMstLookupSourceMeta(source) {
  if (source === 'cache') {
    return {
      code: 'cache',
      badgeLabel: 'Bộ nhớ đệm',
      boxLabel: 'Kết quả tra cứu · Bộ nhớ đệm (đã xác thực GDT)'
    };
  }
  if (source === 'fallback') {
    return {
      code: 'fallback',
      badgeLabel: 'Nguồn dự phòng',
      boxLabel: 'Kết quả tra cứu · Nguồn dự phòng'
    };
  }
  if (source === 'direct') {
    return {
      code: 'direct',
      badgeLabel: 'Đã xác thực GDT',
      boxLabel: 'Kết quả tra cứu đã xác thực GDT'
    };
  }
  if (source === 'saved') {
    return {
      code: 'saved',
      badgeLabel: 'Công ty đã lưu',
      boxLabel: 'Kết quả tra cứu đã xác thực GDT'
    };
  }
  return null;
}

export function isInvoiceAccountant(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (String(actor.email || '').trim().toLowerCase() === 'ados@timestravel.vn') return false;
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

  // Delegate Tax Accountant 3-tab queue to OpsTaxQueueView.js per Wave 1 contract 2.5
  if (shouldDelegateToTaxQueueView(actor, ctx, params)) {
    const taxQueueRenderer = await loadTaxQueueViewRenderer(ctx);
    if (typeof taxQueueRenderer === 'function') {
      return taxQueueRenderer(hostEl, ctx, params);
    }
  }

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
  let buyerVatHistory = [];
  let buyerVatHistorySelectedIdx = '';
  let buyerVatHistoryOrderCode = '';
  const inlineInvNoDraftByOrder = new Map();
  const orderDetailsByCode = new Map();
  let loading = true;
  let loadError = '';
  let busy = false;
  let exportingExcel = false;
  let formConflictState = null; // { code, message }
  let mobileServicesExpanded = false;
  const openCommentOrderCodes = new Set();
  const commentDraftByOrder = new Map();

  // Top-level 2-Queue state: 'REQUESTED' (Có yêu cầu VAT) | 'UNREQUESTED_COMPANY' (TK Công ty chưa yêu cầu VAT)
  let queueTab = params?.queueTab === 'UNREQUESTED_COMPANY' ? 'UNREQUESTED_COMPANY' : 'REQUESTED';
  // Sub-tabs within Queue 1 (Mẫu 4: Chờ xử lý | Đã xuất)
  let mainTab = 'PENDING'; // 'PENDING' | 'ISSUED'
  let subFilter = 'ALL'; // 'ALL' | 'READY' | 'MISSING' | 'REJECTED'
  let filterOpen = false;
  let formExpanded = Boolean(params.orderCode || params.forceSalesForm === true || params.mode === 'sales_form');
  let searchQuery = '';
  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  // Form state
  const formState = {
    orderCode: String(params.orderCode || '').trim().toUpperCase(),
    buyerType: VAT_BUYER_TYPES.BUSINESS,
    selectedSavedIdx: '',
    taxCode: '',
    companyName: '',
    companyAddress: '',
    buyerEmail: '',
    requestedInvoiceAmount: '',
    amountDirtyByUser: false,
    invoiceContent: '',
    note: '',
    inputInvoiceNumber: '',
    inputInvoiceSymbol: '',
    inputInvoiceAmount: '',
    inputInvoiceSupplierName: '',
    inputInvoiceReceivedAt: '',
    verificationStatus: '', // '' | 'verified_gdt' | 'unverified_manual' | 'failed'
    lookupStatus: '', // '' | 'found' | 'not_found' | 'busy' | 'manual' | 'loading' | 'failed'
    lookupSource: '', // '' | 'cache' | 'fallback' | 'direct' | 'saved'
    lookupReason: '',
    lookupMessage: '',
    manualCompanyMode: false
  };

  function getSelectedOrderRecord(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return null;
    const detailRec = orderDetailsByCode.get(clean);
    const listRec = orders.find((o) => String(o?.orderCode || '').trim().toUpperCase() === clean) || null;
    if (detailRec?.order && listRec) return { ...listRec, ...detailRec.order };
    return detailRec?.order || listRec;
  }

  function getOrderTotalReceivable(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return 0;
    const detailRec = orderDetailsByCode.get(clean);
    if (detailRec?.order && Number.isFinite(Number(detailRec.order.totalReceivable))) {
      return Math.max(0, Math.round(Number(detailRec.order.totalReceivable)));
    }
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

  function resolveServiceTypeBadgeLabel(rawType) {
    const t = String(rawType || '').trim().toLowerCase();
    if (t === 'hotel' || t === 'room' || t === 'resort' || t === 'villa') return 'KHÁCH SẠN';
    if (t === 'ticket' || t === 'tickets' || t === 've') return 'VÉ VUI CHƠI';
    if (t === 'landtour' || t === 'tour' || t === 'combo') return 'LANDTOUR';
    return 'DỊCH VỤ LẺ';
  }

  function resolveServiceItemSellAmount(item = {}) {
    const directCandidates = [
      item.totalSellVnd,
      item.totalSell,
      item.sellTotalVnd,
      item.sellAmount,
      item.totalReceivable,
      item.amountVnd,
      item.totalPrice
    ];
    for (const c of directCandidates) {
      if (c !== null && c !== undefined && c !== '' && Number.isFinite(Number(c))) {
        return Math.max(0, Math.round(Number(c)));
      }
    }
    const rooms = Math.max(1, Number(item.roomsCount || item.qty || 1));
    const nights = Math.max(1, Number(item.nights || 1));
    if (Number.isFinite(Number(item.sellPricePerNight)) && Number(item.sellPricePerNight) > 0) {
      return Math.round(Number(item.sellPricePerNight) * rooms * nights);
    }
    if (Number.isFinite(Number(item.unitSellPrice)) && Number(item.unitSellPrice) > 0) {
      return Math.round(Number(item.unitSellPrice) * Math.max(1, Number(item.qty || 1)));
    }
    return 0;
  }

  function resolveOrderServiceDisplayItems(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return [];
    const detailRec = orderDetailsByCode.get(clean);
    const ord = getSelectedOrderRecord(clean);
    const rawItems = Array.isArray(detailRec?.items) && detailRec.items.length
      ? detailRec.items
      : (Array.isArray(ord?.items) && ord.items.length ? ord.items : []);

    if (rawItems.length) {
      return rawItems.map((it, idx) => {
        const sType = String(it?.serviceType || '').trim().toLowerCase();
        const typeLabel = resolveServiceTypeBadgeLabel(sType);
        const title = String(it?.supplierName || it?.serviceName || it?.hotelName || it?.title || `Dịch vụ ${idx + 1}`).trim();
        const detailParts = [];
        if (it?.roomTypeName) detailParts.push(String(it.roomTypeName).trim());
        if (sType === 'ticket' || sType === 'tickets' || sType === 've') {
          const qty = Math.max(1, Number(it?.qty || it?.ticketQty || 1));
          detailParts.push(`${qty} vé`);
        } else if (sType === 'hotel' || sType === 'room' || sType === 'resort' || sType === 'villa') {
          const rCnt = Math.max(1, Number(it?.roomsCount || it?.qty || 1));
          const nCnt = Math.max(1, Number(it?.nights || 1));
          detailParts.push(`${rCnt} phòng x ${nCnt} đêm`);
        } else if (Number(it?.qty) > 0) {
          detailParts.push(`${Math.round(Number(it.qty))} lượt`);
        }
        const datePart = it?.checkIn && it?.checkOut
          ? `${formatDateVi(it.checkIn)} -> ${formatDateVi(it.checkOut)}`
          : (it?.serviceDate ? formatDateVi(it.serviceDate) : (it?.checkIn ? formatDateVi(it.checkIn) : ''));
        return {
          typeLabel,
          title,
          metaLine: detailParts.join(' · '),
          dateLine: datePart,
          amountVnd: resolveServiceItemSellAmount(it)
        };
      });
    }

    if (ord) {
      const title = String(ord.primaryServiceName || ord.serviceSummary || ord.orderName || `Đơn ${clean}`).trim();
      const datePart = ord.checkIn && ord.checkOut
        ? `${formatDateVi(ord.checkIn)} -> ${formatDateVi(ord.checkOut)}`
        : (ord.serviceDate ? formatDateVi(ord.serviceDate) : '');
      return [{
        typeLabel: resolveServiceTypeBadgeLabel(ord.serviceType || 'hotel'),
        title,
        metaLine: ord.roomSummary || '',
        dateLine: datePart,
        amountVnd: getOrderTotalReceivable(clean)
      }];
    }
    return [];
  }

  async function loadOrderDetailForForm(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean || !ctx.client || typeof ctx.client.getOrderDetail !== 'function') return;
    try {
      const res = await ctx.client.getOrderDetail(clean);
      if (destroyed) return;
      if (res && (res.order || Array.isArray(res.items))) {
        orderDetailsByCode.set(clean, {
          order: res.order || null,
          items: Array.isArray(res.items) ? res.items : []
        });
        if (formState.orderCode === clean) {
          const existing = findExistingVatForOrder(clean);
          const freshTotal = getOrderTotalReceivable(clean);
          if (!formState.amountDirtyByUser && !existing && freshTotal > 0) {
            formState.requestedInvoiceAmount = String(freshTotal);
          }
          render();
        }
      }
    } catch {}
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

  function hydrateFormFromOrderVat(code, { preserveDirtyAmount = false } = {}) {
    const existing = findExistingVatForOrder(code);
    const totalRec = getOrderTotalReceivable(code);
    if (!existing) {
      formState.buyerType = VAT_BUYER_TYPES.BUSINESS;
      if (!(preserveDirtyAmount && formState.amountDirtyByUser)) {
        formState.requestedInvoiceAmount = totalRec > 0 ? String(totalRec) : '';
        formState.amountDirtyByUser = false;
      }
      return;
    }
    formState.buyerType = normalizeVatBuyerType(existing.buyerType);
    formState.selectedSavedIdx = '';
    formState.taxCode = String(existing.taxCode || '').trim();
    formState.companyName = String(existing.companyName || existing.buyerName || '').trim();
    formState.companyAddress = String(existing.companyAddress || '').trim();
    formState.buyerEmail = String(existing.buyerEmail || '').trim();
    const rawSavedAmt = existing.requestedInvoiceAmount ?? existing.totalAmount;
    const hasSavedAmt = rawSavedAmt !== null && rawSavedAmt !== undefined && rawSavedAmt !== '' && Number(rawSavedAmt) > 0;
    if (!(preserveDirtyAmount && formState.amountDirtyByUser)) {
      const amt = Number(hasSavedAmt ? rawSavedAmt : (existing.totalReceivable ?? totalRec));
      formState.requestedInvoiceAmount = Number.isFinite(amt) && amt > 0
        ? String(Math.round(amt))
        : (totalRec > 0 ? String(totalRec) : '');
      // Opening an existing saved VAT request marks amountDirtyByUser=true so sync never resets saved partial amount
      formState.amountDirtyByUser = Boolean(hasSavedAmt);
    }
    formState.invoiceContent = String(existing.invoiceContent || '').trim();
    formState.note = String(existing.note || '').trim();
    formState.inputInvoiceNumber = String(existing.inputInvoiceNumber || '').trim();
    formState.inputInvoiceSymbol = String(existing.inputInvoiceSymbol || '').trim();
    formState.inputInvoiceAmount = existing.inputInvoiceAmount != null ? String(existing.inputInvoiceAmount) : '';
    formState.inputInvoiceSupplierName = String(existing.inputInvoiceSupplierName || '').trim();
    formState.inputInvoiceReceivedAt = String(existing.inputInvoiceReceivedAt || '').slice(0, 10);
    formState.verificationStatus = String(existing.verificationStatus || 'unverified_manual').trim();
    formState.lookupSource = '';
    formState.manualCompanyMode = formState.verificationStatus !== 'verified_gdt';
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

  function normalizeBuyerVatProfileClient(c) {
    if (!c || typeof c !== 'object') return null;
    const buyerType = normalizeVatBuyerType(c.buyerType);
    const taxCode = String(c.taxCode || c.mst || '').trim();
    const companyName = String(c.companyName || c.buyerName || c.name || '').trim();
    if (!companyName && !taxCode) return null;
    return {
      id: String(c.id || c.companyId || taxCode || companyName).trim(),
      buyerType,
      taxCode,
      companyName,
      companyAddress: String(c.companyAddress || c.address || '').trim(),
      buyerEmail: String(c.buyerEmail || c.email || c.receiverEmail || '').trim(),
      verificationStatus: c.verificationStatus === 'verified_gdt' || c.verifiedGdt === true ? 'verified_gdt' : 'unverified_manual',
      verifiedGdt: Boolean(taxCode && (c.verificationStatus === 'verified_gdt' || c.verifiedGdt === true)),
      updatedAt: String(c.updatedAt || c.savedAt || '').trim()
    };
  }

  function applyBuyerVatProfileToForm(picked, { sourceLabel = 'Lịch sử xuất VAT của khách' } = {}) {
    if (!picked || typeof picked !== 'object') return;
    // STRICT Item 10 invariant: NEVER auto-copy requestedInvoiceAmount or invoiceContent/description from prior orders!
    formState.buyerType = normalizeVatBuyerType(picked.buyerType);
    formState.taxCode = picked.taxCode || '';
    formState.companyName = picked.companyName || '';
    formState.companyAddress = picked.companyAddress || '';
    formState.buyerEmail = picked.buyerEmail || '';
    formState.verificationStatus = picked.verifiedGdt ? 'verified_gdt' : 'unverified_manual';
    formState.lookupStatus = picked.verifiedGdt ? 'found' : '';
    formState.lookupSource = picked.verifiedGdt ? 'saved' : '';
    formState.lookupReason = picked.verifiedGdt ? 'saved_verified' : 'buyer_vat_history';
    formState.lookupMessage = picked.verifiedGdt
      ? `Đã điền tự động từ ${sourceLabel} (đã xác thực GDT).`
      : `Đã điền thông tin đơn vị từ ${sourceLabel} (vui lòng kiểm tra số tiền và nội dung HĐ của đơn mới).`;
    formState.manualCompanyMode = !picked.verifiedGdt;
  }

  async function loadCustomerCompaniesForOrder(orderCode) {
    const cleanCode = String(orderCode || '').trim().toUpperCase();
    const ord = getSelectedOrderRecord(cleanCode) || orders.find((o) => String(o?.orderCode || '').toUpperCase() === cleanCode);
    if (!ctx.client) return;

    const historyProfiles = [];
    const reqBody = {
      orderCode: cleanCode,
      ...(ord?.customerId ? { customerId: ord.customerId } : {}),
      ...(ord?.agencyId ? { agencyId: ord.agencyId } : {}),
      ...(ord?.guestPhone || ord?.customerPhone ? { phone: ord.guestPhone || ord.customerPhone } : {})
    };

    try {
      let histRes = null;
      if (typeof ctx.client.getBuyerVatHistory === 'function') {
        histRes = await ctx.client.getBuyerVatHistory(reqBody);
      } else if (typeof ctx.client._request === 'function') {
        histRes = await ctx.client._request('/api/ops-invoices', {
          method: 'POST',
          body: { action: 'get_buyer_vat_history', ...reqBody }
        });
      }
      if (destroyed) return;
      const rawProfiles = Array.isArray(histRes?.profiles)
        ? histRes.profiles
        : (Array.isArray(histRes?.savedInvoiceCompanies) ? histRes.savedInvoiceCompanies : []);
      for (const p of rawProfiles) {
        const norm = normalizeBuyerVatProfileClient(p);
        if (norm) historyProfiles.push(norm);
      }
    } catch {}

    if (historyProfiles.length === 0 && ord && typeof ctx.client.searchCustomers === 'function') {
      const query = ord.guestPhone || ord.guestRepName || '';
      if (query) {
        try {
          const res = await ctx.client.searchCustomers(query);
          if (destroyed) return;
          const custs = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
          for (const c of custs) {
            if (Array.isArray(c?.savedInvoiceCompanies)) {
              for (const p of c.savedInvoiceCompanies) {
                const norm = normalizeBuyerVatProfileClient(p);
                if (norm) historyProfiles.push(norm);
              }
            }
          }
        } catch {}
      }
    }

    if (destroyed) return;
    const dedupMap = new Map();
    for (const p of historyProfiles) {
      const k = p.taxCode
        ? `mst:${p.taxCode.toLowerCase()}`
        : `name:${p.buyerType}:${p.companyName.toLowerCase()}:${p.buyerEmail.toLowerCase()}`;
      if (!dedupMap.has(k)) dedupMap.set(k, p);
    }
    buyerVatHistory = Array.from(dedupMap.values()).slice(0, 20);
    buyerVatHistoryOrderCode = cleanCode;
    buyerVatHistorySelectedIdx = '';

    const verifiedExtras = buyerVatHistory.filter((p) => p.buyerType === VAT_BUYER_TYPES.BUSINESS && p.verifiedGdt);
    if (verifiedExtras.length) {
      savedCompanies = collectSavedCompanies(requests, [...verifiedExtras, ...savedCompanies]);
    }

    // Auto-fill most recent buyer profile when opening a NEW VAT request form with empty buyer fields
    // NEVER overwrite existing VAT request or user-typed fields, and NEVER copy amount/invoiceContent!
    const existingVat = findExistingVatForOrder(cleanCode);
    if (
      cleanCode === formState.orderCode
      && !existingVat
      && buyerVatHistory.length > 0
      && !formState.companyName.trim()
      && !formState.taxCode.trim()
    ) {
      buyerVatHistorySelectedIdx = '0';
      applyBuyerVatProfileToForm(buyerVatHistory[0]);
    }
    render();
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
      orderDetailsByCode.clear();

      const extraSaved = Array.isArray(invRes?.savedCompanies) ? invRes.savedCompanies : [];
      savedCompanies = collectSavedCompanies(requests, extraSaved);
      if (formState.orderCode) {
        if (typeof ctx.client.getOrderDetail === 'function') {
          try {
            const det = await ctx.client.getOrderDetail(formState.orderCode);
            if (!destroyed && det && (det.order || Array.isArray(det.items))) {
              orderDetailsByCode.set(formState.orderCode, {
                order: det.order || null,
                items: Array.isArray(det.items) ? det.items : []
              });
            }
          } catch {}
        }
        if (destroyed) return;
        if (!formState.taxCode && !formState.companyName) {
          hydrateFormFromOrderVat(formState.orderCode, { preserveDirtyAmount: true });
        } else if (!formState.amountDirtyByUser && !findExistingVatForOrder(formState.orderCode)) {
          const freshTotal = getOrderTotalReceivable(formState.orderCode);
          if (freshTotal > 0) formState.requestedInvoiceAmount = String(freshTotal);
        }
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

      const fallbackOrderStatusRows = [...requests, ...unrequestedCompanyQueue].map((r) => {
        const stNorm = normalizeStatus(r.status);
        const isUnrequested = String(r.status || '').trim().toLowerCase() === 'unrequested';
        const isCancelledOrd = Boolean(r.isOrderCancelled === true || r.orderCancelled === true || stNorm === 'cancelled_order');
        const hasActiveReq = !isUnrequested
          && r.requestedBySales !== false
          && stNorm !== 'rejected'
          && stNorm !== 'withdrawn'
          && !(isCancelledOrd && stNorm !== 'issued');
        const reqAmtRaw = hasActiveReq ? Number(r.requestedInvoiceAmount ?? r.requestedAmount ?? r.totalAmount) : NaN;
        const vatStatusLabel = isCancelledOrd && stNorm !== 'issued'
          ? 'Chưa yêu cầu\nDừng xuất'
          : (r.needsVatWarning ? 'Chưa yêu cầu\nCần xuất VAT' : (isUnrequested ? 'Chưa yêu cầu' : (STATUS_META[stNorm]?.label || 'Chưa yêu cầu')));
        return {
          orderCode: r.orderCode || '',
          supplierCodeDisplay: r.supplierCodeDisplay || 'Chờ CODE',
          createdByName: r.salesName || r.createdByName || '',
          checkIn: r.checkIn || '',
          checkOut: r.checkOut || '',
          serviceSummary: r.serviceSummary || '',
          roomSummary: r.roomSummary || '',
          roomCountDisplay: (r.roomCountDisplay !== '' && r.roomCountDisplay !== null && r.roomCountDisplay !== undefined && Number(r.roomCountDisplay) > 0)
            ? Math.floor(Number(r.roomCountDisplay))
            : '',
          totalReceivable: Number.isFinite(Number(r.totalReceivable)) ? Math.max(0, Math.round(Number(r.totalReceivable))) : 0,
          actualReceived: Number.isFinite(Number(r.actualReceived)) ? Math.max(0, Math.round(Number(r.actualReceived))) : 0,
          paymentSourcesLabel: r.paymentSourcesLabel || (r.hasCompanyBankReceipt ? 'TK công ty' : ''),
          customerOrCompanyName: r.companyName || r.buyerName || r.guestRepName || '',
          payerEntityDisplay: r.payerEntityDisplay || (Number(r.actualReceived) > 0 ? 'Chưa xác minh\nngười chuyển' : 'Chưa thu'),
          vatStatus: stNorm,
          vatStatusLabel,
          requestedInvoiceAmount: Number.isFinite(reqAmtRaw) && reqAmtRaw >= 0 ? Math.round(reqAmtRaw) : null,
          invoiceNumber: r.invoiceNumber || '',
          effectiveNote: r.note || r.cancelWarning || '',
          orderDisplayName: r.orderDisplayName || r.serviceSummary || r.orderCode || '',
          isInternational: r.isInternational === true,
          orderStatus: isCancelledOrd ? 'cancelled' : (r.orderStatus || 'confirmed'),
          orderStatusLabelVi: r.orderStatusLabelVi || (isCancelledOrd ? 'Đã hủy' : 'Đã xác nhận'),
          isOrderCancelled: isCancelledOrd
        };
      });

      const fallbackDetailRows = requests.filter((r) => (
        r.requestedBySales !== false
        && normalizeStatus(r.status) !== 'rejected'
        && normalizeStatus(r.status) !== 'withdrawn'
        && normalizeStatus(r.status) !== 'cancelled_order'
        && !(r.isOrderCancelled === true && normalizeStatus(r.status) !== 'issued')
      )).map((r, idx) => {
        const rawAmt = Number(r.requestedInvoiceAmount ?? r.totalAmount ?? r.totalReceivable);
        const totalAmt = Number.isFinite(rawAmt) ? Math.round(rawAmt) : 0;
        const rate = Number.isFinite(Number(r.vatRateApplied)) ? Number(r.vatRateApplied) : 8;
        const preTax = rate > 0 ? Math.round(totalAmt / (1 + rate / 100)) : totalAmt;
        const stNorm = normalizeStatus(r.status);
        return {
          stt: idx + 1,
          orderCode: r.orderCode || '',
          companyName: r.companyName || r.buyerName || '',
          taxCode: r.taxCode || '',
          companyAddress: r.companyAddress || '',
          receiverEmail: r.buyerEmail || '',
          invoiceContent: r.invoiceContent || r.note || 'Dịch vụ du lịch',
          amountPreTax: preTax,
          vatRatePct: rate,
          vatAmount: totalAmt - preTax,
          totalAmount: totalAmt,
          invoiceSymbol: r.invoiceSymbol || '',
          invoiceNumber: r.invoiceNumber || '',
          status: stNorm,
          missingInvoiceNumber: stNorm === 'issued' && !String(r.invoiceNumber || '').trim()
        };
      });

      const orderStatusRows = Array.isArray(payload?.orderStatusRows)
        ? payload.orderStatusRows
        : (Array.isArray(payload?.tab1?.rows)
          ? payload.tab1.rows
          : (Array.isArray(payload?.sheets?.[0]?.rows) ? payload.sheets[0].rows : fallbackOrderStatusRows));
      const detailRows = Array.isArray(payload?.detailRows)
        ? payload.detailRows
        : (Array.isArray(payload?.tab2?.rows)
          ? payload.tab2.rows
          : (Array.isArray(payload?.sheets?.[1]?.rows) ? payload.sheets[1].rows : fallbackDetailRows));
      const periodLabel = String(payload?.periodLabel || '').trim();

      const sheets = Array.isArray(payload?.sheets) && payload.sheets.length === 2
        ? payload.sheets
        : [
          {
            name: 'Tình trạng đơn',
            columns: [
              { key: 'orderCode', header: 'Mã đơn', type: 'string', width: 16 },
              { key: 'supplierCodeDisplay', header: 'CODE NCC', type: 'string', width: 14 },
              { key: 'createdByName', header: 'Nhân viên phụ trách', type: 'string', width: 18 },
              { key: 'checkIn', header: 'Check-in', type: 'date', width: 13 },
              { key: 'checkOut', header: 'Check-out', type: 'date', width: 13 },
              { key: 'serviceSummary', header: 'Dịch vụ / NCC', type: 'string', width: 24 },
              { key: 'roomSummary', header: 'Hạng phòng', type: 'string', width: 20 },
              { key: 'roomCountDisplay', header: 'Số phòng', type: 'number', width: 10 },
              { key: 'totalReceivable', header: 'Tổng thu khách', type: 'number', width: 16 },
              { key: 'actualReceived', header: 'Đã thu', type: 'number', width: 16 },
              { key: 'paymentSourcesLabel', header: 'Nguồn thu', type: 'string', width: 14 },
              { key: 'customerOrCompanyName', header: 'Tên khách / đơn vị', type: 'string', width: 22 },
              { key: 'payerEntityDisplay', header: 'Tên người / đơn vị chuyển tiền', type: 'string', width: 26 },
              { key: 'vatStatusLabel', header: 'Trạng thái VAT', type: 'string', width: 18 },
              { key: 'requestedInvoiceAmount', header: 'Tiền yêu cầu VAT', type: 'number', width: 16 },
              { key: 'invoiceNumber', header: 'Số hóa đơn', type: 'string', width: 15 },
              { key: 'effectiveNote', header: 'Ghi chú', type: 'string', width: 22 },
              { key: 'orderDisplayName', header: 'Tên đơn hàng', type: 'string', width: 24 },
              { key: 'orderStatusLabelVi', header: 'Trạng thái đơn', type: 'string', width: 16 }
            ],
            rows: orderStatusRows
          },
          {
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
            rows: detailRows
          }
        ];

      const fileName = payload?.fileName || `TimesTravel_VAT_2Tabs_${todayIso()}.xlsx`;
      let downloaded = false;
      try {
        const { buildVatExcel2TabsXlsx, buildOpsWorkbookXlsx, triggerXlsxDownload } = await import('../../utils/OpsXlsxBuilder.js');
        const bytes = typeof buildVatExcel2TabsXlsx === 'function'
          ? buildVatExcel2TabsXlsx({ periodLabel, orderStatusRows, detailRows })
          : buildOpsWorkbookXlsx({ sheets });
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

    const reqBuyerType = normalizeVatBuyerType(req.buyerType);
    const metaAlert = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      `${VAT_BUYER_TYPE_LABELS[reqBuyerType]} · ${req.companyName || req.buyerName || 'Người mua'} · MST: ${req.taxCode || (reqBuyerType === VAT_BUYER_TYPES.INDIVIDUAL ? 'Không có' : '—')}${req.buyerEmail ? ` · ${req.buyerEmail}` : ''}`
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
    const buyerType = normalizeVatBuyerType(formState.buyerType);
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
    const buyerCheck = validateVatBuyerAndTaxCode({
      buyerType,
      taxCode,
      companyName,
      buyerName: companyName
    });
    if (!buyerCheck.ok) {
      const isMstErr = buyerCheck.errorCode && buyerCheck.errorCode.includes('TAX_CODE');
      if (isMstErr || buyerCheck.errorCode === 'INVALID_TAX_BRANCH_CODE') {
        formState.verificationStatus = 'failed';
        formState.lookupStatus = 'failed';
        formState.lookupMessage = `${buyerCheck.message} (Mã lỗi: ${buyerCheck.errorCode})`;
        return { ok: false, message: buyerCheck.message, rerender: true };
      }
      return { ok: false, message: buyerCheck.message };
    }
    if (buyerType === VAT_BUYER_TYPES.BUSINESS && !companyAddress) {
      return { ok: false, message: 'Vui lòng nhập đầy đủ Mã số thuế, Tên công ty và Địa chỉ công ty.' };
    }

    const rawAmtStr = String(formState.requestedInvoiceAmount ?? '').trim();
    let requestedInvoiceAmount = orderTotal;
    if (rawAmtStr !== '') {
      const parsedAmt = parseVndDots(rawAmtStr);
      if (parsedAmt === null || !Number.isFinite(parsedAmt) || !Number.isInteger(parsedAmt) || parsedAmt <= 0) {
        return { ok: false, message: 'Số tiền yêu cầu xuất hóa đơn phải là số nguyên dương lớn hơn 0đ.' };
      }
      if (orderTotal > 0 && parsedAmt > orderTotal) {
        return {
          ok: false,
          message: `Số tiền yêu cầu xuất VAT (${formatVnd(parsedAmt)}) vượt quá Tổng thu khách hiện hành (${formatVnd(orderTotal)}). Vui lòng điều chỉnh trước khi gửi.`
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
        buyerType,
        buyerName: companyName,
        taxCode: buyerCheck.normalizedTaxCode,
        companyName,
        companyAddress,
        buyerEmail,
        ...(requestedInvoiceAmount > 0 ? { requestedInvoiceAmount, requestedAmount: requestedInvoiceAmount } : {}),
        invoiceContent,
        note,
        verificationStatus: buyerCheck.normalizedTaxCode && formState.verificationStatus === 'verified_gdt' ? 'verified_gdt' : 'unverified_manual',
        verifiedGdt: Boolean(buyerCheck.normalizedTaxCode && formState.verificationStatus === 'verified_gdt')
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
    const previewBuyerType = normalizeVatBuyerType(p.buyerType);
    const summaryRows = [
      ['Mã đơn hàng', p.orderCode],
      ['Loại hóa đơn', VAT_BUYER_TYPE_LABELS[previewBuyerType] || 'Doanh nghiệp'],
      [
        'Mã số thuế (MST)',
        p.taxCode
          ? `${p.taxCode} (${p.verifiedGdt ? 'Đã xác thực GDT' : 'Chưa xác thực GDT — nhập tay'})`
          : 'Không có (Cá nhân)'
      ],
      [previewBuyerType === VAT_BUYER_TYPES.INDIVIDUAL ? 'Họ tên người mua' : 'Tên công ty', p.companyName],
      ['Địa chỉ', p.companyAddress || 'Không có'],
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
    const card = el(doc, 'section', 'ops-card ops-vat-sales-card');
    card.setAttribute('data-vat-sales-form', 'true');

    const existingReq = findExistingVatForOrder(formState.orderCode);
    const existingStatus = existingReq ? normalizeStatus(existingReq.status) : '';
    const isReadOnlyIssued = Boolean(
      formConflictState
      || (existingReq && (existingStatus === 'issued' || existingStatus === 'processing') && !isAccountant)
    );
    const selectedOrder = getSelectedOrderRecord(formState.orderCode);
    const selectedOrderTotal = getOrderTotalReceivable(formState.orderCode);
    const serviceItems = resolveOrderServiceDisplayItems(formState.orderCode);

    // Top order summary strip (no repeated outer "Thông tin xuất hóa đơn" heading)
    const orderStrip = el(doc, 'div', 'ops-vat-order-strip');
    const stripLeft = el(doc, 'div', 'ops-vat-order-strip-left');
    const orderSelectRow = el(doc, 'div', 'ops-vat-order-select-row');

    const orderSelect = doc.createElement('select');
    orderSelect.className = 'ops-select ops-vat-order-select';
    orderSelect.setAttribute('data-field', 'orderCode');
    orderSelect.setAttribute('aria-label', 'Chọn hoặc đổi đơn hàng xuất VAT');
    const defOpt = doc.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '-- Chọn đơn hàng --';
    orderSelect.appendChild(defOpt);

    // Locked orders remain 100% eligible for VAT requests; exclude only cancelled/deleted orders
    const openOrders = orders.filter((o) => o && o.status !== 'cancelled' && o.status !== 'deleted' && o.isDeleted !== true);
    for (const o of openOrders) {
      const opt = doc.createElement('option');
      opt.value = o.orderCode;
      // Tax Isolation: NEVER render NET/Profit/Payable in dropdown options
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
      formConflictState = null;
      formState.orderCode = orderSelect.value;
      formState.buyerType = VAT_BUYER_TYPES.BUSINESS;
      formState.taxCode = '';
      formState.companyName = '';
      formState.companyAddress = '';
      formState.buyerEmail = '';
      formState.requestedInvoiceAmount = '';
      formState.amountDirtyByUser = false;
      formState.invoiceContent = '';
      formState.note = '';
      formState.verificationStatus = '';
      formState.lookupStatus = '';
      formState.lookupSource = '';
      formState.lookupReason = '';
      formState.lookupMessage = '';
      formState.manualCompanyMode = false;
      mobileServicesExpanded = false;
      if (formState.orderCode) {
        hydrateFormFromOrderVat(formState.orderCode);
        loadOrderDetailForForm(formState.orderCode);
        loadCustomerCompaniesForOrder(formState.orderCode);
      }
      render();
    });

    if (formState.orderCode) {
      const codePill = el(doc, 'span', 'ops-vat-order-code-pill', formState.orderCode);
      codePill.setAttribute('data-vat-selected-order', formState.orderCode);
      orderSelectRow.appendChild(codePill);
    }
    orderSelectRow.appendChild(orderSelect);

    const stripSubParts = [];
    if (selectedOrder?.guestRepName) stripSubParts.push(selectedOrder.guestRepName);
    if (serviceItems.length) stripSubParts.push(`${serviceItems.length} dịch vụ`);
    const stripSub = el(
      doc,
      'div',
      'ops-vat-order-strip-sub',
      stripSubParts.length ? stripSubParts.join(' · ') : 'Chọn đơn hàng để tự động đồng bộ Tổng thu khách và dịch vụ đối chiếu'
    );
    stripLeft.append(orderSelectRow, stripSub);

    const stripRight = el(doc, 'div', 'ops-vat-order-strip-right');
    const stPillLabel = existingReq
      ? (STATUS_META[existingStatus]?.label || 'Chờ tiếp nhận')
      : 'Chưa gửi';
    const stPillTone = existingStatus === 'issued'
      ? 'is-mint'
      : (existingStatus === 'returned' || existingStatus === 'rejected' ? 'is-peach' : 'is-amber');
    const statusPill = el(doc, 'span', `ops-fin-pill-tag ${stPillTone}`, stPillLabel);
    statusPill.setAttribute('data-vat-form-status', existingStatus || 'unsent');

    const maxBox = el(doc, 'div', 'ops-vat-max-box');
    maxBox.append(
      el(doc, 'span', 'ops-vat-max-label', 'Tối đa xuất VAT'),
      el(doc, 'strong', 'ops-vat-max-value', selectedOrderTotal > 0 ? formatVnd(selectedOrderTotal) : '—')
    );
    maxBox.setAttribute('data-vat-max-amount', String(selectedOrderTotal));
    stripRight.append(statusPill, maxBox);

    orderStrip.append(stripLeft, stripRight);
    card.appendChild(orderStrip);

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
      const bannerParts = [`Hồ sơ VAT-${formState.orderCode}`, `Trạng thái: ${stMeta.label}`];
      if (existingReq.invoiceNumber) bannerParts.push(`Số HĐ: ${existingReq.invoiceNumber}`);
      if (existingReq.issuedDate || existingReq.issuedAt) {
        bannerParts.push(`Phát hành: ${formatDateVi(existingReq.issuedDate || existingReq.issuedAt)}`);
      }
      if (existingStatus === 'processing' && !isAccountant) {
        bannerParts.push('Kế toán thuế đã tiếp nhận xử lý — khóa sửa riêng yêu cầu VAT cho đến khi được trả lại bổ sung.');
      } else if (existingStatus === 'issued' && !isAccountant) {
        bannerParts.push('Hóa đơn đã phát hành — Sales chỉ xem, vui lòng liên hệ Kế toán thuế nếu cần điều chỉnh.');
      } else if (existingStatus === 'returned') {
        bannerParts.push('Kế toán thuế đã trả lại bổ sung — Sales có thể chỉnh sửa và gửi lại.');
      }
      const vatBanner = el(doc, 'div', `ops-alert ${vatBannerCls}`, bannerParts.join(' \u00b7 '));
      vatBanner.setAttribute('data-vat-record-id', `VAT-${formState.orderCode}`);
      card.appendChild(vatBanner);
    }

    const form = el(doc, 'form', 'ops-vat-sales-form-el');

    // Main 2-column Desktop / 1-block Mobile layout (chốt 10:51 — NO 1/2 numbering, NO repeated titles)
    const twoColGrid = el(doc, 'div', 'ops-vat-sales-grid');
    twoColGrid.setAttribute('data-vat-layout', '2col-desktop-1col-mobile');

    // === LEFT COLUMN: Thông tin xuất hóa đơn ===
    const leftCol = el(doc, 'div', 'ops-vat-sales-col ops-vat-sales-col-form');
    leftCol.setAttribute('data-vat-col', 'form');
    const leftHead = el(doc, 'div', 'ops-vat-col-head');
    leftHead.appendChild(el(doc, 'h3', 'ops-vat-col-title', 'Thông tin xuất hóa đơn'));
    leftCol.appendChild(leftHead);

    const activeBuyerType = normalizeVatBuyerType(formState.buyerType);
    const buyerLabels = getVatBuyerFieldLabels(activeBuyerType);
    const isIndividualBuyer = activeBuyerType === VAT_BUYER_TYPES.INDIVIDUAL;

    // 0. M35.09 / Item 10a Buyer type selector: Doanh nghiệp (default) | Cá nhân
    const buyerTypeToggle = renderVatBuyerTypeToggle({
      doc,
      value: activeBuyerType,
      disabled: isReadOnlyIssued,
      onChange: (nextType) => {
        const prevType = normalizeVatBuyerType(formState.buyerType);
        const resolvedNext = normalizeVatBuyerType(nextType);
        formState.buyerType = resolvedNext;
        if (prevType === VAT_BUYER_TYPES.BUSINESS && resolvedNext === VAT_BUYER_TYPES.INDIVIDUAL) {
          formState.companyName = '';
          formState.taxCode = '';
          formState.companyAddress = '';
          formState.selectedSavedIdx = '';
          formState.verificationStatus = '';
          formState.lookupStatus = '';
          formState.lookupSource = '';
          formState.lookupReason = '';
          formState.lookupMessage = '';
          formState.manualCompanyMode = false;
        } else if (resolvedNext === VAT_BUYER_TYPES.INDIVIDUAL && formState.lookupStatus === 'failed' && !formState.taxCode.trim()) {
          formState.lookupStatus = '';
          formState.lookupMessage = '';
          formState.verificationStatus = '';
        }
        render();
      }
    });
    leftCol.appendChild(buyerTypeToggle);

    // 0b. Item 10 Buyer VAT Profile History selector (multi-entity selector when customer has saved history; NEVER copies amount or description!)
    if (buyerVatHistory.length >= 2 || (buyerVatHistory.length === 1 && !isIndividualBuyer && savedCompanies.length === 0)) {
      const fHist = el(doc, 'label', 'ops-field');
      fHist.setAttribute('data-buyer-vat-history-wrap', 'true');
      fHist.appendChild(el(doc, 'span', 'ops-label', `Lịch sử đơn vị xuất VAT của khách (${buyerVatHistory.length} pháp nhân)`));
      const histSel = doc.createElement('select');
      histSel.className = 'ops-select';
      histSel.setAttribute('data-field', 'buyerVatHistory');
      histSel.disabled = isReadOnlyIssued;
      const hDef = doc.createElement('option');
      hDef.value = '';
      hDef.textContent = `Chọn nhanh đơn vị đã xuất trước đây (${buyerVatHistory.length}) — giữ nguyên số tiền & nội dung đơn mới`;
      histSel.appendChild(hDef);
      buyerVatHistory.forEach((p, idx) => {
        const opt = doc.createElement('option');
        opt.value = String(idx);
        const typeTag = p.buyerType === VAT_BUYER_TYPES.INDIVIDUAL ? '[Cá nhân]' : (p.taxCode ? `[${p.taxCode}]` : '[DN]');
        opt.textContent = `${typeTag} ${p.companyName}${p.buyerEmail ? ` · ${p.buyerEmail}` : ''}`;
        histSel.appendChild(opt);
      });
      histSel.value = buyerVatHistorySelectedIdx || '';
      histSel.addEventListener('change', () => {
        buyerVatHistorySelectedIdx = histSel.value;
        const idx = Number(histSel.value);
        if (histSel.value !== '' && Number.isInteger(idx) && buyerVatHistory[idx]) {
          applyBuyerVatProfileToForm(buyerVatHistory[idx]);
          render();
        }
      });
      fHist.appendChild(histSel);
      leftCol.appendChild(fHist);
    }

    // 1. Saved company selector (shown for Business invoices)
    if (!isIndividualBuyer) {
      const fSaved = el(doc, 'label', 'ops-field');
      fSaved.appendChild(el(doc, 'span', 'ops-label', 'Chọn công ty đã lưu (nếu có)'));
      const savedSel = doc.createElement('select');
      savedSel.className = 'ops-select';
      savedSel.setAttribute('data-field', 'savedCompany');
      savedSel.disabled = isReadOnlyIssued;
      const sDef = doc.createElement('option');
      sDef.value = '';
      sDef.textContent = savedCompanies.length
        ? `Chọn công ty đã xác thực (${savedCompanies.length}) hoặc nhập MST mới`
        : 'Chọn công ty đã xác thực hoặc nhập MST mới';
      savedSel.appendChild(sDef);

      savedCompanies.forEach((c, idx) => {
        const opt = doc.createElement('option');
        opt.value = String(idx);
        opt.textContent = `${c.taxCode ? `[${c.taxCode}] ` : ''}${c.companyName}`;
        savedSel.appendChild(opt);
      });
      savedSel.value = formState.selectedSavedIdx || '';
      savedSel.addEventListener('change', () => {
        formState.selectedSavedIdx = savedSel.value;
        const idx = Number(savedSel.value);
        if (savedSel.value !== '' && Number.isInteger(idx) && savedCompanies[idx]) {
          const picked = savedCompanies[idx];
          formState.buyerType = VAT_BUYER_TYPES.BUSINESS;
          formState.taxCode = picked.taxCode || '';
          formState.companyName = picked.companyName || '';
          formState.companyAddress = picked.companyAddress || '';
          formState.buyerEmail = picked.buyerEmail || '';
          formState.verificationStatus = 'verified_gdt';
          formState.lookupStatus = 'found';
          formState.lookupSource = 'saved';
          formState.lookupReason = 'saved_verified';
          formState.lookupMessage = 'Đã điền thông tin từ danh sách công ty đã xác thực GDT.';
          formState.manualCompanyMode = false;
          render();
        }
      });
      fSaved.appendChild(savedSel);
      leftCol.appendChild(fSaved);
    }

    // 2. MST + Tra cứu MST button + inline status feedback right next to MST input
    const fMst = el(doc, 'div', 'ops-field ops-vat-mst-field');
    fMst.appendChild(el(doc, 'span', 'ops-label', buyerLabels.taxCodeLabel));
    const mstBar = el(doc, 'div', 'ops-vat-mst-bar');

    const mstInput = doc.createElement('input');
    mstInput.type = 'text';
    mstInput.className = 'ops-input';
    mstInput.setAttribute('data-field', 'taxCode');
    mstInput.readOnly = isReadOnlyIssued;
    mstInput.value = formState.taxCode;
    mstInput.placeholder = VALID_MST_PLACEHOLDER;
    mstInput.addEventListener('input', () => {
      formState.taxCode = mstInput.value;
      if (formState.verificationStatus === 'verified_gdt') {
        formState.verificationStatus = 'unverified_manual';
      }
    });

    const lookupBtn = el(
      doc,
      'button',
      'ops-btn ops-btn-outline ops-btn-sm ops-vat-mst-btn',
      formState.lookupStatus === 'loading' ? 'Đang tra...' : 'Tra cứu MST'
    );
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
        formState.lookupSource = '';
        formState.lookupReason = strictCheck.errorCode || 'INVALID_TAX_CODE_FORMAT';
        formState.lookupMessage = `${strictCheck.message} (Mã lỗi: ${strictCheck.errorCode})`;
        render();
        return;
      }
      if (!ctx.client || typeof ctx.client.lookupTaxCode !== 'function') {
        formState.verificationStatus = 'unverified_manual';
        formState.lookupStatus = 'busy';
        formState.lookupSource = '';
        formState.lookupReason = 'service_unavailable';
        formState.lookupMessage = 'Dịch vụ tra cứu MST chưa khả dụng. Thông tin bạn đang nhập vẫn được giữ nguyên — bạn có thể bấm Nhập thủ công.';
        render();
        return;
      }
      formState.lookupStatus = 'loading';
      formState.lookupSource = '';
      formState.lookupReason = 'loading';
      formState.lookupMessage = 'Đang tra cứu thông tin doanh nghiệp theo MST...';
      render();
      try {
        const res = await ctx.client.lookupTaxCode(strictCheck.normalized);
        if (destroyed) return;
        const company = res?.company || res?.data || res || {};
        const foundName = String(company.companyName || company.name || '').trim();
        const foundAddr = String(company.companyAddress || company.address || '').trim();
        const resReason = String(res?.reason || res?.error || '').trim();
        const reasonUpper = resReason.toUpperCase();
        const isVerified = res?.found === true && Boolean(foundName) && (res?.verificationStatus === 'verified_gdt' || res?.verifiedGdt !== false);

        if (res?.found !== false && foundName) {
          const fromCache = res?.fromCache === true || reasonUpper === 'CACHE_HIT';
          const fallbackUsed = !fromCache && (res?.fallbackUsed === true || reasonUpper === 'FOUND_FALLBACK');
          const resolvedSource = fromCache ? 'cache' : (fallbackUsed ? 'fallback' : (isVerified ? 'direct' : ''));
          formState.taxCode = strictCheck.normalized;
          formState.companyName = foundName;
          if (foundAddr) formState.companyAddress = foundAddr;
          formState.verificationStatus = isVerified ? 'verified_gdt' : 'unverified_manual';
          formState.lookupStatus = isVerified ? 'found' : 'manual';
          formState.lookupSource = resolvedSource;
          formState.lookupReason = resReason || (fromCache ? 'CACHE_HIT' : (fallbackUsed ? 'FOUND_FALLBACK' : (isVerified ? 'verified_gdt' : 'unverified')));
          let defaultFoundMsg = 'Chưa xác thực GDT: Vui lòng kiểm tra kỹ Tên công ty và Địa chỉ trước khi gửi.';
          if (fromCache) {
            defaultFoundMsg = 'Đã nạp thông tin doanh nghiệp đã xác thực từ bộ nhớ đệm. Vui lòng kiểm tra lại trước khi gửi.';
          } else if (fallbackUsed) {
            defaultFoundMsg = 'Đã tra cứu thông tin doanh nghiệp thành công qua nguồn dự phòng. Vui lòng kiểm tra lại trước khi gửi.';
          } else if (isVerified) {
            defaultFoundMsg = 'Đã xác thực GDT: Tự động điền Tên công ty & Địa chỉ từ MST. Vui lòng kiểm tra lại trước khi gửi.';
          }
          formState.lookupMessage = res?.message || defaultFoundMsg;
          formState.manualCompanyMode = !isVerified;
          toast('Tra cứu MST thành công.', 'success');
        } else {
          // NEVER auto-fill, NEVER mark verified, NEVER wipe user-entered companyName/companyAddress!
          formState.lookupSource = '';
          if (
            reasonUpper === 'FAKE_TAX_CODE_REJECTED'
            || reasonUpper === 'INVALID_TAX_CODE_CHECKSUM'
            || reasonUpper === 'INVALID_TAX_CODE_FORMAT'
            || reasonUpper === 'INVALID_TAX_BRANCH_CODE'
          ) {
            formState.verificationStatus = 'failed';
            formState.lookupStatus = 'failed';
            formState.lookupReason = resReason;
            formState.lookupMessage = res?.message || 'Mã số thuế sai định dạng hoặc sai chữ số kiểm tra theo chuẩn Tổng cục Thuế.';
          } else if (reasonUpper === 'NOT_FOUND' || reasonUpper === 'MST_NOT_FOUND' || reasonUpper === 'COMPANY_NOT_FOUND') {
            formState.verificationStatus = 'unverified_manual';
            formState.lookupStatus = 'not_found';
            formState.lookupReason = resReason || 'not_found';
            formState.lookupMessage = res?.message || 'Không tìm thấy doanh nghiệp với MST này. Dữ liệu bạn đang nhập vẫn được giữ nguyên — bạn có thể nhập thủ công bên dưới.';
          } else {
            formState.verificationStatus = 'unverified_manual';
            formState.lookupStatus = 'busy';
            formState.lookupReason = resReason || 'upstream_unavailable';
            formState.lookupMessage = res?.message || 'Dịch vụ tra cứu MST tạm bận hoặc quá thời gian phản hồi. Dữ liệu bạn đang nhập vẫn được giữ nguyên — bạn có thể thử lại hoặc nhập thủ công.';
          }
        }
      } catch (err) {
        if (destroyed) return;
        formState.lookupSource = '';
        const errCode = String(err?.code || err?.payload?.error || err?.payload?.reason || '').trim();
        const errUpper = errCode.toUpperCase();
        const errMsg = String(err?.payload?.message || err?.message || '').trim();
        if (
          errUpper === 'FAKE_TAX_CODE_REJECTED'
          || errUpper === 'INVALID_TAX_CODE_CHECKSUM'
          || errUpper === 'INVALID_TAX_CODE_FORMAT'
          || errUpper === 'INVALID_TAX_BRANCH_CODE'
        ) {
          formState.verificationStatus = 'failed';
          formState.lookupStatus = 'failed';
          formState.lookupReason = errCode;
          formState.lookupMessage = errMsg || 'Mã số thuế không hợp lệ theo chuẩn GDT.';
        } else if (errUpper === 'NOT_FOUND' || errUpper === 'MST_NOT_FOUND') {
          formState.verificationStatus = 'unverified_manual';
          formState.lookupStatus = 'not_found';
          formState.lookupReason = errCode || 'not_found';
          formState.lookupMessage = errMsg || 'Không tìm thấy doanh nghiệp với MST này. Dữ liệu bạn đang nhập vẫn được giữ nguyên — bạn có thể nhập thủ công.';
        } else {
          formState.verificationStatus = 'unverified_manual';
          formState.lookupStatus = 'busy';
          formState.lookupReason = errCode || 'timeout';
          formState.lookupMessage = (errMsg && !/^network timeout$/i.test(errMsg) ? errMsg : '')
            || 'Dịch vụ tra cứu MST tạm bận hoặc không phản hồi. Dữ liệu bạn đang nhập vẫn được giữ nguyên — bạn có thể thử lại hoặc nhập thủ công.';
        }
      }
      render();
    });

    mstBar.append(mstInput, lookupBtn);
    fMst.appendChild(mstBar);

    const lookupSourceMeta = resolveMstLookupSourceMeta(formState.lookupSource);

    // Inline MST lookup feedback box right next to MST input
    if (formState.lookupMessage) {
      let alertCls = 'ops-alert-amber';
      if (formState.lookupStatus === 'found' && formState.verificationStatus === 'verified_gdt') {
        alertCls = 'ops-alert-green';
      } else if (formState.lookupStatus === 'loading') {
        alertCls = 'ops-alert-blue';
      } else if (formState.lookupStatus === 'failed' || formState.verificationStatus === 'failed') {
        alertCls = 'ops-alert-red';
      }
      const statusAlert = el(doc, 'div', `ops-alert ${alertCls} ops-vat-mst-feedback`);
      statusAlert.setAttribute('data-mst-feedback', formState.verificationStatus || formState.lookupStatus || 'manual');
      statusAlert.setAttribute('data-mst-state', formState.lookupStatus || 'manual');
      if (formState.lookupReason) {
        statusAlert.setAttribute('data-mst-reason', formState.lookupReason);
      }
      if (lookupSourceMeta && (formState.lookupStatus === 'found' || formState.lookupStatus === 'manual')) {
        statusAlert.setAttribute('data-mst-source', lookupSourceMeta.code);
        const sourceTag = el(doc, 'span', 'ops-vat-mst-source-tag', lookupSourceMeta.badgeLabel);
        sourceTag.setAttribute('data-mst-source-badge', lookupSourceMeta.code);
        statusAlert.appendChild(sourceTag);
      }
      statusAlert.appendChild(el(doc, 'span', 'ops-vat-mst-feedback-text', formState.lookupMessage));
      if (!isReadOnlyIssued && (formState.lookupStatus === 'not_found' || formState.lookupStatus === 'busy' || formState.lookupStatus === 'failed')) {
        const inlineManualBtn = el(doc, 'button', 'ops-vat-manual-link', 'Nhập thủ công');
        inlineManualBtn.type = 'button';
        inlineManualBtn.setAttribute('data-action', 'manual-company-entry');
        inlineManualBtn.addEventListener('click', () => {
          formState.manualCompanyMode = true;
          render();
          const target = card.querySelector('[data-field="companyName"]');
          if (target && typeof target.focus === 'function') target.focus();
        });
        statusAlert.appendChild(inlineManualBtn);
      }
      fMst.appendChild(statusAlert);
    }
    leftCol.appendChild(fMst);

    // 3. Company info box (verified result box with "Nhập thủ công" toggle + editable wrap-enabled textareas)
    const isVerifiedBox = formState.verificationStatus === 'verified_gdt' && !formState.manualCompanyMode;
    const companyBox = el(doc, 'div', `ops-vat-company-box${isVerifiedBox ? ' is-verified' : ''}`);
    companyBox.setAttribute('data-vat-company-box', isVerifiedBox ? 'verified' : 'manual');

    const compBoxHead = el(doc, 'div', 'ops-vat-company-box-head');
    compBoxHead.appendChild(el(
      doc,
      'span',
      isVerifiedBox ? 'ops-vat-verified-label' : 'ops-vat-manual-label',
      isVerifiedBox ? (lookupSourceMeta?.boxLabel || 'Kết quả tra cứu đã xác thực GDT') : 'Thông tin đơn vị xuất hóa đơn'
    ));
    if (!isReadOnlyIssued) {
      const manualBtn = el(doc, 'button', 'ops-vat-manual-link', 'Nhập thủ công');
      manualBtn.type = 'button';
      manualBtn.setAttribute('data-action', 'manual-company-entry');
      manualBtn.addEventListener('click', () => {
        formState.manualCompanyMode = true;
        render();
        const target = card.querySelector('[data-field="companyName"]');
        if (target && typeof target.focus === 'function') target.focus();
      });
      compBoxHead.appendChild(manualBtn);
    }
    companyBox.appendChild(compBoxHead);

    const fName = el(doc, 'label', 'ops-field');
    fName.appendChild(el(doc, 'span', 'ops-label', isIndividualBuyer ? 'Họ tên người mua *' : 'Tên công ty xuất hóa đơn *'));
    const nameInput = doc.createElement('textarea');
    nameInput.rows = 2;
    nameInput.className = 'ops-input ops-vat-wrap-textarea';
    nameInput.setAttribute('data-field', 'companyName');
    nameInput.readOnly = isReadOnlyIssued;
    nameInput.value = formState.companyName;
    nameInput.placeholder = isIndividualBuyer ? buyerLabels.namePlaceholder : 'CÔNG TY TNHH ...';
    nameInput.addEventListener('input', () => {
      formState.companyName = nameInput.value;
      formState.manualCompanyMode = true;
    });
    fName.appendChild(nameInput);

    const fAddr = el(doc, 'label', 'ops-field');
    fAddr.appendChild(el(doc, 'span', 'ops-label', isIndividualBuyer ? 'Địa chỉ (tùy chọn)' : 'Địa chỉ công ty *'));
    const addrInput = doc.createElement('textarea');
    addrInput.rows = 2;
    addrInput.className = 'ops-input ops-vat-wrap-textarea';
    addrInput.setAttribute('data-field', 'companyAddress');
    addrInput.readOnly = isReadOnlyIssued;
    addrInput.value = formState.companyAddress;
    addrInput.placeholder = isIndividualBuyer
      ? buyerLabels.addressPlaceholder
      : 'Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành phố';
    addrInput.addEventListener('input', () => {
      formState.companyAddress = addrInput.value;
      formState.manualCompanyMode = true;
    });
    fAddr.appendChild(addrInput);

    companyBox.append(fName, fAddr);
    leftCol.appendChild(companyBox);

    // 4. Amount (formatted with dots, direct inline edit, amountDirtyByUser) + Email
    const rowAmtEmail = el(doc, 'div', 'ops-vat-field-row-2');

    const fReqAmt = el(doc, 'label', 'ops-field');
    fReqAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền yêu cầu xuất VAT *'));
    const reqAmtInput = doc.createElement('input');
    reqAmtInput.type = 'text';
    reqAmtInput.setAttribute('inputmode', 'numeric');
    reqAmtInput.className = 'ops-input ops-vat-amount-input';
    reqAmtInput.setAttribute('data-field', 'requestedInvoiceAmount');
    reqAmtInput.setAttribute('data-amount-dirty', formState.amountDirtyByUser ? 'true' : 'false');
    reqAmtInput.readOnly = isReadOnlyIssued;
    const initParsedAmt = parseVndDots(formState.requestedInvoiceAmount);
    reqAmtInput.value = initParsedAmt !== null
      ? formatVndDots(initParsedAmt)
      : String(formState.requestedInvoiceAmount || '');
    reqAmtInput.placeholder = selectedOrderTotal > 0
      ? formatVndDots(selectedOrderTotal)
      : 'Nhập số tiền cần xuất hóa đơn';

    const amtWarnBox = el(doc, 'div', 'ops-alert ops-alert-red ops-vat-amount-warn');
    amtWarnBox.hidden = true;

    let submitBtnRef = null;
    function syncAmountWarningUi() {
      const rawVal = String(formState.requestedInvoiceAmount ?? '').trim();
      const parsed = rawVal !== '' ? parseVndDots(rawVal) : selectedOrderTotal;
      const isExceeds = Boolean(selectedOrderTotal > 0 && parsed !== null && parsed > selectedOrderTotal);
      const isInvalid = Boolean(rawVal !== '' && (parsed === null || parsed <= 0));
      if (isExceeds) {
        amtWarnBox.setAttribute('data-vat-amount-warning', 'exceeds');
        amtWarnBox.textContent = `Số tiền yêu cầu xuất VAT (${formatVnd(parsed)}) vượt quá Tổng thu khách hiện hành (${formatVnd(selectedOrderTotal)}). Vui lòng giảm xuống tối đa ${formatVnd(selectedOrderTotal)}.`;
        amtWarnBox.hidden = false;
      } else if (isInvalid) {
        amtWarnBox.setAttribute('data-vat-amount-warning', 'invalid');
        amtWarnBox.textContent = 'Số tiền yêu cầu xuất VAT phải là số nguyên dương lớn hơn 0đ.';
        amtWarnBox.hidden = false;
      } else {
        amtWarnBox.removeAttribute('data-vat-amount-warning');
        amtWarnBox.textContent = '';
        amtWarnBox.hidden = true;
      }
      if (submitBtnRef && !isReadOnlyIssued && !busy) {
        submitBtnRef.disabled = isExceeds || isInvalid;
      }
    }

    reqAmtInput.addEventListener('input', () => {
      formState.amountDirtyByUser = true;
      reqAmtInput.setAttribute('data-amount-dirty', 'true');
      const raw = reqAmtInput.value;
      const trimmed = raw.trim();
      if (!trimmed) {
        formState.requestedInvoiceAmount = '';
        syncAmountWarningUi();
        return;
      }
      const parsed = parseVndDots(trimmed);
      if (parsed !== null && parsed >= 0) {
        formState.requestedInvoiceAmount = String(parsed);
        const formatted = formatVndDots(parsed);
        if (reqAmtInput.value !== formatted) {
          reqAmtInput.value = formatted;
        }
      } else {
        formState.requestedInvoiceAmount = trimmed;
      }
      syncAmountWarningUi();
    });
    reqAmtInput.addEventListener('blur', () => {
      const parsed = parseVndDots(formState.requestedInvoiceAmount);
      if (parsed !== null && parsed > 0) {
        reqAmtInput.value = formatVndDots(parsed);
      }
      syncAmountWarningUi();
    });

    fReqAmt.append(reqAmtInput, amtWarnBox);

    const fEmail = el(doc, 'label', 'ops-field');
    fEmail.appendChild(el(doc, 'span', 'ops-label', 'Email nhận hóa đơn'));
    const emailInput = doc.createElement('input');
    emailInput.type = 'email';
    emailInput.className = 'ops-input';
    emailInput.setAttribute('data-field', 'buyerEmail');
    emailInput.readOnly = isReadOnlyIssued;
    emailInput.value = formState.buyerEmail;
    emailInput.placeholder = 'ketoan@congtykhach.vn';
    emailInput.addEventListener('input', () => {
      formState.buyerEmail = emailInput.value;
    });
    fEmail.appendChild(emailInput);

    rowAmtEmail.append(fReqAmt, fEmail);
    leftCol.appendChild(rowAmtEmail);

    // 5. Nội dung hóa đơn + Ghi chú Kế toán (tùy chọn)
    const rowContentNote = el(doc, 'div', 'ops-vat-field-row-2');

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

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú Kế toán (tùy chọn)'));
    const noteInput = doc.createElement('input');
    noteInput.type = 'text';
    noteInput.className = 'ops-input';
    noteInput.setAttribute('data-field', 'note');
    noteInput.readOnly = isReadOnlyIssued;
    noteInput.value = formState.note;
    noteInput.placeholder = 'VD: Gửi bản nháp trước khi phát hành...';
    noteInput.addEventListener('input', () => {
      formState.note = noteInput.value;
    });
    fNote.appendChild(noteInput);

    rowContentNote.append(fContent, fNote);
    leftCol.appendChild(rowContentNote);

    // === RIGHT COLUMN: Dịch vụ trong đơn (Read-only, Tự đồng bộ, Mobile Chi tiết toggle in-place) ===
    const rightCol = el(doc, 'aside', `ops-vat-sales-col ops-vat-sales-col-services${mobileServicesExpanded ? ' is-expanded' : ''}`);
    rightCol.setAttribute('data-vat-col', 'services');
    rightCol.setAttribute('data-vat-services-panel', 'true');
    rightCol.setAttribute('data-services-expanded', mobileServicesExpanded ? 'true' : 'false');

    const rightHead = el(doc, 'div', 'ops-vat-col-head ops-vat-services-head');
    const rightTitleWrap = el(doc, 'div', 'ops-vat-services-title-wrap');
    rightTitleWrap.appendChild(el(doc, 'h3', 'ops-vat-col-title', 'Dịch vụ trong đơn'));
    if (serviceItems.length) {
      rightTitleWrap.appendChild(el(doc, 'span', 'ops-vat-services-count', `(${serviceItems.length})`));
    }
    const rightHeadActions = el(doc, 'div', 'ops-vat-services-head-right');
    const syncPill = el(doc, 'span', 'ops-vat-sync-pill', 'Tự đồng bộ');
    syncPill.setAttribute('data-vat-auto-sync-pill', 'true');
    const mobDetailBtn = el(doc, 'button', 'ops-vat-mob-detail-btn', mobileServicesExpanded ? 'Thu gọn' : 'Chi tiết');
    mobDetailBtn.type = 'button';
    mobDetailBtn.setAttribute('data-action', 'toggle-mobile-services');
    mobDetailBtn.setAttribute('aria-expanded', mobileServicesExpanded ? 'true' : 'false');
    mobDetailBtn.addEventListener('click', () => {
      mobileServicesExpanded = !mobileServicesExpanded;
      rightCol.classList.toggle('is-expanded', mobileServicesExpanded);
      rightCol.setAttribute('data-services-expanded', mobileServicesExpanded ? 'true' : 'false');
      mobDetailBtn.setAttribute('aria-expanded', mobileServicesExpanded ? 'true' : 'false');
      mobDetailBtn.textContent = mobileServicesExpanded ? 'Thu gọn' : 'Chi tiết';
    });
    rightHeadActions.append(syncPill, mobDetailBtn);
    rightHead.append(rightTitleWrap, rightHeadActions);
    rightCol.appendChild(rightHead);

    rightCol.appendChild(el(doc, 'p', 'ops-vat-services-sub', 'Đối chiếu dịch vụ và giá trị bán từ đơn hiện tại.'));

    // Compact mobile preview lines (visible when collapsed on mobile, matches IMG_07)
    const compactPreview = el(doc, 'div', 'ops-vat-services-compact');
    if (serviceItems.length) {
      for (const s of serviceItems) {
        const line = el(doc, 'div', 'ops-vat-services-compact-row');
        line.append(
          el(doc, 'span', 'ops-vat-services-compact-name', s.metaLine ? `${s.title} · ${s.metaLine}` : s.title),
          el(doc, 'strong', 'ops-vat-services-compact-amt', s.amountVnd > 0 ? formatVnd(s.amountVnd) : '—')
        );
        compactPreview.appendChild(line);
      }
    } else {
      compactPreview.appendChild(el(doc, 'div', 'ops-help', 'Chọn đơn hàng để hiển thị dịch vụ đối chiếu.'));
    }
    rightCol.appendChild(compactPreview);

    // Full read-only service cards (always visible on Desktop; expands in-place on Mobile via Chi tiết)
    const cardsList = el(doc, 'div', 'ops-vat-service-list');
    cardsList.setAttribute('data-vat-service-cards', 'true');
    if (serviceItems.length) {
      for (const s of serviceItems) {
        const sCard = el(doc, 'div', 'ops-vat-service-card');
        const sCardMain = el(doc, 'div', 'ops-vat-service-card-main');
        sCardMain.appendChild(el(doc, 'span', 'ops-vat-service-type', s.typeLabel));
        sCardMain.appendChild(el(doc, 'div', 'ops-vat-service-name', s.title));
        if (s.metaLine) sCardMain.appendChild(el(doc, 'div', 'ops-vat-service-meta', s.metaLine));
        if (s.dateLine) sCardMain.appendChild(el(doc, 'div', 'ops-vat-service-date', s.dateLine));
        const sCardAmt = el(doc, 'div', 'ops-vat-service-amt', s.amountVnd > 0 ? formatVnd(s.amountVnd) : '—');
        sCard.append(sCardMain, sCardAmt);
        cardsList.appendChild(sCard);
      }
    } else {
      cardsList.appendChild(el(doc, 'div', 'ops-vat-service-empty', 'Chưa có đơn hàng được chọn.'));
    }
    rightCol.appendChild(cardsList);

    const totalBar = el(doc, 'div', 'ops-vat-services-total');
    totalBar.append(
      el(doc, 'span', 'ops-vat-services-total-lbl', 'Tổng đơn'),
      el(doc, 'strong', 'ops-vat-services-total-val', selectedOrderTotal > 0 ? formatVnd(selectedOrderTotal) : '0đ')
    );
    totalBar.setAttribute('data-vat-services-total', String(selectedOrderTotal));
    rightCol.appendChild(totalBar);
    rightCol.appendChild(el(doc, 'p', 'ops-vat-services-footnote', 'Chỉ để đối chiếu; không cần nhập lại dịch vụ.'));

    twoColGrid.append(leftCol, rightCol);
    form.appendChild(twoColGrid);

    // Footer bar: lock policy note + action buttons
    const footerBar = el(doc, 'div', 'ops-vat-sales-footer');
    const lockNote = el(
      doc,
      'p',
      'ops-vat-lock-note',
      'Sales được sửa yêu cầu VAT cho đến khi Kế toán thuế bấm Tiếp nhận (trước đó hoặc khi được trả lại bổ sung thì Sales vẫn được sửa).'
    );
    lockNote.setAttribute('data-vat-lock-policy', 'true');

    const submitRow = el(doc, 'div', 'ops-vat-sales-actions');

    const clearBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xóa form');
    clearBtn.type = 'button';
    clearBtn.disabled = busy || isReadOnlyIssued;
    clearBtn.addEventListener('click', () => {
      formState.buyerType = VAT_BUYER_TYPES.BUSINESS;
      formState.selectedSavedIdx = '';
      formState.taxCode = '';
      formState.companyName = '';
      formState.companyAddress = '';
      formState.buyerEmail = '';
      formState.requestedInvoiceAmount = selectedOrderTotal > 0 ? String(selectedOrderTotal) : '';
      formState.amountDirtyByUser = false;
      formState.invoiceContent = '';
      formState.note = '';
      formState.verificationStatus = '';
      formState.lookupStatus = '';
      formState.lookupSource = '';
      formState.lookupReason = '';
      formState.lookupMessage = '';
      formState.manualCompanyMode = false;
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

    const canWithdrawInForm = Boolean(
      existingReq
      && existingStatus !== 'issued'
      && existingStatus !== 'withdrawn'
      && !(existingStatus === 'processing' && !isAccountant)
    );
    if (canWithdrawInForm) {
      const withdrawFormBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Rút yêu cầu');
      withdrawFormBtn.type = 'button';
      withdrawFormBtn.setAttribute('data-action', 'withdraw-vat-request');
      withdrawFormBtn.disabled = busy;
      withdrawFormBtn.addEventListener('click', () => openWithdrawRequestModal(existingReq));
      submitRow.appendChild(withdrawFormBtn);
    }

    let submitBtnLabel = existingReq && existingStatus !== 'withdrawn' ? 'Cập nhật yêu cầu VAT' : 'Gửi yêu cầu xuất VAT';
    if (isReadOnlyIssued) {
      submitBtnLabel = existingStatus === 'issued'
        ? 'Đã xuất VAT (Chỉ xem)'
        : (existingStatus === 'processing' ? 'Đang xử lý (Chỉ xem)' : 'Đã bị khóa (Chỉ xem)');
    }
    const submitBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', submitBtnLabel);
    submitBtn.type = 'submit';
    submitBtn.disabled = busy || isReadOnlyIssued;
    submitBtnRef = submitBtn;

    submitRow.append(clearBtn, previewBtn, submitBtn);
    footerBar.append(lockNote, submitRow);
    form.appendChild(footerBar);

    // Initial check for over-limit amount (e.g. if order total dropped after Sales previously entered amount)
    syncAmountWarningUi();

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy || isReadOnlyIssued) return;
      const checked = validateRequestFormDraft();
      if (!checked.ok) {
        toast(checked.message, 'error');
        syncAmountWarningUi();
        if (checked.rerender) render();
        return;
      }
      await submitVatRequestPayload(checked, existingReq);
    });

    card.appendChild(form);

    // 3-step lifecycle indicator (clean dots, no conflicting section numbers)
    const stepsBar = el(doc, 'div', 'ops-vat-steps-bar');
    const activeStepIdx = existingStatus === 'issued'
      ? 2
      : (existingStatus === 'processing' || existingStatus === 'verified' ? 1 : 0);
    [
      { title: 'Chờ tiếp nhận', desc: existingStatus === 'returned' ? 'Trả lại bổ sung · Sales được sửa' : 'Sales được sửa' },
      { title: 'Đang xử lý', desc: 'Kế toán tiếp nhận · Sales chỉ xem' },
      { title: 'Đã xuất VAT', desc: 'Khóa thông tin đã phát hành' }
    ].forEach((step, idx) => {
      const stepEl = el(doc, 'div', `ops-vat-step${idx === activeStepIdx ? ' is-active' : ''}${idx < activeStepIdx ? ' is-done' : ''}`);
      stepEl.append(
        el(doc, 'span', 'ops-vat-step-dot', ''),
        (() => {
          const txt = el(doc, 'div', 'ops-vat-step-text');
          txt.append(el(doc, 'strong', '', step.title), el(doc, 'span', '', step.desc));
          return txt;
        })()
      );
      stepsBar.appendChild(stepEl);
    });
    card.appendChild(stepsBar);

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
        formState.buyerType = VAT_BUYER_TYPES.BUSINESS;
        formState.taxCode = '';
        formState.companyName = '';
        formState.companyAddress = '';
        formState.buyerEmail = '';
        formState.requestedInvoiceAmount = Number(item.totalReceivable) > 0 ? String(Math.round(Number(item.totalReceivable))) : '';
        formState.amountDirtyByUser = false;
        formState.invoiceContent = '';
        formState.note = '';
        formState.verificationStatus = '';
        formState.lookupStatus = '';
        formState.lookupReason = '';
        formState.lookupMessage = '';
        formState.manualCompanyMode = false;
        formExpanded = true;
        loadOrderDetailForForm(formState.orderCode);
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
      const isCancelledOrd = Boolean(req.isOrderCancelled === true || req.orderCancelled === true || st === 'cancelled_order');
      const isCancelledAfterIssue = Boolean(req.orderCancelledAfterIssue === true || (isCancelledOrd && st === 'issued'));
      const missingFields = isInvoiceMissingInfo(req);
      const isMissing = st !== 'issued' && st !== 'rejected' && st !== 'withdrawn' && !isCancelledOrd && missingFields.length > 0;
      const comments = Array.isArray(req.comments) ? req.comments : [];

      const item = el(doc, 'article', 'ops-fin-m-card');
      item.setAttribute('data-vat-order', req.orderCode || '');

      const top = el(doc, 'div', 'ops-fin-m-card-top');
      let pillLabel = 'Chờ tiếp nhận';
      let pillTone = 'is-mint';
      if (st === 'issued') {
        pillLabel = req.invoiceNumber ? `Đã xuất VAT · ${req.invoiceNumber}` : 'Đã xuất VAT · Chưa nhập số HĐ';
        pillTone = 'is-mint';
      } else if (isCancelledOrd) {
        pillLabel = 'Đã hủy';
        pillTone = 'is-peach';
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
      if (isCancelledOrd) {
        const cancelPill = el(doc, 'span', 'ops-fin-pill-tag is-peach', 'Đã hủy');
        cancelPill.setAttribute('data-vat-order-cancelled', 'true');
        cancelPill.style.background = '#FDE8EC';
        cancelPill.style.color = '#B91C1C';
        badgeWrap.appendChild(cancelPill);
      }
      const cardBuyerType = normalizeVatBuyerType(req.buyerType);
      if (cardBuyerType === VAT_BUYER_TYPES.INDIVIDUAL) {
        const buyerPill = el(doc, 'span', 'ops-fin-pill-tag is-mint', VAT_BUYER_TYPE_LABELS.individual);
        buyerPill.setAttribute('data-vat-buyer-type', VAT_BUYER_TYPES.INDIVIDUAL);
        badgeWrap.appendChild(buyerPill);
      }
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

      // Safe financial summary (ONLY totalReceivable & requestedInvoiceAmount — NEVER NET/profit/commission/payable/actualPaid for Tax Accountant!)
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

      if (isCancelledAfterIssue) {
        const warnLine = el(doc, 'div', 'ops-alert ops-alert-red', 'Cảnh báo: Đơn đã hủy sau khi xuất HĐ — giữ lịch sử để kiểm tra điều chỉnh/thay thế.');
        warnLine.setAttribute('data-vat-cancelled-after-issue', 'true');
        item.appendChild(warnLine);
      } else if (isCancelledOrd) {
        const stopLine = el(doc, 'div', 'ops-alert ops-alert-red', 'Đơn đã hủy — dừng xuất hóa đơn mới.');
        stopLine.setAttribute('data-vat-cancelled-stop', 'true');
        item.appendChild(stopLine);
      }

      if (st === 'issued') {
        const invRow = el(doc, 'div', 'ops-help');
        invRow.style.display = 'flex';
        invRow.style.flexWrap = 'wrap';
        invRow.style.alignItems = 'center';
        invRow.style.gap = '6px';
        if (String(req.invoiceNumber || '').trim()) {
          invRow.setAttribute('data-vat-invoice-number', req.invoiceNumber);
          invRow.textContent = `Số hóa đơn: ${req.invoiceSymbol ? `${req.invoiceSymbol}-` : ''}${req.invoiceNumber}`;
        } else {
          const missSpan = el(doc, 'span', '', 'Số hóa đơn: Chưa nhập số HĐ');
          missSpan.setAttribute('data-vat-missing-invoice-no', req.orderCode || 'true');
          missSpan.style.color = '#B91C1C';
          missSpan.style.fontWeight = '600';
          invRow.appendChild(missSpan);
          if (isAccountant) {
            const quickInp = doc.createElement('input');
            quickInp.type = 'text';
            quickInp.className = 'ops-input';
            quickInp.style.maxWidth = '150px';
            quickInp.style.padding = '3px 8px';
            quickInp.placeholder = 'Nhập số HĐ...';
            quickInp.setAttribute('data-vat-inline-invoice-no', req.orderCode || '');
            quickInp.value = inlineInvNoDraftByOrder.get(req.orderCode) || '';
            quickInp.addEventListener('input', () => {
              inlineInvNoDraftByOrder.set(req.orderCode, quickInp.value);
            });
            const quickSave = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Lưu số HĐ');
            quickSave.type = 'button';
            quickSave.disabled = busy;
            quickSave.setAttribute('data-vat-inline-invoice-save', req.orderCode || '');
            quickSave.addEventListener('click', async () => {
              const nextNo = String(inlineInvNoDraftByOrder.get(req.orderCode) || quickInp.value || '').trim();
              if (!nextNo || /^[0\-\s._/]+$/.test(nextNo)) {
                toast('Vui lòng nhập số hóa đơn hợp lệ.', 'error');
                return;
              }
              busy = true;
              render();
              try {
                const reqId = req.requestId || req.reqId || req.id || `VAT-${req.orderCode}`;
                if (typeof ctx.client?.confirmVatIssued === 'function') {
                  await ctx.client.confirmVatIssued({ orderCode: req.orderCode, requestId: reqId, invoiceNumber: nextNo });
                } else if (typeof ctx.client?.verifyOrIssueInvoice === 'function') {
                  await ctx.client.verifyOrIssueInvoice(reqId, { status: 'issued', invoiceNumber: nextNo });
                }
                req.invoiceNumber = nextNo;
                inlineInvNoDraftByOrder.delete(req.orderCode);
                toast(`Đã lưu số hóa đơn ${nextNo} cho đơn ${req.orderCode}.`, 'success');
              } catch (err) {
                toast(err?.message || 'Không thể lưu số hóa đơn.', 'error');
              } finally {
                busy = false;
                if (!destroyed) render();
              }
            });
            invRow.append(quickInp, quickSave);
          }
        }
        item.appendChild(invRow);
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
        loadOrderDetailForForm(formState.orderCode);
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

      if (isAccountant && !isCancelledOrd) {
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
      el(doc, 'div', 'ops-fin-mint-note-title', 'Quyền chỉnh sửa yêu cầu VAT'),
      el(doc, 'div', 'ops-fin-mint-note-desc', 'Khóa sửa riêng yêu cầu VAT sau khi Kế toán thuế bấm Tiếp nhận; trước đó hoặc khi trả lại bổ sung thì Sales được sửa.')
    );
    wrap.appendChild(mintBox);
    return wrap;
  }

  function render() {
    if (destroyed) return;
    container.innerHTML = '';

    const head = el(doc, 'div', embeddedInReconcile ? 'ops-fin-m1-head is-embedded-reconcile ops-vat-compact-desktop-head' : 'ops-fin-m1-head ops-vat-compact-desktop-head');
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
          ? 'Kế toán Thuế — Quản lý xuất hóa đơn VAT & đối chiếu TK Công ty (cô lập NET/Lợi nhuận)'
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
    const invPerms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
    const hasExplicitVatRequestPerm = Boolean(
      actor?.canRequestVatInvoice === true
      || invPerms.canRequestVatInvoice === true
      || invPerms.col_BX === true
      || actor?.canManageVatInvoice === true
      || invPerms.canManageVatInvoice === true
      || invPerms.col_BK === true
    );
    const explicitlyDeniedVatRequest = Boolean(
      !isAccountant
      && !actor?.isSuperAdmin
      && !actor?.isFounderViewer
      && (actor?.canRequestVatInvoice === false || invPerms.canRequestVatInvoice === false || invPerms.col_BX === false)
    );
    const canRequestVat75 = (isCheckboxRbacSource(actor?.rbacSource) && !actor?.pilotPersonaActive)
      ? hasExplicitVatRequestPerm
      : (isPaymentAccountant ? hasExplicitVatRequestPerm : !explicitlyDeniedVatRequest);
    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.disabled = loading || busy;
    refreshBtn.addEventListener('click', () => loadAllData());
    if (canRequestVat75) {
      const toggleFormBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', formExpanded ? 'Thu gọn form VAT' : '+ Yêu cầu xuất VAT');
      toggleFormBtn.type = 'button';
      toggleFormBtn.setAttribute('data-action', 'toggle-vat-request-form');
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
      roPay.append(
        createInvIconSvg(doc, 'lock'),
        el(
          doc,
          'span',
          '',
          canRequestVat75
            ? 'Kế toán Thanh toán được gửi và chỉnh sửa yêu cầu xuất VAT (không có quyền phát hành hóa đơn VAT)'
            : 'Kế toán Thanh toán không có quyền phát hành hóa đơn VAT'
        )
      );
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
    loadOrderDetailForForm(formState.orderCode);
    loadCustomerCompaniesForOrder(formState.orderCode);
  }
  return cleanup;
}
