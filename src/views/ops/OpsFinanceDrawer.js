/**
 * Times Travel CTV v6.8.2 — Finance Drawer / Popover Sheet (src/views/ops/OpsFinanceDrawer.js)
 * Matches approved Image 07 (1:1):
 *  - Header: "Tai chinh · <Ma noi bo>" + locked badge when isLocked === true
 *  - 5 exact rows: Tong phai thu, Thuc thu, Con phai thu, Tong phai chi, Thuc chi
 *  - 2 standard blocks: PHIEU THU (Lap them phieu thu / Xuat phieu thu) & PHIEU CHI (+ Lap phieu chi / Xuat phieu chi)
 *  - Additional "+ Phieu dieu chinh / dao (ADJ)" block for Accountant roles
 *  - Mandatory note: "Xuat phieu khong thuc hien thu/chi tien."
 *  - Locked orders: all create/edit buttons disabled; 100% read-only PDF export remains enabled
 *  - Zero Emoji Unicode, Zero external CDN
 */
import { exportOpsVoucherPdf } from './OpsVoucherPdf.js';

const FINANCE_EDITOR_ROLES = new Set([
  'super_admin',
  'founder',
  'director',
  'agm',
  'accountant',
  'ops_accountant',
  'manager',
  'ops_manager'
]);

const ADJ_IMPACT_OPTIONS = Object.freeze([
  { value: 'CASH_ONLY', label: 'Chỉ điều chỉnh quỹ / tiền mặt (CASH_ONLY)' },
  { value: 'REVENUE_ADJUST', label: 'Điều chỉnh doanh thu (REVENUE_ADJUST)' },
  { value: 'COST_ADJUST', label: 'Điều chỉnh giá vốn / chi phí (COST_ADJUST)' }
]);

const IMPACT_SHORT_LABELS = Object.freeze({
  CASH_ONLY: 'Quỹ tiền',
  REVENUE_ADJUST: 'Doanh thu',
  COST_ADJUST: 'Giá vốn'
});

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function parseMoneyInput(raw, { allowNegative = false } = {}) {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, '').replace(/\./g, '').replace(/,/g, '');
  if (!cleaned) return NaN;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return NaN;
  if (!allowNegative && n < 0) return NaN;
  return Math.round(n);
}

function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDate(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return String(raw || '');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function canActorCreateVoucher(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (
    actor.isSuperAdmin === true
    || actor.isAccountant === true
    || actor.isManager === true
    || actor.canManageFinance === true
    || actor.canCreateVoucher === true
  ) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return FINANCE_EDITOR_ROLES.has(role);
}

function canActorCreateAdjustment(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isAccountant === true || actor.isManager === true || actor.canManageFinance === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'director', 'agm', 'accountant', 'ops_accountant', 'manager', 'ops_manager'].includes(role);
}

function normalizeVoucherType(v) {
  const u = String(v?.voucherType || v?.type || 'PT').trim().toUpperCase();
  if (u === 'PC' || u === 'PAYMENT') return 'PC';
  if (u === 'ADJ' || u === 'ADJUSTMENT') return 'ADJ';
  return 'PT';
}

function getConfiguredBankAccounts(ctx) {
  const cfg = ctx?.bootstrap?.config?.financeLiveConfig || {};
  const list = Array.isArray(cfg.bankAccounts) ? cfg.bankAccounts : [];
  const options = [];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      const s = item.trim();
      if (s) options.push({ value: s, label: s });
    } else if (typeof item === 'object') {
      const label = [item.bankName || item.name, item.accountNumber || item.accountNo || item.number, item.accountHolder || item.accountName]
        .filter(Boolean)
        .join(' · ')
        .trim();
      const val = String(item.id || item.accountNumber || item.accountNo || label).trim();
      if (val) options.push({ value: val, label: label || val });
    }
  }
  return options;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

/**
 * Open the Phase 2 Finance Drawer (Image 07) for an order.
 * @param {object} orderSummary
 * @param {object} ctx OpsWorkspace ctx ({ client, actor, bootstrap, doc, onToast })
 * @param {HTMLElement|null} rootElOverride Optional mount element
 */
export function openOpsFinanceDrawer(orderSummary, ctx = {}, rootElOverride = null) {
  const doc = ctx.doc || globalThis.document;
  if (!doc || !doc.body) {
    throw new Error('OPS_FINANCE_DRAWER_DOM_REQUIRED');
  }

  const rootEl = rootElOverride || doc.getElementById('tt-ops-root') || doc.body;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};

  const existing = rootEl.querySelector('.ops-finance-modal-backdrop');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  let closed = false;
  let stateOrder = orderSummary && typeof orderSummary === 'object' ? { ...orderSummary } : {};
  const orderCode = String(stateOrder.orderCode || '').trim();
  let vouchers = [];
  let loading = true;
  let loadError = '';
  let activeForm = null; // null | 'PT' | 'PC' | 'ADJ'
  let busy = false;

  const canCreate = canActorCreateVoucher(ctx.actor);
  const canAdjust = canActorCreateAdjustment(ctx.actor);

  const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-finance-modal-backdrop');
  backdrop.setAttribute('data-order-code', orderCode);

  const modal = el(doc, 'div', 'ops-modal ops-fin-drawer');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', `Tài chính ${orderCode || 'đơn hàng'}`);

  function closeDrawer() {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape') closeDrawer();
  }
  doc.addEventListener('keydown', onKeyDown);

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeDrawer();
  });

  // 1. Header
  const head = el(doc, 'div', 'ops-modal-head');
  const titleWrap = el(doc, 'div', 'ops-fin-drawer-title-wrap');
  titleWrap.style.display = 'flex';
  titleWrap.style.alignItems = 'center';
  titleWrap.style.flexWrap = 'wrap';
  titleWrap.style.gap = '8px';

  const title = el(doc, 'h3', 'ops-modal-title', `Tài chính \u00b7 ${orderCode || 'CHƯA CÓ MÃ'}`);
  const lockPill = el(doc, 'span', 'ops-lock-badge', 'Đã khóa');
  lockPill.hidden = stateOrder.isLocked !== true;
  titleWrap.append(title, lockPill);

  const closeBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.addEventListener('click', closeDrawer);
  head.append(titleWrap, closeBtn);

  // 2. Dynamic body slot
  const bodySlot = el(doc, 'div', 'ops-fin-drawer-body');
  bodySlot.style.display = 'flex';
  bodySlot.style.flexDirection = 'column';
  bodySlot.style.gap = '12px';

  // 3. Mandatory footer note (exact wording from Image 07)
  const mandatoryNote = el(doc, 'p', 'ops-help ops-fin-readonly-note', 'Xuất phiếu không thực hiện thu/chi tiền.');
  mandatoryNote.style.marginTop = '2px';

  const footerRow = el(doc, 'div', 'ops-fin-drawer-footer');
  footerRow.style.display = 'flex';
  footerRow.style.justifyContent = 'flex-end';
  footerRow.style.gap = '8px';
  const doneBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Đóng');
  doneBtn.type = 'button';
  doneBtn.addEventListener('click', closeDrawer);
  footerRow.appendChild(doneBtn);

  modal.append(head, bodySlot, mandatoryNote, footerRow);
  backdrop.appendChild(modal);
  rootEl.appendChild(backdrop);

  function getOrderTotals() {
    const totalReceivable = Math.max(0, Math.round(Number(stateOrder.totalReceivable) || 0));
    const actualReceived = Math.max(0, Math.round(Number(stateOrder.actualReceived) || 0));
    const remainingReceivable = stateOrder.remainingReceivable !== undefined
      ? Math.max(0, Math.round(Number(stateOrder.remainingReceivable) || 0))
      : Math.max(0, totalReceivable - actualReceived);
    const totalPayable = Math.max(0, Math.round(Number(stateOrder.totalPayable ?? stateOrder.totalNet) || 0));
    const actualPaid = Math.max(0, Math.round(Number(stateOrder.actualPaid) || 0));
    const isLocked = stateOrder.isLocked === true;
    return { totalReceivable, actualReceived, remainingReceivable, totalPayable, actualPaid, isLocked };
  }

  async function handleExportPdf(voucher) {
    if (!voucher || !voucher.voucherNo || busy) return;
    if (!ctx.client || typeof ctx.client.getVoucherPdfData !== 'function') {
      toast('Chưa kết nối API xuất phiếu.', 'error');
      return;
    }
    busy = true;
    renderBody();
    try {
      // Strictly 100% read-only call — never modifies actualReceived or actualPaid
      const pdfRes = await ctx.client.getVoucherPdfData(voucher.voucherNo);
      const brandConfig = pdfRes?.brandConfig
        || ctx.bootstrap?.config?.financeLiveConfig?.brandConfig
        || ctx.bootstrap?.config?.brandConfig
        || {};
      const payload = {
        voucher: pdfRes?.voucher || pdfRes?.data || voucher,
        order: pdfRes?.order || stateOrder,
        companyProfile: pdfRes?.companyProfile || null,
        dataEnv: pdfRes?.dataEnv || ctx.bootstrap?.config?.activeDataEnv || ''
      };
      exportOpsVoucherPdf(payload, { brandConfig, doc });
      toast(`Đã mở bản in phiếu ${voucher.voucherNo} (chỉ đọc).`, 'success');
    } catch (err) {
      toast(`Không thể xuất phiếu ${voucher.voucherNo}: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
      if (!closed) renderBody();
    }
  }

  function makeLinkButton(label, { disabled = false, tone = 'blue', onClick = null } = {}) {
    const btn = el(doc, 'button', `ops-fin-link-btn is-${tone}`, label);
    btn.type = 'button';
    btn.disabled = disabled || busy;
    btn.style.border = '0';
    btn.style.background = 'transparent';
    btn.style.padding = '3px 0';
    btn.style.fontSize = '13.5px';
    btn.style.fontWeight = '700';
    btn.style.color = tone === 'brand'
      ? 'var(--ops-brand, #A3164B)'
      : (tone === 'amber' ? 'var(--ops-amber-ink, #B45309)' : 'var(--ops-blue, #1D4ED8)');
    btn.style.textAlign = 'left';
    if (typeof onClick === 'function') btn.addEventListener('click', onClick);
    return btn;
  }

  function buildVoucherCompactList(list, isAdj = false) {
    if (!list.length) return null;
    const ul = el(doc, 'div', 'ops-fin-voucher-list');
    ul.style.display = 'flex';
    ul.style.flexDirection = 'column';
    ul.style.gap = '6px';
    ul.style.marginTop = '4px';

    for (const v of list) {
      const row = el(doc, 'div', 'ops-fin-voucher-item');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';
      row.style.padding = '7px 10px';
      row.style.borderRadius = '9px';
      row.style.background = 'var(--ops-input, #F3F4F6)';
      row.style.fontSize = '12.5px';

      const left = el(doc, 'div', 'ops-fin-voucher-meta');
      left.style.minWidth = '0';
      left.style.flex = '1';

      const line1 = el(doc, 'div', '');
      line1.style.display = 'flex';
      line1.style.alignItems = 'center';
      line1.style.flexWrap = 'wrap';
      line1.style.gap = '6px';

      const noSpan = el(doc, 'strong', '', v.voucherNo || '—');
      const amtVal = isAdj ? (v.signedAmount ?? v.amount) : v.amount;
      const amtSpan = el(doc, 'span', '', formatVnd(amtVal, { showPlus: isAdj }));
      amtSpan.style.fontWeight = '800';
      amtSpan.style.color = isAdj ? 'var(--ops-amber-ink, #B45309)' : 'var(--ops-ink, #111827)';
      line1.append(noSpan, amtSpan);

      if (isAdj && v.accountingImpact) {
        const impBadge = el(doc, 'span', 'ops-status-badge ops-status-waiting_supplier', IMPACT_SHORT_LABELS[v.accountingImpact] || v.accountingImpact);
        line1.appendChild(impBadge);
      }

      const subParts = [];
      if (v.voucherDate || v.createdAt) subParts.push(formatShortDate(v.voucherDate || v.createdAt));
      const partyLabel = v.partyName || v.counterpartyName || v.payerName || v.receiverName || '';
      if (partyLabel) subParts.push(partyLabel);
      if (v.reason) subParts.push(v.reason);
      const line2 = el(doc, 'div', 'ops-help', subParts.join(' \u00b7 ') || 'Chứng từ đã lưu');
      line2.style.overflow = 'hidden';
      line2.style.textOverflow = 'ellipsis';
      line2.style.whiteSpace = 'nowrap';

      left.append(line1, line2);

      const exportOneBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xuất PDF');
      exportOneBtn.type = 'button';
      exportOneBtn.disabled = busy;
      exportOneBtn.addEventListener('click', () => handleExportPdf(v));

      row.append(left, exportOneBtn);
      ul.appendChild(row);
    }

    return ul;
  }

  function buildCreateVoucherForm(mode) {
    const totals = getOrderTotals();
    const panel = el(doc, 'form', 'ops-inline-panel ops-fin-voucher-form');
    panel.setAttribute('data-voucher-form', mode);

    const headBar = el(doc, 'div', 'ops-inline-panel-head');
    const headingText = mode === 'PT'
      ? 'Lập Phiếu thu (PT)'
      : (mode === 'PC' ? 'Lập Phiếu chi (PC)' : 'Lập Phiếu điều chỉnh / đảo (ADJ)');
    headBar.appendChild(el(doc, 'span', '', headingText));

    const cancelTop = el(doc, 'button', 'ops-code-edit-btn', 'Hủy');
    cancelTop.type = 'button';
    cancelTop.addEventListener('click', () => {
      activeForm = null;
      renderBody();
    });
    headBar.appendChild(cancelTop);
    panel.appendChild(headBar);

    const gridTop = el(doc, 'div', 'ops-grid-2');

    // Amount
    const fAmount = el(doc, 'label', 'ops-field');
    fAmount.appendChild(el(doc, 'span', 'ops-label', mode === 'ADJ' ? 'Số tiền có dấu (VND) *' : 'Số tiền (VND) *'));
    const amountInput = doc.createElement('input');
    amountInput.type = 'text';
    amountInput.className = 'ops-input';
    amountInput.inputMode = mode === 'ADJ' ? 'text' : 'numeric';
    amountInput.placeholder = mode === 'ADJ' ? 'VD: -500000 hoặc 500000' : 'VD: 5000000';
    if (mode === 'PT' && totals.remainingReceivable > 0) {
      amountInput.value = String(totals.remainingReceivable);
    } else if (mode === 'PC' && totals.totalPayable > totals.actualPaid) {
      amountInput.value = String(totals.totalPayable - totals.actualPaid);
    }
    fAmount.appendChild(amountInput);

    // Date
    const fDate = el(doc, 'label', 'ops-field');
    fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày lập phiếu'));
    const dateInput = doc.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'ops-input';
    dateInput.value = todayIso();
    fDate.appendChild(dateInput);

    gridTop.append(fAmount, fDate);
    panel.appendChild(gridTop);

    // Counterparty
    const fParty = el(doc, 'label', 'ops-field');
    fParty.appendChild(el(
      doc,
      'span',
      'ops-label',
      mode === 'PT' ? 'Người nộp tiền *' : (mode === 'PC' ? 'Người nhận tiền / NCC *' : 'Đối tượng liên quan *')
    ));
    const partyInput = doc.createElement('input');
    partyInput.type = 'text';
    partyInput.className = 'ops-input';
    partyInput.value = mode === 'PT'
      ? String(stateOrder.guestRepName || '')
      : (mode === 'PC' ? String(stateOrder.primaryServiceName || '') : String(stateOrder.guestRepName || ''));
    partyInput.placeholder = mode === 'PT' ? 'Họ tên khách hàng / người thanh toán' : 'Tên khách sạn / nhà cung cấp';
    fParty.appendChild(partyInput);
    panel.appendChild(fParty);

    let impactSelect = null;
    let refInput = null;
    let methodSelect = null;
    let accountSelect = null;

    if (mode === 'ADJ') {
      const fImpact = el(doc, 'label', 'ops-field');
      fImpact.appendChild(el(doc, 'span', 'ops-label', 'Tác động sổ kế toán *'));
      impactSelect = doc.createElement('select');
      impactSelect.className = 'ops-select';
      for (const opt of ADJ_IMPACT_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        impactSelect.appendChild(o);
      }
      fImpact.appendChild(impactSelect);

      const fRef = el(doc, 'label', 'ops-field');
      fRef.appendChild(el(doc, 'span', 'ops-label', 'Số phiếu gốc tham chiếu (tùy chọn)'));
      refInput = doc.createElement('input');
      refInput.type = 'text';
      refInput.className = 'ops-input';
      refInput.placeholder = 'VD: PT00012 hoặc PC00005';
      fRef.appendChild(refInput);

      panel.append(fImpact, fRef);
    } else {
      const gridPay = el(doc, 'div', 'ops-grid-2');

      const fMethod = el(doc, 'label', 'ops-field');
      fMethod.appendChild(el(doc, 'span', 'ops-label', 'Hình thức'));
      methodSelect = doc.createElement('select');
      methodSelect.className = 'ops-select';
      for (const mOpt of [
        { value: 'bank_transfer', label: 'Chuyển khoản ngân hàng' },
        { value: 'cash', label: 'Tiền mặt tại quỹ' }
      ]) {
        const o = doc.createElement('option');
        o.value = mOpt.value;
        o.textContent = mOpt.label;
        methodSelect.appendChild(o);
      }
      fMethod.appendChild(methodSelect);

      const fAcc = el(doc, 'label', 'ops-field');
      fAcc.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản / Quỹ'));
      accountSelect = doc.createElement('select');
      accountSelect.className = 'ops-select';
      const defaultOpt = doc.createElement('option');
      defaultOpt.value = '';
      defaultOpt.textContent = 'Quỹ mặc định Times Travel';
      accountSelect.appendChild(defaultOpt);
      for (const acc of getConfiguredBankAccounts(ctx)) {
        const o = doc.createElement('option');
        o.value = acc.value;
        o.textContent = acc.label;
        accountSelect.appendChild(o);
      }
      fAcc.appendChild(accountSelect);

      gridPay.append(fMethod, fAcc);
      panel.appendChild(gridPay);
    }

    // Reason
    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', mode === 'ADJ' ? 'Lý do điều chỉnh / đảo *' : 'Lý do thu / chi *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 2;
    reasonInput.style.minHeight = '58px';
    reasonInput.value = mode === 'PT'
      ? `Thu tiền booking đơn ${orderCode}`
      : (mode === 'PC' ? `Thanh toán nhà cung cấp đơn ${orderCode}` : '');
    reasonInput.placeholder = mode === 'ADJ'
      ? 'Ghi rõ nguyên nhân điều chỉnh hoặc đảo chứng từ...'
      : 'Nội dung thu / chi...';
    fReason.appendChild(reasonInput);
    panel.appendChild(fReason);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    panel.appendChild(errBox);

    const submitRow = el(doc, 'div', '');
    submitRow.style.display = 'flex';
    submitRow.style.justifyContent = 'flex-end';
    submitRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      activeForm = null;
      renderBody();
    });

    const saveBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', mode === 'ADJ' ? 'Lưu phiếu điều chỉnh' : `Lưu ${mode === 'PT' ? 'phiếu thu' : 'phiếu chi'}`);
    saveBtn.type = 'submit';
    saveBtn.disabled = busy;
    submitRow.append(cancelBtn, saveBtn);
    panel.appendChild(submitRow);

    panel.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy) return;
      errBox.hidden = true;

      const amount = parseMoneyInput(amountInput.value, { allowNegative: mode === 'ADJ' });
      const counterpartyName = partyInput.value.trim();
      const reason = reasonInput.value.trim();
      const voucherDate = dateInput.value || todayIso();

      if (!Number.isFinite(amount) || amount === 0 || (mode !== 'ADJ' && amount < 0)) {
        errBox.textContent = mode === 'ADJ'
          ? 'Vui lòng nhập số tiền điều chỉnh hợp lệ (khác 0).'
          : 'Vui lòng nhập số tiền dương hợp lệ.';
        errBox.hidden = false;
        return;
      }
      if (!counterpartyName) {
        errBox.textContent = 'Vui lòng nhập tên người nộp / người nhận.';
        errBox.hidden = false;
        return;
      }
      if (!reason || (mode === 'ADJ' && reason.length < 3)) {
        errBox.textContent = mode === 'ADJ'
          ? 'Vui lòng nhập lý do điều chỉnh (tối thiểu 3 ký tự).'
          : 'Vui lòng nhập lý do chứng từ.';
        errBox.hidden = false;
        return;
      }

      busy = true;
      saveBtn.disabled = true;
      try {
        if (mode === 'ADJ') {
          await ctx.client.createAdjustmentVoucher({
            orderCode,
            accountingImpact: impactSelect.value,
            signedAmount: amount,
            refVoucherNo: refInput.value.trim(),
            voucherDate,
            partyName: counterpartyName,
            counterpartyName,
            reason
          });
          toast(`Đã lập phiếu điều chỉnh (ADJ) cho đơn ${orderCode}.`, 'success');
        } else {
          await ctx.client.createVoucher({
            orderCode,
            voucherType: mode,
            amount,
            voucherDate,
            partyName: counterpartyName,
            payerName: mode === 'PT' ? counterpartyName : '',
            receiverName: mode === 'PC' ? counterpartyName : '',
            counterpartyName,
            paymentMethod: methodSelect.value,
            bankAccount: accountSelect.value,
            reason
          });
          toast(`Đã lập ${mode === 'PT' ? 'Phiếu thu' : 'Phiếu chi'} cho đơn ${orderCode}.`, 'success');
        }
        activeForm = null;
        await loadVouchers();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu phiếu. Vui lòng thử lại.';
        errBox.hidden = false;
      } finally {
        busy = false;
        if (!closed) renderBody();
      }
    });

    return panel;
  }

  function renderBody() {
    if (closed) return;
    bodySlot.innerHTML = '';

    const totals = getOrderTotals();
    lockPill.hidden = !totals.isLocked;

    if (totals.isLocked) {
      const lockBanner = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        'Đơn đã khóa bởi Kế toán — chế độ chỉ đọc. Bạn vẫn có thể xem và xuất PDF các phiếu đã lập.'
      );
      lockBanner.style.marginBottom = '0';
      bodySlot.appendChild(lockBanner);
    }

    // 5 exact finance rows matching Image 07
    const rowsWrap = el(doc, 'div', 'ops-fin-rows');
    const summaryRows = [
      { label: 'Tổng phải thu', value: formatVnd(totals.totalReceivable), isDue: false },
      { label: 'Thực thu', value: formatVnd(totals.actualReceived), isDue: false },
      { label: 'Còn phải thu', value: formatVnd(totals.remainingReceivable), isDue: totals.remainingReceivable > 0 },
      { label: 'Tổng phải chi', value: formatVnd(totals.totalPayable), isDue: false },
      { label: 'Thực chi', value: formatVnd(totals.actualPaid), isDue: false }
    ];
    for (const r of summaryRows) {
      const row = el(doc, 'div', 'ops-fin-row');
      row.appendChild(el(doc, 'span', 'ops-fin-row-lbl', r.label));
      row.appendChild(el(doc, 'span', `ops-fin-row-val${r.isDue ? ' is-due' : ''}`, r.value));
      rowsWrap.appendChild(row);
    }
    bodySlot.appendChild(rowsWrap);

    if (loading) {
      const loadBox = el(doc, 'div', 'ops-help', 'Đang tải danh sách phiếu thu / phiếu chi...');
      bodySlot.appendChild(loadBox);
      return;
    }

    if (loadError) {
      const errAlert = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải danh sách phiếu: ${loadError}`);
      errAlert.style.marginBottom = '0';
      const retryBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Thử tải lại');
      retryBtn.type = 'button';
      retryBtn.style.alignSelf = 'flex-start';
      retryBtn.addEventListener('click', () => loadVouchers());
      errAlert.appendChild(retryBtn);
      bodySlot.appendChild(errAlert);
    }

    const ptList = vouchers.filter((v) => normalizeVoucherType(v) === 'PT');
    const pcList = vouchers.filter((v) => normalizeVoucherType(v) === 'PC');
    const adjList = vouchers.filter((v) => normalizeVoucherType(v) === 'ADJ');

    // Block 1: PHIẾU THU (strictly matching Image 07)
    const ptSec = el(doc, 'section', 'ops-fin-section');
    ptSec.setAttribute('data-voucher-section', 'PT');
    const ptStatusText = ptList.length > 0 ? 'Đã có' : 'Chưa có';
    ptSec.appendChild(el(doc, 'div', 'ops-fin-section-title', `PHIẾU THU \u00b7 ${ptStatusText}`));

    const ptActions = el(doc, 'div', 'ops-fin-voucher-actions');
    ptActions.style.display = 'flex';
    ptActions.style.alignItems = 'center';
    ptActions.style.justifyContent = 'space-between';
    ptActions.style.flexWrap = 'wrap';
    ptActions.style.gap = '10px';

    if (canCreate) {
      const addPtLabel = ptList.length > 0 ? 'Lập thêm phiếu thu' : '+ Lập phiếu thu';
      const addPtBtn = makeLinkButton(addPtLabel, {
        disabled: totals.isLocked,
        tone: 'blue',
        onClick: () => {
          if (totals.isLocked) return;
          activeForm = activeForm === 'PT' ? null : 'PT';
          renderBody();
        }
      });
      addPtBtn.setAttribute('data-action', 'create-pt');
      ptActions.appendChild(addPtBtn);
    }

    if (ptList.length > 0) {
      const exportPtBtn = makeLinkButton('Xuất phiếu thu', {
        disabled: false,
        tone: 'blue',
        onClick: () => handleExportPdf(ptList[0])
      });
      exportPtBtn.setAttribute('data-action', 'export-pt');
      ptActions.appendChild(exportPtBtn);
    } else if (!canCreate) {
      ptActions.appendChild(el(doc, 'span', 'ops-help', 'Chưa có phiếu thu nào.'));
    }

    ptSec.appendChild(ptActions);
    const ptListEl = buildVoucherCompactList(ptList, false);
    if (ptListEl) ptSec.appendChild(ptListEl);
    if (activeForm === 'PT' && canCreate && !totals.isLocked) {
      ptSec.appendChild(buildCreateVoucherForm('PT'));
    }
    bodySlot.appendChild(ptSec);

    // Block 2: PHIẾU CHI (strictly matching Image 07)
    const pcSec = el(doc, 'section', 'ops-fin-section');
    pcSec.setAttribute('data-voucher-section', 'PC');
    const pcStatusText = pcList.length > 0 ? 'Đã có' : 'Chưa có';
    pcSec.appendChild(el(doc, 'div', 'ops-fin-section-title', `PHIẾU CHI \u00b7 ${pcStatusText}`));

    const pcActions = el(doc, 'div', 'ops-fin-voucher-actions');
    pcActions.style.display = 'flex';
    pcActions.style.alignItems = 'center';
    pcActions.style.justifyContent = 'space-between';
    pcActions.style.flexWrap = 'wrap';
    pcActions.style.gap = '10px';

    if (canCreate) {
      const addPcLabel = pcList.length > 0 ? 'Lập thêm phiếu chi' : '+ Lập phiếu chi';
      const addPcBtn = makeLinkButton(addPcLabel, {
        disabled: totals.isLocked,
        tone: 'blue',
        onClick: () => {
          if (totals.isLocked) return;
          activeForm = activeForm === 'PC' ? null : 'PC';
          renderBody();
        }
      });
      addPcBtn.setAttribute('data-action', 'create-pc');
      pcActions.appendChild(addPcBtn);
    }

    if (pcList.length > 0) {
      const exportPcBtn = makeLinkButton('Xuất phiếu chi', {
        disabled: false,
        tone: 'blue',
        onClick: () => handleExportPdf(pcList[0])
      });
      exportPcBtn.setAttribute('data-action', 'export-pc');
      pcActions.appendChild(exportPcBtn);
    } else if (!canCreate) {
      pcActions.appendChild(el(doc, 'span', 'ops-help', 'Chưa có phiếu chi nào.'));
    }

    pcSec.appendChild(pcActions);
    const pcListEl = buildVoucherCompactList(pcList, false);
    if (pcListEl) pcSec.appendChild(pcListEl);
    if (activeForm === 'PC' && canCreate && !totals.isLocked) {
      pcSec.appendChild(buildCreateVoucherForm('PC'));
    }
    bodySlot.appendChild(pcSec);

    // Block 3: PHIẾU ĐIỀU CHỈNH / ĐẢO (ADJ) — for Accountant or when ADJ exists
    if (canAdjust || adjList.length > 0) {
      const adjSec = el(doc, 'section', 'ops-fin-section');
      adjSec.setAttribute('data-voucher-section', 'ADJ');
      const adjStatus = adjList.length > 0 ? `Đã có (${adjList.length})` : 'Chưa có';
      adjSec.appendChild(el(doc, 'div', 'ops-fin-section-title', `PHIẾU ĐIỀU CHỈNH / ĐẢO (ADJ) \u00b7 ${adjStatus}`));

      if (canAdjust) {
        const adjActions = el(doc, 'div', 'ops-fin-voucher-actions');
        adjActions.style.display = 'flex';
        adjActions.style.alignItems = 'center';
        adjActions.style.justifyContent = 'space-between';
        adjActions.style.flexWrap = 'wrap';
        adjActions.style.gap = '10px';

        const addAdjBtn = makeLinkButton('+ Phiếu điều chỉnh / đảo (ADJ)', {
          disabled: totals.isLocked,
          tone: 'brand',
          onClick: () => {
            if (totals.isLocked) return;
            activeForm = activeForm === 'ADJ' ? null : 'ADJ';
            renderBody();
          }
        });
        addAdjBtn.setAttribute('data-action', 'create-adj');
        adjActions.appendChild(addAdjBtn);
        adjSec.appendChild(adjActions);
      }

      const adjListEl = buildVoucherCompactList(adjList, true);
      if (adjListEl) adjSec.appendChild(adjListEl);
      if (activeForm === 'ADJ' && canAdjust && !totals.isLocked) {
        adjSec.appendChild(buildCreateVoucherForm('ADJ'));
      }
      bodySlot.appendChild(adjSec);
    }
  }

  async function loadVouchers() {
    if (!orderCode || !ctx.client || typeof ctx.client.listVouchers !== 'function') {
      loading = false;
      vouchers = [];
      renderBody();
      return;
    }
    loading = true;
    loadError = '';
    renderBody();
    try {
      const res = await ctx.client.listVouchers({ orderCode });
      if (closed) return;
      const list = Array.isArray(res?.vouchers)
        ? res.vouchers
        : (Array.isArray(res?.items) ? res.items : []);
      vouchers = list;
      if (res?.order && typeof res.order === 'object') {
        stateOrder = { ...stateOrder, ...res.order };
      } else if (res?.orderSummary && typeof res.orderSummary === 'object') {
        stateOrder = { ...stateOrder, ...res.orderSummary };
      }
    } catch (err) {
      if (closed) return;
      loadError = err?.message || 'Lỗi kết nối máy chủ';
      vouchers = [];
    } finally {
      loading = false;
      if (!closed) renderBody();
    }
  }

  renderBody();
  loadVouchers();

  return {
    close: closeDrawer,
    destroy: closeDrawer,
    refresh: loadVouchers
  };
}
