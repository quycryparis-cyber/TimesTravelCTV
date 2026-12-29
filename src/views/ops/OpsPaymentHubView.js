/**
 * Times Travel CTV v6.8.43 (T21-M03 & M15B #1/#2)
 * File: src/views/ops/OpsPaymentHubView.js
 * Compact single-screen "Tài chính -> Thanh toán" Hub:
 *   - Compact toolbar: 1 search input, 1 source dropdown, 1 Filter button,
 *     and 3 SEPARATE top-level action buttons: "Yêu cầu chi", "Ứng tiền", "Cấn trừ NCC".
 *   - Real-date COD priority strip (Quá hạn / Hôm nay / 7 ngày / Tương lai).
 *   - 3 workflow lists: Chờ chuyển -> Đã chuyển – chờ sao kê -> Đã lên sao kê.
 *   - 4-stat Ứng tiền section (Booking Advance + Staff Advance + Approve + Settle).
 *   - 3-role RBAC: NV006 Tax blocked; NV007 Payment operates without profit/commission/NET/KPI
 *     and cannot Approve Advances (NV005 / Founder / SuperAdmin only).
 *   - Zero Unicode Emoji (pure inline SVG), Zero external CDN.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export const PAYMENT_SOURCE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'ALL', label: 'Tất cả nguồn tiền' }),
  Object.freeze({ value: 'COMPANY_ACCOUNT', label: 'TK Công ty' }),
  Object.freeze({ value: 'PERSONAL_PL', label: 'TK PL' }),
  Object.freeze({ value: 'PERSONAL_NTS', label: 'TK NTS' }),
  Object.freeze({ value: 'OTHER_SOURCE', label: 'Nguồn khác' })
]);

export const PAYMENT_NON_CASH_OFFSET_TYPE = Object.freeze({
  value: 'SUPPLIER_FUND_OFFSET',
  label: 'Cấn trừ NCC (nghiệp vụ riêng · không tạo khoản chi ngân hàng)',
  createsBankOutflow: false
});

export const PAYMENT_WORKFLOW_TABS = Object.freeze([
  Object.freeze({ id: 'pending_transfer', key: 'pendingTransfer', label: 'Chờ chuyển' }),
  Object.freeze({ id: 'transferred_waiting_statement', key: 'transferredWaitingStatement', label: 'Đã chuyển – chờ sao kê' }),
  Object.freeze({ id: 'reconciled_on_statement', key: 'reconciledOnStatement', label: 'Đã lên sao kê' })
]);

export const COD_PRIORITY_BUCKETS_UI = Object.freeze([
  Object.freeze({ id: 'overdue', label: 'Quá hạn', tone: 'is-red', countKey: 'overdueCount', totalKey: 'overdueTotalVnd' }),
  Object.freeze({ id: 'today', label: 'Hôm nay', tone: 'is-amber', countKey: 'todayCount', totalKey: 'todayTotalVnd' }),
  Object.freeze({ id: 'next_7_days', label: '7 ngày', tone: 'is-blue', countKey: 'next7DaysCount', totalKey: 'next7DaysTotalVnd' }),
  Object.freeze({ id: 'future', label: 'Tương lai', tone: 'is-neutral', countKey: 'futureCount', totalKey: 'futureTotalVnd' })
]);

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatSourceLabel(src) {
  const key = String(src || '').trim().toUpperCase();
  const found = PAYMENT_SOURCE_OPTIONS.find((o) => o.value === key);
  if (found) return found.label;
  if (key === 'SUPPLIER_FUND_OFFSET') return 'Cấn trừ NCC (không chi bank)';
  if (key === 'PERSONAL_ACCOUNT') return 'TK PL / NTS (cũ)';
  if (key === 'CASH') return 'Nguồn khác (Tiền mặt)';
  return src || 'TK Công ty';
}

const NV007_STRIPPED_KEYS = Object.freeze([
  'orderProfit',
  'profitVnd',
  'profit',
  'grossProfit',
  'accountingGrossProfit',
  'commission',
  'commissionAmount',
  'salesCommissionAmount',
  'totalNet',
  'unitNet',
  'kpiRank'
]);

function stripRestrictedFieldsForPaymentAccountant(row) {
  if (!row || typeof row !== 'object') return row;
  const copy = { ...row };
  for (const k of NV007_STRIPPED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(copy, k)) delete copy[k];
  }
  return copy;
}

function createPayIconSvg(doc, kind) {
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
    addPath('M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM13.2 13.2L16.5 16.5');
  } else if (kind === 'filter') {
    addPath('M3 4.5h14l-5.5 6.2v4.3l-3 1.5v-5.8L3 4.5z');
  } else if (kind === 'plus') {
    addPath('M10 4v12M4 10h12');
  } else if (kind === 'advance') {
    addPath('M4 10h12M11.5 5.5L16 10l-4.5 4.5');
  } else if (kind === 'offset') {
    addPath('M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  }
  return svg;
}

export function resolvePaymentHubRoleAccess(actor = {}) {
  if (!actor || typeof actor !== 'object') {
    return {
      subrole: '',
      canView: false,
      canMutate: false,
      canApproveAdvance: false,
      isReadOnlyPersona: false
    };
  }
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  let subrole = explicit;
  if (!subrole) {
    if (persona === 'accountant_tax') subrole = 'accountant_tax';
    else if (persona === 'accountant_payment') subrole = 'accountant_payment';
    else if (persona === 'accountant') subrole = 'accountant_general';
    else if (actor.isSuperAdmin === true || actor.isFounderViewer === true) subrole = '';
    else if (actor.isTaxAccountant === true || role === 'accountant_tax' || role === 'ops_vat_only' || staffId === 'NV006' || perms.col_BK === true || perms.ops_vat_only === true) subrole = 'accountant_tax';
    else if (actor.isPaymentAccountant === true || role === 'accountant_payment' || role === 'ops_payment_only' || staffId === 'NV007' || perms.col_BL === true || perms.ops_payment_only === true) subrole = 'accountant_payment';
    else if (actor.isGeneralAccountant === true || actor.isStrictAccountant === true || actor.isAccountant === true || role === 'accountant' || role === 'ops_accountant' || staffId === 'NV005' || perms.ops_finance === true) subrole = 'accountant_general';
  }

  const isReadOnlyPersona = Boolean(actor.isPersonaReadOnly === true || actor.pilotPersonaActive);
  if (subrole === 'accountant_tax') {
    return { subrole, canView: false, canMutate: false, canApproveAdvance: false, isReadOnlyPersona };
  }

  const canView = Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || subrole === 'accountant_general'
    || subrole === 'accountant_payment'
    || actor.canExecutePayment === true
  );
  const canMutate = !isReadOnlyPersona && Boolean(
    actor.isSuperAdmin === true
    || subrole === 'accountant_general'
    || subrole === 'accountant_payment'
    || actor.canExecutePayment === true
  );
  const canApproveAdvance = !isReadOnlyPersona && Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || subrole === 'accountant_general'
  );

  return { subrole, canView, canMutate, canApproveAdvance, isReadOnlyPersona };
}

function normalizeHubPayload(res = {}, { stripForNv007 = false } = {}) {
  const safeArr = (v) => {
    const arr = Array.isArray(v) ? v : [];
    return stripForNv007 ? arr.map(stripRestrictedFieldsForPaymentAccountant) : arr;
  };
  const cb = res?.codBuckets && typeof res.codBuckets === 'object' ? res.codBuckets : {};
  const cs = res?.codSummary && typeof res.codSummary === 'object' ? res.codSummary : {};
  const as = res?.advanceSummary && typeof res.advanceSummary === 'object' ? res.advanceSummary : {};
  const wc = res?.workflowCounts && typeof res.workflowCounts === 'object' ? res.workflowCounts : {};
  return {
    pendingTransfer: safeArr(res?.pendingTransfer),
    transferredWaitingStatement: safeArr(res?.transferredWaitingStatement),
    reconciledOnStatement: safeArr(res?.reconciledOnStatement),
    workflowCounts: {
      pendingTransferCount: Number(wc.pendingTransferCount ?? safeArr(res?.pendingTransfer).length) || 0,
      pendingTransferTotalVnd: Number(wc.pendingTransferTotalVnd || 0) || 0,
      transferredWaitingStatementCount: Number(wc.transferredWaitingStatementCount ?? safeArr(res?.transferredWaitingStatement).length) || 0,
      transferredWaitingStatementTotalVnd: Number(wc.transferredWaitingStatementTotalVnd || 0) || 0,
      reconciledOnStatementCount: Number(wc.reconciledOnStatementCount ?? safeArr(res?.reconciledOnStatement).length) || 0,
      reconciledOnStatementTotalVnd: Number(wc.reconciledOnStatementTotalVnd || 0) || 0
    },
    codBuckets: {
      overdue: safeArr(cb.overdue),
      today: safeArr(cb.today),
      next_7_days: safeArr(cb.next_7_days),
      future: safeArr(cb.future)
    },
    codSummary: {
      overdueCount: Number(cs.overdueCount ?? safeArr(cb.overdue).length) || 0,
      overdueTotalVnd: Number(cs.overdueTotalVnd || 0) || 0,
      todayCount: Number(cs.todayCount ?? safeArr(cb.today).length) || 0,
      todayTotalVnd: Number(cs.todayTotalVnd || 0) || 0,
      next7DaysCount: Number(cs.next7DaysCount ?? safeArr(cb.next_7_days).length) || 0,
      next7DaysTotalVnd: Number(cs.next7DaysTotalVnd || 0) || 0,
      futureCount: Number(cs.futureCount ?? safeArr(cb.future).length) || 0,
      futureTotalVnd: Number(cs.futureTotalVnd || 0) || 0
    },
    advanceSummary: {
      pendingApprovalCount: Number(as.pendingApprovalCount || 0) || 0,
      activeAdvanceTotalVnd: Number(as.activeAdvanceTotalVnd || 0) || 0,
      overdueAdvanceCount: Number(as.overdueAdvanceCount || 0) || 0,
      settledTotalVnd: Number(as.settledTotalVnd || 0) || 0
    },
    advances: safeArr(res?.advances),
    permissions: res?.permissions && typeof res.permissions === 'object' ? res.permissions : null
  };
}

/**
 * Mount compact single-screen Payment Hub ("Tài chính -> Thanh toán").
 * @param {HTMLElement} host
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup
 */
export async function mountOpsPaymentHubView(host, ctx = {}, params = {}) {
  const doc = ctx.doc || host?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const modalHost = doc.getElementById('tt-ops-root') || doc.body;
  const access = resolvePaymentHubRoleAccess(actor);

  host.innerHTML = '';
  const root = el(doc, 'div', 'ops-payhub-page');
  root.setAttribute('data-ops-payment-hub', 'v6843');
  host.appendChild(root);

  if (!access.canView) {
    const blocked = el(
      doc,
      'div',
      'ops-alert ops-alert-red',
      'Vai trò hiện tại (Kế toán Thuế / Hóa đơn VAT hoặc không đủ quyền) không được phép truy cập khu vực Thanh toán.'
    );
    blocked.setAttribute('data-payment-hub-forbidden', 'true');
    root.appendChild(blocked);
    return () => { host.innerHTML = ''; };
  }

  let destroyed = false;
  let activeModalBackdrop = null;
  let loading = true;
  let loadError = '';
  let searchQ = String(params?.q || '');
  let sourceFilter = String(params?.sourceFilter || 'ALL');
  let activeWorkflowTab = String(params?.workflowTab || 'pending_transfer');
  let activeCodBucket = String(params?.codBucket || 'overdue');
  let hubData = normalizeHubPayload({});

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  async function loadHubData() {
    if (destroyed) return;
    loading = true;
    loadError = '';
    render();
    try {
      if (ctx.client && typeof ctx.client.listPaymentHub === 'function') {
        const res = await ctx.client.listPaymentHub({
          q: searchQ.trim(),
          sourceFilter
        });
        if (destroyed) return;
        hubData = normalizeHubPayload(res, { stripForNv007: access.subrole === 'accountant_payment' });
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Chưa tải được dữ liệu Thanh toán.';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  function effectiveCanMutate() {
    if (hubData.permissions && typeof hubData.permissions.canCreatePaymentRequest === 'boolean') {
      return hubData.permissions.canCreatePaymentRequest && !access.isReadOnlyPersona;
    }
    return access.canMutate;
  }

  function effectiveCanApproveAdvance() {
    if (hubData.permissions && typeof hubData.permissions.canApproveAdvance === 'boolean') {
      return hubData.permissions.canApproveAdvance && !access.isReadOnlyPersona;
    }
    return access.canApproveAdvance;
  }

  function handleOpenSupplierCreditOffset() {
    if (typeof ctx.onOpenSupplierCreditOffset === 'function') {
      ctx.onOpenSupplierCreditOffset({ source: 'payment_hub', q: searchQ.trim() });
      return;
    }
    if (typeof ctx.onNavigate === 'function') {
      ctx.onNavigate('suppliers', {
        mode: 'credit_offset',
        subview: 'supplier_credits',
        tab: 'credits',
        subTab: 'supplier_credits',
        from: 'payment_hub'
      });
      return;
    }
    openSupplierCreditOffsetPanelModal();
  }

  function openSupplierCreditOffsetPanelModal() {
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-supplier-credit-offset-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Cấn trừ NCC (Khoản dư / Công nợ NCC)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const body = el(doc, 'div', 'ops-form-stack');
    body.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Cấn trừ khoản dư NCC vào booking cần chi (không làm cộng trùng dòng tiền ngân hàng).'
    ));
    const listBox = el(doc, 'div', 'ops-help', 'Đang tải danh sách khoản dư Cấn trừ NCC...');
    body.appendChild(listBox);

    if (ctx.client && typeof ctx.client.listSupplierCredits === 'function') {
      ctx.client.listSupplierCredits({}).then((res) => {
        if (destroyed || activeModalBackdrop !== backdrop) return;
        const credits = Array.isArray(res?.credits) ? res.credits : (Array.isArray(res?.items) ? res.items : []);
        listBox.innerHTML = '';
        if (!credits.length) {
          listBox.textContent = 'Chưa có khoản dư Cấn trừ NCC khả dụng.';
          return;
        }
        for (const c of credits.slice(0, 8)) {
          const row = el(doc, 'div', 'ops-fin-ledger-entry');
          row.append(
            el(doc, 'strong', '', `${c.creditCode || c.id || 'CT'} · ${c.supplierName || c.supplierCode || 'NCC'}`),
            el(doc, 'span', 'is-emerald', `Còn lại: ${formatVnd(c.remainingVnd || 0)}`)
          );
          listBox.appendChild(row);
        }
      }).catch(() => {
        if (!destroyed && activeModalBackdrop === backdrop) {
          listBox.textContent = 'Chưa kết nối danh sách Cấn trừ NCC.';
        }
      });
    } else {
      listBox.textContent = 'Mở mục Nhà cung cấp -> Cấn trừ NCC để quản lý chi tiết khoản dư.';
    }

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    actions.appendChild(closeBtn);
    body.appendChild(actions);

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, body);
    backdrop.appendChild(modal);
    modalHost.appendChild(backdrop);
  }

  function openPaymentRequestModal(prefill = {}) {
    if (!effectiveCanMutate()) {
      toast('Chế độ Chỉ xem — không thể tạo yêu cầu chi.', 'warn');
      return;
    }
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-payment-request-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Tạo Yêu cầu chi (UNC / Thanh toán NCC)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    const g1 = el(doc, 'div', 'ops-grid-2');

    const fOrders = el(doc, 'label', 'ops-field');
    fOrders.appendChild(el(doc, 'span', 'ops-label', 'Mã booking (hỗ trợ nhiều mã cách nhau dấu phẩy) *'));
    const ordersInp = doc.createElement('input');
    ordersInp.type = 'text';
    ordersInp.className = 'ops-input';
    ordersInp.placeholder = 'TIMESBK000127, TIMESBK000128';
    ordersInp.value = String(prefill.orderCode || '');
    ordersInp.setAttribute('data-field', 'payreq-order-codes');
    fOrders.appendChild(ordersInp);

    const fAmt = el(doc, 'label', 'ops-field');
    fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền yêu cầu chi (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '1';
    amtInp.className = 'ops-input';
    amtInp.value = prefill.amountVnd ? String(prefill.amountVnd) : '';
    amtInp.setAttribute('data-field', 'payreq-amount');
    fAmt.appendChild(amtInp);
    g1.append(fOrders, fAmt);

    const g2 = el(doc, 'div', 'ops-grid-3');
    const fSupCode = el(doc, 'label', 'ops-field');
    fSupCode.appendChild(el(doc, 'span', 'ops-label', 'Mã NCC'));
    const supCodeInp = doc.createElement('input');
    supCodeInp.type = 'text';
    supCodeInp.className = 'ops-input';
    supCodeInp.value = String(prefill.supplierCode || '');
    supCodeInp.setAttribute('data-field', 'payreq-supplier-code');
    fSupCode.appendChild(supCodeInp);

    const fSupName = el(doc, 'label', 'ops-field');
    fSupName.appendChild(el(doc, 'span', 'ops-label', 'Tên NCC'));
    const supNameInp = doc.createElement('input');
    supNameInp.type = 'text';
    supNameInp.className = 'ops-input';
    supNameInp.value = String(prefill.supplierName || '');
    supNameInp.setAttribute('data-field', 'payreq-supplier-name');
    fSupName.appendChild(supNameInp);

    const fSrc = el(doc, 'label', 'ops-field');
    fSrc.appendChild(el(doc, 'span', 'ops-label', 'Nguồn tiền'));
    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-select';
    srcSel.setAttribute('data-field', 'payreq-source');
    for (const opt of PAYMENT_SOURCE_OPTIONS.filter((o) => o.value !== 'ALL')) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      srcSel.appendChild(o);
    }
    fSrc.appendChild(srcSel);
    g2.append(fSupCode, fSupName, fSrc);

    const g3 = el(doc, 'div', 'ops-grid-3');
    const fOffset = el(doc, 'label', 'ops-field');
    fOffset.appendChild(el(doc, 'span', 'ops-label', 'Cấn trừ NCC (VND)'));
    const offsetInp = doc.createElement('input');
    offsetInp.type = 'number';
    offsetInp.min = '0';
    offsetInp.className = 'ops-input';
    offsetInp.value = String(prefill.creditOffsetVnd || 0);
    offsetInp.setAttribute('data-field', 'payreq-credit-offset');
    fOffset.appendChild(offsetInp);

    const fItemId = el(doc, 'label', 'ops-field');
    fItemId.appendChild(el(doc, 'span', 'ops-label', 'Mã hạng mục (tùy chọn, chi từng phần)'));
    const itemIdInp = doc.createElement('input');
    itemIdInp.type = 'text';
    itemIdInp.className = 'ops-input';
    itemIdInp.setAttribute('data-field', 'payreq-item-id');
    fItemId.appendChild(itemIdInp);

    const fDue = el(doc, 'label', 'ops-field');
    fDue.appendChild(el(doc, 'span', 'ops-label', 'Hạn thanh toán'));
    const dueInp = doc.createElement('input');
    dueInp.type = 'date';
    dueInp.className = 'ops-input';
    dueInp.value = String(prefill.dueDate || '');
    dueInp.setAttribute('data-field', 'payreq-due-date');
    fDue.appendChild(dueInp);
    g3.append(fOffset, fItemId, fDue);

    const gBank = el(doc, 'div', 'ops-grid-3');
    const fAccNo = el(doc, 'label', 'ops-field');
    fAccNo.appendChild(el(doc, 'span', 'ops-label', 'STK thụ hưởng'));
    const accNoInp = doc.createElement('input');
    accNoInp.type = 'text';
    accNoInp.className = 'ops-input';
    accNoInp.setAttribute('data-field', 'payreq-bank-account');
    fAccNo.appendChild(accNoInp);

    const fBankName = el(doc, 'label', 'ops-field');
    fBankName.appendChild(el(doc, 'span', 'ops-label', 'Ngân hàng thụ hưởng'));
    const bankNameInp = doc.createElement('input');
    bankNameInp.type = 'text';
    bankNameInp.className = 'ops-input';
    bankNameInp.setAttribute('data-field', 'payreq-bank-name');
    fBankName.appendChild(bankNameInp);

    const fHolder = el(doc, 'label', 'ops-field');
    fHolder.appendChild(el(doc, 'span', 'ops-label', 'Chủ tài khoản'));
    const holderInp = doc.createElement('input');
    holderInp.type = 'text';
    holderInp.className = 'ops-input';
    holderInp.setAttribute('data-field', 'payreq-bank-holder');
    fHolder.appendChild(holderInp);
    gBank.append(fAccNo, fBankName, fHolder);

    // 2-step verification section (shown if M15B #2 detects beneficiary bank change)
    const verifyBox = el(doc, 'div', 'ops-fin-overpayment-box');
    verifyBox.hidden = true;
    verifyBox.setAttribute('data-bank-change-verify-box', 'true');
    verifyBox.appendChild(el(doc, 'div', 'ops-fin-overpayment-title', 'Cảnh báo đổi STK thụ hưởng NCC — Bắt buộc xác minh 2 bước'));
    const verifyCheckLabel = el(doc, 'label', 'ops-gl-checkbox-row');
    const verifyChk = doc.createElement('input');
    verifyChk.type = 'checkbox';
    verifyChk.setAttribute('data-field', 'payreq-bank-verify-chk');
    verifyCheckLabel.append(verifyChk, el(doc, 'span', '', 'Tôi xác nhận đã đối chiếu xác minh 2 bước với NCC về thay đổi STK thụ hưởng'));
    const auditNoteInp = doc.createElement('input');
    auditNoteInp.type = 'text';
    auditNoteInp.className = 'ops-input';
    auditNoteInp.placeholder = 'Ghi chú xác minh (ai xác nhận, qua kênh nào, thời gian)...';
    auditNoteInp.setAttribute('data-field', 'payreq-bank-audit-note');
    verifyBox.append(verifyCheckLabel, auditNoteInp);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú thanh toán'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.setAttribute('data-field', 'payreq-note');
    fNote.appendChild(noteInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const switchAdvanceBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Lập đề nghị Ứng tiền cho đơn này');
    switchAdvanceBtn.type = 'button';
    switchAdvanceBtn.hidden = true;
    switchAdvanceBtn.addEventListener('click', () => {
      const firstCode = ordersInp.value.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)[0] || '';
      openAdvanceRequestModal({
        advanceType: 'booking_advance',
        orderCode: firstCode,
        amountVnd: Math.max(0, Math.round(Number(amtInp.value) || 0))
      });
    });

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Tạo Yêu cầu chi');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(g1, g2, g3, gBank, verifyBox, fNote, errBox, switchAdvanceBtn, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      switchAdvanceBtn.hidden = true;
      const codes = ordersInp.value.split(/[,;\n\r\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
      const amt = Math.round(Number(amtInp.value) || 0);
      if (!codes.length || amt <= 0) {
        errBox.textContent = 'Vui lòng nhập mã booking và số tiền yêu cầu chi lớn hơn 0.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        if (typeof ctx.client?.createPaymentRequest !== 'function') {
          throw new Error('Chưa kết nối API createPaymentRequest.');
        }
        await ctx.client.createPaymentRequest({
          orderCode: codes[0],
          orderCodes: codes,
          itemId: itemIdInp.value.trim(),
          supplierCode: supCodeInp.value.trim().toUpperCase(),
          supplierName: supNameInp.value.trim(),
          amountVnd: amt,
          creditOffsetVnd: Math.max(0, Math.round(Number(offsetInp.value) || 0)),
          sourceGroup: srcSel.value,
          dueDate: dueInp.value.trim(),
          beneficiaryBank: (accNoInp.value.trim() || bankNameInp.value.trim() || holderInp.value.trim())
            ? {
                bankAccountNumber: accNoInp.value.trim(),
                bankName: bankNameInp.value.trim(),
                bankAccountHolder: holderInp.value.trim()
              }
            : null,
          bankChangeVerifiedByTwoStep: verifyChk.checked,
          bankChangeAuditNote: auditNoteInp.value.trim(),
          note: noteInp.value.trim()
        });
        toast('Đã tạo yêu cầu chi vào hàng chờ Chờ chuyển.', 'success');
        closeModal();
        await loadHubData();
      } catch (err) {
        const code = String(err?.code || err?.data?.error || '');
        if (code === 'BENEFICIARY_BANK_CHANGED_VERIFY_REQUIRED') {
          verifyBox.hidden = false;
        }
        if (code === 'INSUFFICIENT_CUSTOMER_RECEIPT') {
          switchAdvanceBtn.hidden = false;
        }
        errBox.textContent = err?.message || 'Không thể tạo yêu cầu chi.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, form);
    backdrop.appendChild(modal);
    modalHost.appendChild(backdrop);
  }

  function openMarkTransferredModal(pr) {
    if (!effectiveCanMutate()) return;
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-mark-transferred-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Đánh dấu Đã chuyển · ${pr.requestId}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    const fUnc = el(doc, 'label', 'ops-field');
    fUnc.appendChild(el(doc, 'span', 'ops-label', 'Mã tham chiếu UNC / Giao dịch ngân hàng *'));
    const uncInp = doc.createElement('input');
    uncInp.type = 'text';
    uncInp.className = 'ops-input';
    uncInp.placeholder = 'VD: UNC20270310-001';
    uncInp.setAttribute('data-field', 'transfer-unc-ref');
    fUnc.appendChild(uncInp);

    const fBank = el(doc, 'label', 'ops-field');
    fBank.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản chuyển'));
    const bankSel = doc.createElement('select');
    bankSel.className = 'ops-select';
    for (const opt of PAYMENT_SOURCE_OPTIONS.filter((o) => o.value !== 'ALL')) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (opt.value === pr.sourceGroup) o.selected = true;
      bankSel.appendChild(o);
    }
    fBank.appendChild(bankSel);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú chuyển khoản'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    fNote.appendChild(noteInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận Đã chuyển');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(fUnc, fBank, fNote, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const uncRef = uncInp.value.trim();
      if (!uncRef) {
        errBox.textContent = 'Vui lòng nhập mã tham chiếu UNC.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        await ctx.client.markPaymentTransferred({
          requestId: pr.requestId,
          uncRef,
          bankAccountKey: bankSel.value,
          orderCodes: pr.orderCodes || [pr.orderCode],
          note: noteInp.value.trim()
        });
        toast(`Đã chuyển ${pr.requestId} sang Đã chuyển – chờ sao kê.`, 'success');
        closeModal();
        await loadHubData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể cập nhật trạng thái chuyển khoản.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, form);
    backdrop.appendChild(modal);
    modalHost.appendChild(backdrop);
  }

  function openAdvanceRequestModal(prefill = {}) {
    if (!effectiveCanMutate()) {
      toast('Chế độ Chỉ xem — không thể lập đề nghị ứng tiền.', 'warn');
      return;
    }
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-advance-request-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Tạo Đề nghị Ứng tiền (Booking / Nhân sự)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    const g1 = el(doc, 'div', 'ops-grid-2');

    const fType = el(doc, 'label', 'ops-field');
    fType.appendChild(el(doc, 'span', 'ops-label', 'Loại ứng tiền *'));
    const typeSel = doc.createElement('select');
    typeSel.className = 'ops-select';
    typeSel.setAttribute('data-field', 'adv-type');
    [
      { value: 'booking_advance', label: 'Ứng tiền Booking (bảo lãnh chi NCC)' },
      { value: 'staff_advance', label: 'Ứng tiền Nhân sự (công tác / vận hành)' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (prefill.advanceType === opt.value) o.selected = true;
      typeSel.appendChild(o);
    });
    fType.appendChild(typeSel);

    const fAmt = el(doc, 'label', 'ops-field');
    fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền ứng (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '1';
    amtInp.className = 'ops-input';
    amtInp.value = prefill.amountVnd ? String(prefill.amountVnd) : '';
    amtInp.setAttribute('data-field', 'adv-amount');
    fAmt.appendChild(amtInp);
    g1.append(fType, fAmt);

    const g2 = el(doc, 'div', 'ops-grid-3');
    const fOrder = el(doc, 'label', 'ops-field');
    fOrder.appendChild(el(doc, 'span', 'ops-label', 'Mã booking (nếu ứng booking)'));
    const orderInp = doc.createElement('input');
    orderInp.type = 'text';
    orderInp.className = 'ops-input';
    orderInp.value = String(prefill.orderCode || '');
    orderInp.setAttribute('data-field', 'adv-order-code');
    fOrder.appendChild(orderInp);

    const fStaff = el(doc, 'label', 'ops-field');
    fStaff.appendChild(el(doc, 'span', 'ops-label', 'Nhân sự nhận ứng'));
    const staffInp = doc.createElement('input');
    staffInp.type = 'text';
    staffInp.className = 'ops-input';
    staffInp.setAttribute('data-field', 'adv-staff-name');
    fStaff.appendChild(staffInp);

    const fDue = el(doc, 'label', 'ops-field');
    fDue.appendChild(el(doc, 'span', 'ops-label', 'Hạn hoàn ứng / thanh toán *'));
    const dueInp = doc.createElement('input');
    dueInp.type = 'date';
    dueInp.className = 'ops-input';
    dueInp.setAttribute('data-field', 'adv-due-date');
    fDue.appendChild(dueInp);
    g2.append(fOrder, fStaff, fDue);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do ứng tiền *'));
    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.placeholder = 'VD: Tạm ứng cọc giữ phòng cho khách doanh nghiệp đã xác nhận thanh toán...';
    reasonInp.setAttribute('data-field', 'adv-reason');
    fReason.appendChild(reasonInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Gửi duyệt Ứng tiền');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(g1, g2, fReason, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const amt = Math.round(Number(amtInp.value) || 0);
      if (amt <= 0 || !dueInp.value.trim() || reasonInp.value.trim().length < 3) {
        errBox.textContent = 'Vui lòng nhập đầy đủ số tiền (> 0), hạn hoàn ứng và lý do ứng tiền.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        await ctx.client.createAdvanceRequest({
          advanceType: typeSel.value,
          orderCode: orderInp.value.trim().toUpperCase(),
          staffName: staffInp.value.trim(),
          amountVnd: amt,
          dueDate: dueInp.value.trim(),
          reason: reasonInp.value.trim(),
          sourceGroup: sourceFilter === 'ALL' ? 'COMPANY_ACCOUNT' : sourceFilter
        });
        toast('Đã gửi đề nghị Ứng tiền chờ Kế toán Tổng hợp / Founder duyệt.', 'success');
        closeModal();
        await loadHubData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể tạo đề nghị ứng tiền.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, form);
    backdrop.appendChild(modal);
    modalHost.appendChild(backdrop);
  }

  function openSettleAdvanceModal(adv) {
    if (!effectiveCanMutate()) return;
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-settle-advance-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Tất toán / Hoàn ứng · ${adv.advanceId}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    form.appendChild(el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Tất toán liên kết chứng từ hoàn ứng / bù trừ KHÔNG tạo trùng chi phí (noDoubleExpense).'
    ));

    const g1 = el(doc, 'div', 'ops-grid-2');
    const fSettleV = el(doc, 'label', 'ops-field');
    fSettleV.appendChild(el(doc, 'span', 'ops-label', 'Mã chứng từ quyết toán (PT / PC / CQ)'));
    const settleVInp = doc.createElement('input');
    settleVInp.type = 'text';
    settleVInp.className = 'ops-input';
    settleVInp.placeholder = 'VD: PT000123';
    fSettleV.appendChild(settleVInp);

    const fRefundAmt = el(doc, 'label', 'ops-field');
    fRefundAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền hoàn lại quỹ (VND)'));
    const refundInp = doc.createElement('input');
    refundInp.type = 'number';
    refundInp.min = '0';
    refundInp.value = '0';
    refundInp.className = 'ops-input';
    fRefundAmt.appendChild(refundInp);
    g1.append(fSettleV, fRefundAmt);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú tất toán'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    fNote.appendChild(noteInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận Tất toán');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(g1, fNote, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      saveBtn.disabled = true;
      try {
        await ctx.client.settleAdvanceRequest({
          advanceId: adv.advanceId,
          settlementVoucherNo: settleVInp.value.trim().toUpperCase(),
          settledAmountVnd: adv.amountVnd,
          refundAmountVnd: Math.max(0, Math.round(Number(refundInp.value) || 0)),
          settlementNote: noteInp.value.trim()
        });
        toast(`Đã tất toán khoản ứng ${adv.advanceId} (không tạo trùng chi phí).`, 'success');
        closeModal();
        await loadHubData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể tất toán khoản ứng.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
    modal.append(head, form);
    backdrop.appendChild(modal);
    modalHost.appendChild(backdrop);
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    // 1. Compact Header + Strictly Compact Toolbar
    const headCard = el(doc, 'section', 'ops-card ops-payhub-head-card');
    const titleRow = el(doc, 'div', 'ops-payhub-title-row');
    const titleCol = el(doc, 'div', '');
    titleCol.append(
      el(doc, 'h1', 'ops-payhub-title', 'Thanh toán & Điều phối chi NCC'),
      el(doc, 'p', 'ops-payhub-sub', '4 nguồn tiền (TK Công ty · TK PL · TK NTS · Nguồn khác) · Sao kê Nợ tự xuất PC · Cấn trừ NCC tách riêng không tạo chi bank')
    );
    titleRow.appendChild(titleCol);
    if (access.isReadOnlyPersona) {
      const roTag = el(doc, 'span', 'ops-fin-badge is-amber');
      roTag.append(createPayIconSvg(doc, 'lock'), el(doc, 'span', '', 'Chế độ Chỉ xem Persona'));
      titleRow.appendChild(roTag);
    }
    headCard.appendChild(titleRow);

    // Strictly compact toolbar: 1 search input, 1 source dropdown, 1 Filter button,
    // and 3 SEPARATE top-level action buttons (Yêu cầu chi, Ứng tiền, Cấn trừ NCC).
    const toolbar = el(doc, 'div', 'ops-payhub-toolbar');
    toolbar.setAttribute('data-payment-toolbar', 'true');

    const filterGroup = el(doc, 'div', 'ops-payhub-filter-group');
    const searchWrap = el(doc, 'div', 'ops-payhub-search-wrap');
    searchWrap.appendChild(createPayIconSvg(doc, 'search'));
    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ops-input ops-payhub-search-input';
    searchInput.placeholder = 'Tìm mã đơn, NCC, mã UNC, nhân sự...';
    searchInput.value = searchQ;
    searchInput.setAttribute('data-payment-search', 'true');
    searchInput.addEventListener('input', () => { searchQ = searchInput.value; });
    searchInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        loadHubData();
      }
    });
    searchWrap.appendChild(searchInput);

    const sourceSel = doc.createElement('select');
    sourceSel.className = 'ops-select ops-payhub-source-select';
    sourceSel.setAttribute('data-payment-source-filter', 'true');
    for (const opt of PAYMENT_SOURCE_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (opt.value === sourceFilter) o.selected = true;
      sourceSel.appendChild(o);
    }
    sourceSel.addEventListener('change', () => { sourceFilter = sourceSel.value; });

    const filterBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm ops-payhub-filter-btn');
    filterBtn.type = 'button';
    filterBtn.disabled = loading;
    filterBtn.setAttribute('data-action', 'apply-payment-filter');
    filterBtn.append(createPayIconSvg(doc, 'filter'), el(doc, 'span', '', 'Lọc'));
    filterBtn.addEventListener('click', () => loadHubData());

    filterGroup.append(searchWrap, sourceSel, filterBtn);

    const actionGroup = el(doc, 'div', 'ops-payhub-action-group');
    actionGroup.setAttribute('data-payment-top-actions', 'true');

    const btnPayReq = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm');
    btnPayReq.type = 'button';
    btnPayReq.disabled = !effectiveCanMutate();
    btnPayReq.setAttribute('data-action', 'open-payment-request-modal');
    btnPayReq.setAttribute('data-top-action', 'payment-request');
    btnPayReq.append(createPayIconSvg(doc, 'plus'), el(doc, 'span', '', 'Yêu cầu chi'));
    btnPayReq.addEventListener('click', () => openPaymentRequestModal({}));

    const btnAdvance = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm');
    btnAdvance.type = 'button';
    btnAdvance.disabled = !effectiveCanMutate();
    btnAdvance.setAttribute('data-action', 'open-advance-request-modal');
    btnAdvance.setAttribute('data-top-action', 'advance-request');
    btnAdvance.append(createPayIconSvg(doc, 'advance'), el(doc, 'span', '', 'Ứng tiền'));
    btnAdvance.addEventListener('click', () => openAdvanceRequestModal({}));

    const btnCreditOffset = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm');
    btnCreditOffset.type = 'button';
    btnCreditOffset.setAttribute('data-action', 'open-supplier-credit-offset');
    btnCreditOffset.setAttribute('data-top-action', 'supplier-credit-offset');
    btnCreditOffset.append(createPayIconSvg(doc, 'offset'), el(doc, 'span', '', 'Cấn trừ NCC'));
    btnCreditOffset.addEventListener('click', () => handleOpenSupplierCreditOffset());

    actionGroup.append(btnPayReq, btnAdvance, btnCreditOffset);
    toolbar.append(filterGroup, actionGroup);
    headCard.appendChild(toolbar);
    root.appendChild(headCard);

    if (loadError) {
      root.appendChild(el(doc, 'div', 'ops-alert ops-alert-amber', loadError));
    }

    // 2. Real-date COD Priority Strip (Quá hạn / Hôm nay / 7 ngày / Tương lai)
    const codCard = el(doc, 'section', 'ops-card ops-payhub-section');
    codCard.setAttribute('data-cod-priority-strip', 'true');
    codCard.appendChild(el(doc, 'h2', 'ops-section-title', 'Ưu tiên COD theo ngày thực'));

    const codGrid = el(doc, 'div', 'ops-payhub-cod-strip');
    for (const b of COD_PRIORITY_BUCKETS_UI) {
      const cnt = hubData.codSummary[b.countKey] || 0;
      const tot = hubData.codSummary[b.totalKey] || 0;
      const btn = el(doc, 'button', `ops-payhub-cod-pill ${b.tone}${activeCodBucket === b.id ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('data-cod-bucket', b.id);
      btn.append(
        el(doc, 'span', 'ops-payhub-cod-lbl', b.label),
        el(doc, 'strong', 'ops-payhub-cod-cnt', `${cnt} đơn`),
        el(doc, 'span', 'ops-payhub-cod-vnd', formatVnd(tot))
      );
      btn.addEventListener('click', () => {
        activeCodBucket = b.id;
        render();
      });
      codGrid.appendChild(btn);
    }
    codCard.appendChild(codGrid);

    const activeCodItems = hubData.codBuckets[activeCodBucket] || [];
    const codTableWrap = el(doc, 'div', 'ops-fin-table-wrap');
    const codTable = el(doc, 'table', 'ops-fin-table');
    codTable.setAttribute('data-cod-table', activeCodBucket);
    const codThead = doc.createElement('thead');
    const codHr = doc.createElement('tr');
    ['Mã đơn', 'NCC / Khách', 'Hạn COD', 'Tổng thu / Đã thu', 'Phải trả / Đã trả', 'Cấn trừ', 'Còn phải trả', 'Đủ thu mới chi', 'Thao tác'].forEach((h) => {
      codHr.appendChild(el(doc, 'th', '', h));
    });
    codThead.appendChild(codHr);
    codTable.appendChild(codThead);

    const codTbody = doc.createElement('tbody');
    if (!activeCodItems.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', loading ? 'Đang tải danh sách COD...' : 'Không có khoản phải trả trong nhóm ngày này.');
      td.colSpan = 9;
      tr.appendChild(td);
      codTbody.appendChild(tr);
    } else {
      for (const item of activeCodItems) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-cod-order', item.orderCode);
        tr.appendChild(el(doc, 'td', '', item.orderCode));
        tr.appendChild(el(doc, 'td', '', `${item.supplierName || item.supplierCode || 'NCC'}${item.guestRepName ? ` · ${item.guestRepName}` : ''}`));
        const dueTd = el(doc, 'td', '');
        dueTd.append(
          el(doc, 'div', '', item.dueDate || '—'),
          el(doc, 'span', `ops-fin-badge ${item.isDueOrOverdue ? 'is-red' : 'is-neutral'}`, item.codLabel || (item.isDueOrOverdue ? 'Đến hạn' : 'Chưa đến hạn'))
        );
        tr.appendChild(dueTd);
        tr.appendChild(el(doc, 'td', 'is-num', `${formatVnd(item.totalReceivable)} / ${formatVnd(item.actualReceived)}`));
        tr.appendChild(el(doc, 'td', 'is-num', `${formatVnd(item.totalPayable)} / ${formatVnd(item.actualPaid)}`));
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(item.creditOffsetVnd || 0)));
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(item.remainingPayable)));

        const gateTd = el(doc, 'td', '');
        gateTd.appendChild(el(
          doc,
          'span',
          `ops-fin-badge ${item.sufficientReceiptOk ? 'is-green' : 'is-amber'}`,
          item.sufficientReceiptOk
            ? (item.fundedBy === 'approved_advance' ? 'Đủ (có Ứng tiền)' : 'Đủ thu')
            : `Thiếu ${formatVnd(item.sufficientReceiptShortfallVnd || 0)}`
        ));
        tr.appendChild(gateTd);

        const actTd = el(doc, 'td', '');
        const actBtn = el(
          doc,
          'button',
          'ops-btn ops-btn-outline ops-btn-sm',
          item.sufficientReceiptOk ? 'Lập yêu cầu chi' : 'Lập ứng tiền'
        );
        actBtn.type = 'button';
        actBtn.disabled = !effectiveCanMutate();
        actBtn.addEventListener('click', () => {
          if (item.sufficientReceiptOk) {
            openPaymentRequestModal({
              orderCode: item.orderCode,
              supplierCode: item.supplierCode,
              supplierName: item.supplierName,
              amountVnd: item.remainingPayable,
              creditOffsetVnd: item.creditOffsetVnd,
              dueDate: item.dueDate
            });
          } else {
            openAdvanceRequestModal({
              advanceType: 'booking_advance',
              orderCode: item.orderCode,
              amountVnd: item.sufficientReceiptShortfallVnd || item.remainingPayable
            });
          }
        });
        actTd.appendChild(actBtn);
        tr.appendChild(actTd);
        codTbody.appendChild(tr);
      }
    }
    codTable.appendChild(codTbody);
    codTableWrap.appendChild(codTable);
    codCard.appendChild(codTableWrap);
    root.appendChild(codCard);

    // 3. 3 Workflow Lists (Chờ chuyển -> Đã chuyển – chờ sao kê -> Đã lên sao kê)
    const wfCard = el(doc, 'section', 'ops-card ops-payhub-section');
    wfCard.setAttribute('data-payment-workflow-section', 'true');
    wfCard.appendChild(el(doc, 'h2', 'ops-section-title', 'Luồng lệnh thanh toán (3 bước)'));

    const wfTabs = el(doc, 'div', 'ops-payhub-wf-tabs');
    wfTabs.setAttribute('data-payment-workflow-tabs', 'true');
    for (const t of PAYMENT_WORKFLOW_TABS) {
      const arr = hubData[t.key] || [];
      const tb = el(doc, 'button', `ops-payhub-wf-tab${activeWorkflowTab === t.id ? ' is-active' : ''}`);
      tb.type = 'button';
      tb.setAttribute('data-workflow-tab', t.id);
      tb.append(
        el(doc, 'span', '', t.label),
        el(doc, 'span', 'ops-fin-badge is-neutral', String(arr.length))
      );
      tb.addEventListener('click', () => {
        activeWorkflowTab = t.id;
        render();
      });
      wfTabs.appendChild(tb);
    }
    wfCard.appendChild(wfTabs);

    const activeTabDef = PAYMENT_WORKFLOW_TABS.find((t) => t.id === activeWorkflowTab) || PAYMENT_WORKFLOW_TABS[0];
    const wfItems = hubData[activeTabDef.key] || [];
    const wfTableWrap = el(doc, 'div', 'ops-fin-table-wrap');
    const wfTable = el(doc, 'table', 'ops-fin-table');
    wfTable.setAttribute('data-payment-workflow-list', activeTabDef.id);
    const wfThead = doc.createElement('thead');
    const wfHr = doc.createElement('tr');
    ['Mã lệnh', 'Mã booking', 'NCC', 'Số tiền / Cấn trừ', 'Nguồn tiền', 'Tham chiếu UNC / Sao kê', 'Thao tác'].forEach((h) => {
      wfHr.appendChild(el(doc, 'th', '', h));
    });
    wfThead.appendChild(wfHr);
    wfTable.appendChild(wfThead);

    const wfTbody = doc.createElement('tbody');
    if (!wfItems.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', loading ? 'Đang tải danh sách lệnh chi...' : `Chưa có lệnh trong mục "${activeTabDef.label}".`);
      td.colSpan = 7;
      tr.appendChild(td);
      wfTbody.appendChild(tr);
    } else {
      for (const pr of wfItems) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-payment-request-row', pr.requestId);
        tr.appendChild(el(doc, 'td', '', pr.requestId));
        tr.appendChild(el(doc, 'td', '', (pr.orderCodes && pr.orderCodes.length ? pr.orderCodes.join(', ') : pr.orderCode) || '—'));
        tr.appendChild(el(doc, 'td', '', pr.supplierName || pr.supplierCode || '—'));
        tr.appendChild(el(doc, 'td', 'is-num', `${formatVnd(pr.amountVnd)}${pr.creditOffsetVnd > 0 ? ` (Cấn trừ ${formatVnd(pr.creditOffsetVnd)})` : ''}`));
        tr.appendChild(el(doc, 'td', '', formatSourceLabel(pr.sourceGroup)));

        const isOrderLinked = Boolean(
          String(pr.orderCode || '').trim()
          || (Array.isArray(pr.orderCodes) && pr.orderCodes.some((c) => String(c || '').trim()))
        );
        const isNv007OrderItem = access.subrole === 'accountant_payment' && isOrderLinked;

        const refText = activeTabDef.id === 'pending_transfer'
          ? (isNv007OrderItem
              ? 'Không cần tải ảnh UNC · Tự xuất PC khi lên sao kê Nợ'
              : (pr.bankChangeVerifiedByTwoStep ? 'Đã xác minh 2 bước STK' : 'Chờ sao kê / chuyển khoản'))
          : (activeTabDef.id === 'transferred_waiting_statement'
              ? `${pr.uncRef ? `Ref: ${pr.uncRef} · ` : ''}Chờ sao kê`
              : `${pr.uncRef ? `Ref: ${pr.uncRef} · ` : ''}Sao kê: ${pr.reconciledBankTxId || 'Đã khớp'}`);
        tr.appendChild(el(doc, 'td', '', refText));

        const actTd = el(doc, 'td', '');
        if (activeTabDef.id === 'pending_transfer') {
          if (isNv007OrderItem) {
            const autoPcBadge = el(doc, 'span', 'ops-fin-badge is-blue', 'Chờ sao kê tự xuất PC');
            autoPcBadge.setAttribute('data-auto-pc-waiting', 'true');
            actTd.appendChild(autoPcBadge);
          } else {
            const markBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Đánh dấu đã chuyển (ngoài đơn)');
            markBtn.type = 'button';
            markBtn.disabled = !effectiveCanMutate();
            markBtn.setAttribute('data-action', 'mark-payment-transferred');
            markBtn.addEventListener('click', () => openMarkTransferredModal(pr));
            actTd.appendChild(markBtn);
          }
        } else {
          actTd.appendChild(el(
            doc,
            'span',
            `ops-fin-badge ${activeTabDef.id === 'reconciled_on_statement' ? 'is-green' : 'is-blue'}`,
            activeTabDef.label
          ));
        }
        tr.appendChild(actTd);
        wfTbody.appendChild(tr);
      }
    }
    wfTable.appendChild(wfTbody);
    wfTableWrap.appendChild(wfTable);
    wfCard.appendChild(wfTableWrap);
    root.appendChild(wfCard);

    // 4. 4-Stat Ứng tiền Section (Booking Advance + Staff Advance + Approve + Settle)
    const advCard = el(doc, 'section', 'ops-card ops-payhub-section');
    advCard.setAttribute('data-advance-section', 'true');
    advCard.appendChild(el(doc, 'h2', 'ops-section-title', 'Quản lý Ứng tiền (Booking & Nhân sự · Không trùng chi phí)'));

    const advStats = el(doc, 'div', 'ops-fin-kpi-4 ops-payhub-adv-stats');
    [
      { key: 'pendingApprovalCount', label: 'Chờ duyệt', val: `${hubData.advanceSummary.pendingApprovalCount} phiếu`, warn: hubData.advanceSummary.pendingApprovalCount > 0 },
      { key: 'activeAdvanceTotalVnd', label: 'Đang ứng (chưa tất toán)', val: formatVnd(hubData.advanceSummary.activeAdvanceTotalVnd), warn: false },
      { key: 'overdueAdvanceCount', label: 'Quá hạn hoàn ứng', val: `${hubData.advanceSummary.overdueAdvanceCount} khoản`, warn: hubData.advanceSummary.overdueAdvanceCount > 0 },
      { key: 'settledTotalVnd', label: 'Đã tất toán', val: formatVnd(hubData.advanceSummary.settledTotalVnd), warn: false }
    ].forEach((st) => {
      const box = el(doc, 'div', `ops-fin-stat-card${st.warn ? ' is-warn' : ''}`);
      box.setAttribute('data-advance-stat', st.key);
      box.append(
        el(doc, 'div', 'ops-fin-stat-lbl', st.label),
        el(doc, 'div', 'ops-fin-stat-val', st.val)
      );
      advStats.appendChild(box);
    });
    advCard.appendChild(advStats);

    const advTableWrap = el(doc, 'div', 'ops-fin-table-wrap');
    const advTable = el(doc, 'table', 'ops-fin-table');
    advTable.setAttribute('data-advance-table', 'true');
    const advThead = doc.createElement('thead');
    const advHr = doc.createElement('tr');
    ['Mã ứng', 'Loại ứng', 'Đơn / Nhân sự', 'Số tiền', 'Hạn hoàn ứng', 'Trạng thái', 'Thao tác'].forEach((h) => {
      advHr.appendChild(el(doc, 'th', '', h));
    });
    advThead.appendChild(advHr);
    advTable.appendChild(advThead);

    const advTbody = doc.createElement('tbody');
    if (!hubData.advances.length) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', 'ops-fin-empty', loading ? 'Đang tải danh sách ứng tiền...' : 'Chưa có đề nghị ứng tiền nào.');
      td.colSpan = 7;
      tr.appendChild(td);
      advTbody.appendChild(tr);
    } else {
      for (const adv of hubData.advances) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-advance-row', adv.advanceId);
        tr.appendChild(el(doc, 'td', '', adv.advanceId));
        tr.appendChild(el(doc, 'td', '', adv.advanceType === 'staff_advance' ? 'Ứng nhân sự' : 'Ứng booking'));
        tr.appendChild(el(doc, 'td', '', adv.orderCode || adv.staffName || adv.staffId || '—'));
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(adv.amountVnd)));
        tr.appendChild(el(doc, 'td', '', adv.dueDate || '—'));

        const stLabel = adv.status === 'settled'
          ? 'Đã tất toán'
          : (adv.status === 'approved'
              ? (adv.isOverdue ? 'Đang ứng (Quá hạn)' : 'Đã duyệt · Đang ứng')
              : (adv.status === 'rejected' ? 'Từ chối' : 'Chờ duyệt'));
        const stTone = adv.status === 'settled'
          ? 'is-green'
          : (adv.status === 'rejected' || adv.isOverdue ? 'is-red' : (adv.status === 'approved' ? 'is-blue' : 'is-amber'));
        const stTd = el(doc, 'td', '');
        stTd.appendChild(el(doc, 'span', `ops-fin-badge ${stTone}`, stLabel));
        tr.appendChild(stTd);

        const actTd = el(doc, 'td', '');
        if (adv.status === 'pending_approval' && effectiveCanApproveAdvance()) {
          const apprBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Duyệt ứng');
          apprBtn.type = 'button';
          apprBtn.setAttribute('data-action', 'approve-advance');
          apprBtn.addEventListener('click', async () => {
            apprBtn.disabled = true;
            try {
              await ctx.client.approveAdvanceRequest({ advanceId: adv.advanceId, decision: 'approve' });
              toast(`Đã duyệt khoản ứng ${adv.advanceId}.`, 'success');
              await loadHubData();
            } catch (err) {
              toast(err?.message || 'Duyệt ứng tiền thất bại.', 'error');
              apprBtn.disabled = false;
            }
          });
          actTd.appendChild(apprBtn);
        } else if (adv.status === 'approved' && effectiveCanMutate()) {
          const settleBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Tất toán');
          settleBtn.type = 'button';
          settleBtn.setAttribute('data-action', 'settle-advance');
          settleBtn.addEventListener('click', () => openSettleAdvanceModal(adv));
          actTd.appendChild(settleBtn);
        } else {
          actTd.appendChild(el(doc, 'span', 'ops-comm-muted', adv.status === 'pending_approval' ? 'Chờ NV005 / Founder' : '—'));
        }
        tr.appendChild(actTd);
        advTbody.appendChild(tr);
      }
    }
    advTable.appendChild(advTbody);
    advTableWrap.appendChild(advTable);
    advCard.appendChild(advTableWrap);
    root.appendChild(advCard);
  }

  render();
  await loadHubData();

  return () => {
    destroyed = true;
    closeModal();
    host.innerHTML = '';
  };
}

export const renderOpsPaymentHubView = mountOpsPaymentHubView;
