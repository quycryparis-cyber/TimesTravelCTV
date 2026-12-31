/**
 * Times Travel CTV v6.8.5 — Finance Drawer / Popover Sheet (src/views/ops/OpsFinanceDrawer.js)
 *  - Header: "Tai chinh · <Ma noi bo>" + locked badge when isLocked === true
 *  - RBAC hard-lock:
 *      * Sales (!canSeeActualPaid): shows ONLY Tong phai thu, Thuc thu, Con phai thu, Tong phai chi,
 *        Loi nhuan don ("Cho NET" if missing NET) — NEVER renders Thuc chi or PC/CQ vouchers.
 *      * Non-Accountant (!canMutateFinanceVouchers — incl. Founder default): strictly read-only,
 *        locks/hides create & adjust voucher buttons with explicit read-only banner.
 *  - Mandatory note: "Xuất phiếu không thực hiện thu/chi tiền."
 *  - Locked orders: all create/edit buttons disabled; 100% read-only PDF export remains enabled
 *  - Zero Emoji Unicode, Zero external CDN
 */
import {
  exportOpsVoucherPdf,
  isVoucherPdfExportable,
  isVerifiedReceiptVoucher,
  UNVERIFIED_RECEIPT_LABEL
} from './OpsVoucherPdf.js';
import { bindVndMoneyInput, parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';

export const DRAWER_REAL_SOURCES_4 = Object.freeze([
  Object.freeze({ value: 'COMPANY_BANK', label: 'TK Công ty', allowQrAndCtv: true }),
  Object.freeze({ value: 'PL_ACCOUNT', label: 'TK PL', allowQrAndCtv: false }),
  Object.freeze({ value: 'NTS_ACCOUNT', label: 'TK NTS', allowQrAndCtv: false }),
  Object.freeze({ value: 'OTHER_SOURCE', label: 'Nguồn khác', allowQrAndCtv: false })
]);

export const DRAWER_OFFSET_SOURCE = Object.freeze({
  value: 'SUPPLIER_FUND_OFFSET',
  label: 'Bù trừ Quỹ/Công nợ NCC (tách riêng 4 nguồn tiền)'
});

export const PAYMENT_DISBURSEMENT_METHODS_UI = Object.freeze([
  Object.freeze({ value: 'DIRECT_4_SOURCES', label: 'Chi trực tiếp (4 nguồn tiền)' }),
  Object.freeze({ value: 'SUPPLIER_FUND', label: 'Trừ Quỹ tiền NCC' }),
  Object.freeze({ value: 'SUPPLIER_VOUCHER', label: 'Dùng Voucher NCC' })
]);

function formatVoucherOptionLabel(v = {}) {
  const code = String(v.voucherCode ?? v.code ?? '').trim();
  const supName = String(v.supplierName || v.supplierTitle || '').trim();
  if (v.displayLabel) return String(v.displayLabel).trim();
  if (code && supName) return `${code} (${supName})`;
  return code || String(v.voucherKey || v.key || v.id || '');
}

export const DRAWER_CATEGORIES_30 = Object.freeze([
  Object.freeze({ id: 'THANH_TOAN_NCC', label: 'Thanh toán NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_TIEN_KHACH', label: 'Hoàn tiền khách', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'LUONG_BAO_HIEM', label: 'Lương & bảo hiểm', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOA_HONG_SALES_CTV', label: 'Hoa hồng Sales/CTV', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUONG_PHUC_LOI', label: 'Thưởng & phúc lợi nhân sự', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'MARKETING', label: 'Marketing', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUE_VAN_PHONG', label: 'Thuê văn phòng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'VAN_PHONG_DICH_VU', label: 'Văn phòng & dịch vụ', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'CONG_TAC_KHAO_SAT', label: 'Công tác & khảo sát', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'TIEP_KHACH_DOI_TAC', label: 'Tiếp khách & đối tác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'PHI_NGAN_HANG', label: 'Phí ngân hàng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUE_NSNN', label: 'Thuế / NSNN', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'MUA_SAM_TAI_SAN', label: 'Mua sắm & tài sản', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'CHI_PHI_KHAC', label: 'Chi phí khác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'COC_TRA_TRUOC_NCC', label: 'Cọc/trả trước NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'TAM_UNG', label: 'Tạm ứng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_UNG', label: 'Hoàn ứng', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'CHUYEN_TIEN_NOI_BO', label: 'Chuyển tiền nội bộ', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'BU_TRU_CONG_NO_QUY', label: 'Bù trừ công nợ/quỹ', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'KHOAN_CHUA_XAC_DINH', label: 'Khoản chưa xác định', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'CONG_NO_GIAM_DOC', label: 'Công nợ Giám đốc', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'QUY_DU_PHONG', label: 'Quỹ dự phòng', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'NAP_QUY_NCC', label: 'Nạp quỹ NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_TIEN_NCC', label: 'Hoàn tiền NCC', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'INCENTIVE_CASHBACK_NCC', label: 'Incentive/Cashback NCC', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'LAI_NGAN_HANG', label: 'Lãi ngân hàng', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'THU_KHAC', label: 'Thu khác', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'NHAN_COC_DOI_TAC_COMMIT', label: 'Nhận cọc đối tác Commit', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'HOAN_COC_DOI_TAC_COMMIT', label: 'Hoàn cọc đối tác Commit', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THANH_TOAN_LOI_NHUAN_DOI_TAC', label: 'Thanh toán lợi nhuận đối tác', directions: Object.freeze(['OUT']) })
]);

export function filterDrawerCategories30ByDirection(direction = 'ALL') {
  const dir = String(direction || 'ALL').trim().toUpperCase();
  if (dir !== 'IN' && dir !== 'OUT') return DRAWER_CATEGORIES_30.slice();
  return DRAWER_CATEGORIES_30.filter((c) => c.directions.includes(dir));
}

const DEFAULT_DRAWER_RESERVE_FUNDS = Object.freeze([
  Object.freeze({ code: 'DP-DULICH', label: 'Du lịch nhân sự' }),
  Object.freeze({ code: 'DP-YEP', label: 'YEP / Tổng kết năm' }),
  Object.freeze({ code: 'DP-THUONG', label: 'Thưởng dự kiến' }),
  Object.freeze({ code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự' }),
  Object.freeze({ code: 'DP-KHAC', label: 'Dự phòng khác' })
]);

export function normalizeDrawerReserveFundsCatalog(rawItems = []) {
  const byCode = new Map();
  for (const def of DEFAULT_DRAWER_RESERVE_FUNDS) {
    byCode.set(def.code, { code: def.code, label: def.label });
  }
  const src = Array.isArray(rawItems) ? rawItems : [];
  for (const it of src) {
    if (!it || typeof it !== 'object') continue;
    const code = String(it.code || it.fundCode || it.reserveFundCode || '').trim().toUpperCase();
    if (!code || !/^DP-[A-Z0-9_-]{2,40}$/.test(code)) continue;
    const label = String(it.label || it.name || byCode.get(code)?.label || code).trim();
    byCode.set(code, { code, label: label || code });
  }
  return Array.from(byCode.values());
}

function getCurrentVnYearMonthDrawer(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnDt = new Date(ms + 7 * 3_600_000);
  return {
    year: vnDt.getUTCFullYear(),
    month: vnDt.getUTCMonth() + 1
  };
}

export async function loadDynamicReserveFundsCatalog(client, { year, month } = {}) {
  const fallback = normalizeDrawerReserveFundsCatalog([]);
  if (!client || typeof client !== 'object') return fallback;
  const vnNow = getCurrentVnYearMonthDrawer();
  const reqYear = Number(year) >= 2026 ? Math.floor(Number(year)) : Math.max(2027, vnNow.year);
  const reqMonth = (Number(month) >= 1 && Number(month) <= 12) ? Math.floor(Number(month)) : vnNow.month;
  try {
    let res = null;
    if (typeof client.getReserveFund2027 === 'function') {
      res = await client.getReserveFund2027({ year: reqYear, month: reqMonth });
    } else if (typeof client.listReserveFunds === 'function') {
      res = await client.listReserveFunds({ year: reqYear, month: reqMonth });
    }
    const items = Array.isArray(res?.summary?.items)
      ? res.summary.items
      : (Array.isArray(res?.items) ? res.items : []);
    return normalizeDrawerReserveFundsCatalog(items);
  } catch (_) {
    return fallback;
  }
}

function populateReserveFundSelect(doc, selectEl, list = DEFAULT_DRAWER_RESERVE_FUNDS) {
  if (!selectEl) return;
  const prev = String(selectEl.value || '').trim().toUpperCase();
  selectEl.innerHTML = '';
  const blank = doc.createElement('option');
  blank.value = '';
  blank.textContent = '-- Chọn Quỹ dự phòng --';
  selectEl.appendChild(blank);
  for (const rf of normalizeDrawerReserveFundsCatalog(list)) {
    const o = doc.createElement('option');
    o.value = rf.code;
    o.textContent = rf.label;
    if (rf.code === prev) o.selected = true;
    selectEl.appendChild(o);
  }
}

const OFFICE_CODE_OPTIONS = Object.freeze([
  { value: 'VPPT', label: 'VPPT' },
  { value: 'VPDN', label: 'VPĐN' },
  { value: 'VPHN', label: 'VPHN' },
  { value: 'HQ', label: 'Trụ sở' }
]);

function populateSourceSelectWithSeparation(doc, selectEl, { qrOrCtvOnly = false } = {}) {
  selectEl.innerHTML = '';
  if (qrOrCtvOnly) {
    const o = doc.createElement('option');
    o.value = 'COMPANY_BANK';
    o.textContent = 'TK Công ty (Bắt buộc cho QR / CTV)';
    selectEl.appendChild(o);
    selectEl.value = 'COMPANY_BANK';
    return;
  }
  const ogReal = doc.createElement('optgroup');
  ogReal.label = '4 nguồn tiền thực';
  for (const ag of DRAWER_REAL_SOURCES_4) {
    const o = doc.createElement('option');
    o.value = ag.value;
    o.textContent = ag.label;
    ogReal.appendChild(o);
  }
  const ogOffset = doc.createElement('optgroup');
  ogOffset.label = 'Tách riêng khỏi 4 nguồn tiền ngân hàng';
  const oOff = doc.createElement('option');
  oOff.value = DRAWER_OFFSET_SOURCE.value;
  oOff.textContent = DRAWER_OFFSET_SOURCE.label;
  ogOffset.appendChild(oOff);
  selectEl.append(ogReal, ogOffset);
}

const BUSINESS_CATEGORY_PT_OPTIONS = Object.freeze([
  { value: 'ORDER_RECEIPT', label: 'Thu tiền booking theo đơn' },
  { value: 'SUPPLIER_REFUND', label: 'NCC hoàn tiền' },
  { value: 'OTHER_INCOME', label: 'Thu khác' }
]);

const BUSINESS_CATEGORY_PC_OPTIONS = Object.freeze([
  { value: 'ORDER_SUPPLIER_PAYMENT', label: 'Trả tiền NCC theo đơn' },
  { value: 'CUSTOMER_REFUND', label: 'Hoàn tiền khách hủy dịch vụ' },
  { value: 'FUND_COMMIT_ADVANCE', label: 'Ứng quỹ / Commit NCC' }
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

const OPEX_GROUP_OPTIONS = Object.freeze([
  { value: 'OPEX_SALARY', label: 'Lương & nhân sự' },
  { value: 'OPEX_OFFICE', label: 'Văn phòng & cố định' },
  { value: 'OPEX_MARKETING', label: 'Marketing & quảng cáo' },
  { value: 'OPEX_OTHER', label: 'Chi phí vận hành khác' }
]);

const OPEX_GROUP_LABEL_MAP = Object.freeze({
  OPEX_SALARY: 'Lương & nhân sự',
  OPEX_OFFICE: 'Văn phòng & cố định',
  OPEX_MARKETING: 'Marketing & quảng cáo',
  OPEX_OTHER: 'Chi phí vận hành khác'
});

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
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

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaReadOnly === true) return false;
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true) return false;
  return actor.canMutateFinanceVouchers === true && actor.isStrictAccountant === true;
}

function canActorSeeActualPaid(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (typeof actor.canSeeActualPaid === 'boolean') return actor.canSeeActualPaid;
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || actor.isManager === true
  ) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'director', 'agm', 'accountant', 'ops_accountant', 'manager', 'ops_manager'].includes(role);
}

function canActorCreateVoucher(actor = {}) {
  return canActorMutateFinanceVouchers(actor);
}

function canActorCreateAdjustment(actor = {}) {
  return canActorMutateFinanceVouchers(actor);
}

function normalizeVoucherType(v) {
  const no = String(v?.voucherNo || '').trim().toUpperCase();
  const u = String(v?.voucherType || v?.type || '').trim().toUpperCase();
  if (u === 'PTC' || u === 'PENDING_RECEIPT' || /^PTC/i.test(no)) return 'PTC';
  if (u === 'CQ' || u === 'FUND_TRANSFER' || /^CQ/i.test(no)) return 'CQ';
  if (u === 'PC' || u === 'PAYMENT' || /^PC/i.test(no)) return 'PC';
  if (u === 'ADJ' || u === 'ADJUSTMENT' || /^ADJ/i.test(no)) return 'ADJ';
  if (u === 'PT' || u === 'RECEIPT' || /^PT\d/i.test(no)) return 'PT';
  return u || '';
}

function extractPendingPtcNosFromPayload(info = {}) {
  const raw = info?.pendingPtcNos
    || info?.conflictingPtcNos
    || info?.matchingPtcNos
    || info?.ptcVoucherNos
    || (info?.ptcVoucherNo ? [info.ptcVoucherNo] : []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => String(typeof x === 'string' ? x : (x?.voucherNo || '')).trim().toUpperCase())
    .filter(Boolean);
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
  const canSeeActualPaid = canActorSeeActualPaid(ctx.actor);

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
    const rawActualReceived = Math.max(0, Math.round(Number(stateOrder.actualReceived) || 0));
    // T22-M01A: Never count unverified PT/UNC vouchers as Thực thu when loaded vouchers show unverified receipts
    const ptVouchersAll = vouchers.filter((v) => normalizeVoucherType(v) === 'PT' && String(v?.status || '').toLowerCase() !== 'voided' && String(v?.status || '').toLowerCase() !== 'cancelled');
    const verifiedPtVouchers = ptVouchersAll.filter((v) => isVerifiedReceiptVoucher(v));
    const hasUnverifiedPt = ptVouchersAll.length > verifiedPtVouchers.length;
    const actualReceived = hasUnverifiedPt
      ? verifiedPtVouchers.reduce((s, v) => s + Math.max(0, Math.round(Number(v?.amount) || 0)), 0)
      : rawActualReceived;
    const customerRefundPaid = Math.max(0, Math.round(Number(stateOrder.customerRefundPaid) || 0));
    const netCustomerReceived = Math.max(0, actualReceived - customerRefundPaid);
    const remainingReceivable = hasUnverifiedPt
      ? Math.max(0, totalReceivable - netCustomerReceived)
      : (stateOrder.remainingReceivable !== undefined
        ? Math.max(0, Math.round(Number(stateOrder.remainingReceivable) || 0))
        : Math.max(0, totalReceivable - netCustomerReceived));
    const customerRefundRequired = hasUnverifiedPt
      ? Math.max(0, actualReceived - totalReceivable - customerRefundPaid)
      : (stateOrder.customerRefundRequired !== undefined
        ? Math.max(0, Math.round(Number(stateOrder.customerRefundRequired) || 0))
        : Math.max(0, actualReceived - totalReceivable - customerRefundPaid));
    const totalPayable = Math.max(0, Math.round(Number(stateOrder.totalPayable ?? stateOrder.totalNet) || 0));
    const actualPaid = canSeeActualPaid ? Math.max(0, Math.round(Number(stateOrder.actualPaid) || 0)) : null;
    const hasMissingNet = Number(stateOrder.netMissingCount || 0) > 0
      || stateOrder.orderProfit === null
      || stateOrder.orderProfit === undefined;
    const orderProfit = hasMissingNet ? null : Math.round(Number(stateOrder.orderProfit) || 0);
    const isLocked = stateOrder.isLocked === true;
    return {
      totalReceivable,
      actualReceived,
      customerRefundPaid,
      customerRefundRequired,
      remainingReceivable,
      totalPayable,
      actualPaid,
      hasMissingNet,
      orderProfit,
      isLocked
    };
  }

  async function handleExportPdf(voucher) {
    if (!voucher || !voucher.voucherNo || busy) return;
    if (!isVoucherPdfExportable(voucher)) {
      toast('Không thể xuất PDF cho phiếu thu chờ (PTC), phiếu chờ xác nhận hoặc phiếu đã hủy.', 'error');
      return;
    }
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
        receipt: pdfRes?.receipt || null,
        voucher: pdfRes?.voucher || pdfRes?.data || voucher,
        order: pdfRes?.order || stateOrder,
        companyProfile: pdfRes?.companyProfile || null,
        brand: pdfRes?.brand || null,
        dataEnv: pdfRes?.dataEnv || ctx.bootstrap?.config?.activeDataEnv || ''
      };
      exportOpsVoucherPdf(payload, { brandConfig, doc, paperSize: 'A4' });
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

  function buildVoucherCompactList(list, isAdj = false, { isPtc = false } = {}) {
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
      const isUnverifiedReceipt = !isAdj && !isPtc && normalizeVoucherType(v) === 'PT' && !isVoucherPdfExportable(v);
      if (isUnverifiedReceipt) {
        const unvBadge = el(doc, 'span', 'ops-status-badge ops-status-cancelled', UNVERIFIED_RECEIPT_LABEL);
        unvBadge.setAttribute('data-unverified-receipt', 'true');
        line1.appendChild(unvBadge);
      }
      const pcSt = String(v?.status || v?.paymentStatus || '').trim().toLowerCase();
      const isPendingPc = !isAdj && !isPtc && normalizeVoucherType(v) === 'PC' && (
        v?.statementVerified === false
        || pcSt === 'approved_pending_transfer'
        || pcSt === 'transferred_waiting_statement'
        || pcSt === 'pending_transfer'
      );
      if (isPendingPc) {
        const pendingPcLabel = pcSt === 'transferred_waiting_statement' ? 'Đã chuyển UNC · Chờ đối soát sao kê' : 'Chờ chuyển · Chưa tính Thực chi';
        const pendBadge = el(doc, 'span', 'ops-status-badge ops-status-waiting_supplier', pendingPcLabel);
        pendBadge.setAttribute('data-unverified-payment', 'true');
        line1.appendChild(pendBadge);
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

      const actWrap = el(doc, 'div', 'ops-fin-inline-flex');
      const isPendingPtc = isPtc && v.status !== 'approved' && v.status !== 'voided';
      if (isPendingPtc && canCreate && !stateOrder.isLocked) {
        const convertBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Chuyển sang đơn hàng');
        convertBtn.type = 'button';
        convertBtn.disabled = busy;
        convertBtn.setAttribute('data-action', 'convert-ptc-to-order');
        convertBtn.addEventListener('click', async () => {
          if (busy || !v.voucherNo) return;
          if (typeof ctx.onOpenFinanceSection === 'function') {
            closeDrawer();
            ctx.onOpenFinanceSection('thuchi', { tab: 'PTC', ptcVoucherNo: v.voucherNo });
            return;
          }
          if (!orderCode || typeof ctx.client?.convertPendingReceiptToOrder !== 'function') return;
          const remAmt = v.remainingAmount !== undefined
            ? Math.max(0, Math.round(Number(v.remainingAmount) || 0))
            : Math.max(0, Math.round(Number(v.amount) || 0) - Math.round(Number(v.allocatedAmount) || 0));
          if (remAmt <= 0) return;
          busy = true;
          renderBody();
          try {
            await ctx.client.convertPendingReceiptToOrder({
              ptcVoucherNo: v.voucherNo,
              allocations: [{ orderCode, amount: remAmt }],
              confirmOverpayment: false
            });
            toast(`Đã chuyển ${v.voucherNo} sang đơn ${orderCode}.`, 'success');
            await loadVouchers();
          } catch (err) {
            const errCode = err?.code || err?.payload?.error || '';
            if (err?.status === 409 || errCode === 'OVERPAYMENT_CONFIRMATION_REQUIRED') {
              const info = err?.payload || {};
              const excess = Number(info.excessAmount || 0);
              const win = doc?.defaultView || globalThis.window;
              const okConfirm = typeof win?.confirm === 'function'
                ? win.confirm(`Đơn ${orderCode} sẽ thu thừa ${formatVnd(excess)} so với Còn phải thu. Xác nhận lập phiếu thu thừa?`)
                : false;
              if (okConfirm) {
                try {
                  await ctx.client.convertPendingReceiptToOrder({
                    ptcVoucherNo: v.voucherNo,
                    allocations: [{ orderCode, amount: remAmt }],
                    confirmOverpayment: true
                  });
                  toast(`Đã chuyển ${v.voucherNo} sang đơn ${orderCode} (ghi nhận thu thừa).`, 'success');
                  await loadVouchers();
                } catch (err2) {
                  toast(`Chuyển sang đơn hàng thất bại: ${err2?.message || 'Lỗi máy chủ'}`, 'error');
                }
              }
            } else {
              toast(`Chuyển sang đơn hàng thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            }
          } finally {
            busy = false;
            if (!closed) renderBody();
          }
        });
        actWrap.appendChild(convertBtn);
      }
      if (!isPtc && isVoucherPdfExportable(v)) {
        const exportOneBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xuất PDF');
        exportOneBtn.type = 'button';
        exportOneBtn.disabled = busy;
        exportOneBtn.addEventListener('click', () => handleExportPdf(v));
        actWrap.appendChild(exportOneBtn);
      }

      row.append(left, actWrap);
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

    // Amount (unified dot-separator VND input via bindVndMoneyInput)
    const fAmount = el(doc, 'label', 'ops-field');
    fAmount.appendChild(el(doc, 'span', 'ops-label', mode === 'ADJ' ? 'Số tiền có dấu (VND) *' : 'Số tiền (VND) *'));
    const amountInput = doc.createElement('input');
    amountInput.type = 'text';
    amountInput.className = 'ops-input';
    amountInput.inputMode = mode === 'ADJ' ? 'text' : 'numeric';
    amountInput.placeholder = mode === 'ADJ' ? 'VD: -500.000 hoặc 500.000' : 'VD: 5.000.000';
    if (mode === 'PT' && totals.remainingReceivable > 0) {
      amountInput.value = formatVndNumberDots(totals.remainingReceivable);
    } else if (mode === 'PC' && totals.totalPayable > (totals.actualPaid || 0)) {
      amountInput.value = formatVndNumberDots(totals.totalPayable - (totals.actualPaid || 0));
    }
    const amtErrEl = el(doc, 'div', 'ops-fin-vnd-err');
    amtErrEl.hidden = true;
    const amtCtrl = bindVndMoneyInput(amountInput, {
      allowEmpty: false,
      allowNegative: mode === 'ADJ',
      errorEl: amtErrEl
    });
    fAmount.append(amountInput, amtErrEl);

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
    let categorySelect = null;
    let category30Select = null;
    let reserveFundCodeSelect = null;
    let accountGroupSelect = null;
    let qrCtvLockChk = null;
    let documentDateInput = null;
    let paymentDateInput = null;
    let benefitMonthInput = null;
    let officeCodeSelect = null;
    let disbursementMethodSelect = null;
    let supplierFundSelect = null;
    let supplierFundManualInput = null;
    let supplierVoucherSelect = null;
    let supplierVoucherManualInput = null;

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
      const gridCat = el(doc, 'div', 'ops-grid-2');

      const fCat = el(doc, 'label', 'ops-field');
      fCat.appendChild(el(doc, 'span', 'ops-label', 'Nhóm nghiệp vụ *'));
      categorySelect = doc.createElement('select');
      categorySelect.className = 'ops-select';
      const catOpts = mode === 'PC' ? BUSINESS_CATEGORY_PC_OPTIONS : BUSINESS_CATEGORY_PT_OPTIONS;
      for (const cOpt of catOpts) {
        const o = doc.createElement('option');
        o.value = cOpt.value;
        o.textContent = cOpt.label;
        categorySelect.appendChild(o);
      }
      fCat.appendChild(categorySelect);

      const fAccGrp = el(doc, 'label', 'ops-field');
      fAccGrp.appendChild(el(doc, 'span', 'ops-label', 'Nguồn / Đích tiền (4 nguồn thực · tách Bù trừ NCC) *'));
      accountGroupSelect = doc.createElement('select');
      accountGroupSelect.className = 'ops-select';
      accountGroupSelect.setAttribute('data-field', 'drawer-account-group');
      const isOrderQrOrCtv = Boolean(stateOrder.isCtvOrder || stateOrder.ctvId || stateOrder.paymentChannel === 'vietqr');
      populateSourceSelectWithSeparation(doc, accountGroupSelect, { qrOrCtvOnly: mode === 'PT' && isOrderQrOrCtv });
      fAccGrp.appendChild(accountGroupSelect);

      gridCat.append(fCat, fAccGrp);
      panel.appendChild(gridCat);

      if (mode === 'PT') {
        const qrLockWrap = el(doc, 'label', 'ops-fin-inline-flex');
        qrLockWrap.style.cursor = 'pointer';
        qrCtvLockChk = doc.createElement('input');
        qrCtvLockChk.type = 'checkbox';
        qrCtvLockChk.checked = isOrderQrOrCtv;
        qrCtvLockChk.setAttribute('data-field', 'qr-ctv-company-bank-only');
        qrCtvLockChk.addEventListener('change', () => {
          populateSourceSelectWithSeparation(doc, accountGroupSelect, { qrOrCtvOnly: qrCtvLockChk.checked });
        });
        qrLockWrap.append(
          qrCtvLockChk,
          el(doc, 'span', 'ops-help', 'Giao dịch VietQR / CTV — khóa chặt chỉ dùng TK Công ty (COMPANY_BANK)')
        );
        panel.appendChild(qrLockWrap);
      }

      const fCat30 = el(doc, 'label', 'ops-field');
      const dirForMode = mode === 'PC' ? 'OUT' : 'IN';
      fCat30.appendChild(el(doc, 'span', 'ops-label', `Mục Thu/Chi 2027 (30 mục · lọc theo ${dirForMode === 'IN' ? 'Báo Có / Thu' : 'Báo Nợ / Chi'})`));
      category30Select = doc.createElement('select');
      category30Select.className = 'ops-select';
      category30Select.setAttribute('data-field', 'category30');
      const blankOpt30 = doc.createElement('option');
      blankOpt30.value = '';
      blankOpt30.textContent = '-- Chọn Mục Thu/Chi chuẩn 2027 --';
      category30Select.appendChild(blankOpt30);
      for (const c30 of filterDrawerCategories30ByDirection(dirForMode)) {
        const o = doc.createElement('option');
        o.value = c30.id;
        o.textContent = `${c30.label} (${c30.directions.join('/')})`;
        category30Select.appendChild(o);
      }
      fCat30.appendChild(category30Select);
      panel.appendChild(fCat30);

      const fReserveFund = el(doc, 'label', 'ops-field');
      fReserveFund.setAttribute('data-reserve-fund-field-wrap', 'true');
      fReserveFund.hidden = true;
      fReserveFund.appendChild(el(doc, 'span', 'ops-label', 'Quỹ dự phòng (nạp động) *'));
      reserveFundCodeSelect = doc.createElement('select');
      reserveFundCodeSelect.className = 'ops-select';
      reserveFundCodeSelect.setAttribute('data-field', 'reserve-fund-code');
      populateReserveFundSelect(doc, reserveFundCodeSelect, DEFAULT_DRAWER_RESERVE_FUNDS);
      fReserveFund.appendChild(reserveFundCodeSelect);
      panel.appendChild(fReserveFund);

      let drawerReserveFundsLoaded = false;
      const syncDrawerReserveFundField = () => {
        const isRf = String(category30Select.value || '').trim().toUpperCase() === 'QUY_DU_PHONG';
        fReserveFund.hidden = !isRf;
        if (isRf && !drawerReserveFundsLoaded) {
          drawerReserveFundsLoaded = true;
          loadDynamicReserveFundsCatalog(ctx.client, {}).then((list) => {
            if (!closed) populateReserveFundSelect(doc, reserveFundCodeSelect, list);
          }).catch(() => { drawerReserveFundsLoaded = false; });
        }
      };
      category30Select.addEventListener('change', syncDrawerReserveFundField);

      if (mode === 'PC') {
        // v6.8.38 (#2): 3-Method Disbursement Selector for Payment Voucher (PC)
        const disbWrap = el(doc, 'div', 'ops-form-stack');
        disbWrap.setAttribute('data-disbursement-wrap', 'true');

        const fDisbMethod = el(doc, 'label', 'ops-field');
        fDisbMethod.appendChild(el(doc, 'span', 'ops-label', 'Phương thức chi (3 nguồn chi) *'));
        disbursementMethodSelect = doc.createElement('select');
        disbursementMethodSelect.className = 'ops-select';
        disbursementMethodSelect.setAttribute('data-disbursement-method', 'DIRECT_4_SOURCES');
        disbursementMethodSelect.setAttribute('data-field', 'disbursement-method');
        for (const dm of PAYMENT_DISBURSEMENT_METHODS_UI) {
          const o = doc.createElement('option');
          o.value = dm.value;
          o.textContent = dm.label;
          disbursementMethodSelect.appendChild(o);
        }
        fDisbMethod.appendChild(disbursementMethodSelect);
        disbWrap.appendChild(fDisbMethod);

        // Panel for SUPPLIER_FUND
        const supFundPanel = el(doc, 'div', 'ops-form-stack');
        supFundPanel.setAttribute('data-disbursement-panel', 'SUPPLIER_FUND');
        supFundPanel.hidden = true;
        const fundNote = el(
          doc,
          'div',
          'ops-alert ops-alert-blue',
          'Trừ Quỹ tiền NCC là nghiệp vụ bù trừ nội bộ — KHÔNG sinh sao kê ngân hàng mới.'
        );
        fundNote.style.marginBottom = '0';
        const fSupFund = el(doc, 'label', 'ops-field');
        fSupFund.appendChild(el(doc, 'span', 'ops-label', 'Chọn Quỹ tiền NCC *'));
        supplierFundSelect = doc.createElement('select');
        supplierFundSelect.className = 'ops-select';
        supplierFundSelect.setAttribute('data-field', 'supplier-fund-id');
        const fundBlankOpt = doc.createElement('option');
        fundBlankOpt.value = '';
        fundBlankOpt.textContent = '-- Chọn Quỹ tiền NCC --';
        supplierFundSelect.appendChild(fundBlankOpt);
        fSupFund.appendChild(supplierFundSelect);

        const fSupFundManual = el(doc, 'label', 'ops-field');
        fSupFundManual.appendChild(el(doc, 'span', 'ops-label', 'Hoặc nhập mã Quỹ NCC (tùy chọn nếu chưa có trong danh sách)'));
        supplierFundManualInput = doc.createElement('input');
        supplierFundManualInput.type = 'text';
        supplierFundManualInput.className = 'ops-input';
        supplierFundManualInput.placeholder = 'VD: FUND_AG_01 hoặc AG';
        supplierFundManualInput.setAttribute('data-field', 'supplier-fund-id-manual');
        fSupFundManual.appendChild(supplierFundManualInput);
        supFundPanel.append(fundNote, fSupFund, fSupFundManual);

        // Panel for SUPPLIER_VOUCHER
        const supVoucherPanel = el(doc, 'div', 'ops-form-stack');
        supVoucherPanel.setAttribute('data-disbursement-panel', 'SUPPLIER_VOUCHER');
        supVoucherPanel.hidden = true;
        const voucherNote = el(
          doc,
          'div',
          'ops-alert ops-alert-blue',
          'Dùng Voucher NCC có sẵn trong kho (định dạng Mã (Tên NCC)) — KHÔNG sinh sao kê ngân hàng mới.'
        );
        voucherNote.style.marginBottom = '0';
        const fSupVoucher = el(doc, 'label', 'ops-field');
        fSupVoucher.appendChild(el(doc, 'span', 'ops-label', 'Chọn Voucher NCC *'));
        supplierVoucherSelect = doc.createElement('select');
        supplierVoucherSelect.className = 'ops-select';
        supplierVoucherSelect.setAttribute('data-field', 'supplier-voucher-key');
        const voucherBlankOpt = doc.createElement('option');
        voucherBlankOpt.value = '';
        voucherBlankOpt.textContent = '-- Chọn Voucher NCC (Mã (Tên NCC)) --';
        supplierVoucherSelect.appendChild(voucherBlankOpt);
        fSupVoucher.appendChild(supplierVoucherSelect);

        const fSupVoucherManual = el(doc, 'label', 'ops-field');
        fSupVoucherManual.appendChild(el(doc, 'span', 'ops-label', 'Hoặc nhập mã khóa Voucher NCC'));
        supplierVoucherManualInput = doc.createElement('input');
        supplierVoucherManualInput.type = 'text';
        supplierVoucherManualInput.className = 'ops-input';
        supplierVoucherManualInput.placeholder = 'VD: SVCH__KS001__001234';
        supplierVoucherManualInput.setAttribute('data-field', 'supplier-voucher-key-manual');
        fSupVoucherManual.appendChild(supplierVoucherManualInput);
        supVoucherPanel.append(voucherNote, fSupVoucher, fSupVoucherManual);

        disbWrap.append(supFundPanel, supVoucherPanel);
        panel.appendChild(disbWrap);

        let fundsLoadedOnce = false;
        let vouchersLoadedOnce = false;

        const populateFundsAsync = async () => {
          if (fundsLoadedOnce || !ctx.client || typeof ctx.client.listSupplierFunds !== 'function') return;
          fundsLoadedOnce = true;
          try {
            const res = await ctx.client.listSupplierFunds({});
            if (closed) return;
            const list = Array.isArray(res?.accounts)
              ? res.accounts
              : (Array.isArray(res?.funds) ? res.funds : (Array.isArray(res?.items) ? res.items : []));
            for (const f of list) {
              const fid = String(f.fundAccountId || f.fundId || f.id || f.supplierCode || '').trim();
              if (!fid) continue;
              const o = doc.createElement('option');
              o.value = fid;
              const bal = Number(f.balanceVnd ?? f.balance ?? 0);
              const stkUnverified = f.stkVerified === false || String(f.stkStatus || f.verificationStatus || '').toUpperCase() === 'CHUA_XAC_MINH';
              o.textContent = `${f.supplierCode || fid}${f.supplierName ? ` · ${f.supplierName}` : ''} (Số dư: ${formatVnd(bal)}${stkUnverified ? ' · Chờ xác minh STK' : ''})`;
              supplierFundSelect.appendChild(o);
            }
          } catch (_) {
            fundsLoadedOnce = false;
          }
        };

        const populateVouchersAsync = async () => {
          if (vouchersLoadedOnce || !ctx.client || typeof ctx.client.listSupplierVouchers !== 'function') return;
          vouchersLoadedOnce = true;
          try {
            const res = await ctx.client.listSupplierVouchers({ status: 'AVAILABLE_OR_HELD' });
            if (closed) return;
            const list = Array.isArray(res?.vouchers) ? res.vouchers : (Array.isArray(res?.items) ? res.items : []);
            for (const v of list) {
              if (v?.isCtvPromo === true || String(v?.voucherScope || '').toLowerCase() === 'ctv_promo') continue;
              const st = String(v.status || 'AVAILABLE').toUpperCase();
              if (st === 'USED' || st === 'CANCELLED' || st === 'EXPIRED') continue;
              const vKey = String(v.voucherKey || v.key || v.id || v.voucherCode || v.code || '').trim();
              if (!vKey) continue;
              const o = doc.createElement('option');
              o.value = vKey;
              o.textContent = formatVoucherOptionLabel(v);
              supplierVoucherSelect.appendChild(o);
            }
          } catch (_) {
            vouchersLoadedOnce = false;
          }
        };

        const syncDisbursementPanels = () => {
          const mVal = disbursementMethodSelect.value || 'DIRECT_4_SOURCES';
          disbursementMethodSelect.setAttribute('data-disbursement-method', mVal);
          supFundPanel.hidden = mVal !== 'SUPPLIER_FUND';
          supVoucherPanel.hidden = mVal !== 'SUPPLIER_VOUCHER';
          if (mVal === 'SUPPLIER_FUND') {
            if (accountGroupSelect) accountGroupSelect.value = 'SUPPLIER_FUND_OFFSET';
            populateFundsAsync();
          } else if (mVal === 'SUPPLIER_VOUCHER') {
            if (accountGroupSelect) accountGroupSelect.value = 'SUPPLIER_FUND_OFFSET';
            populateVouchersAsync();
          } else if (accountGroupSelect && accountGroupSelect.value === 'SUPPLIER_FUND_OFFSET') {
            accountGroupSelect.value = 'COMPANY_BANK';
          }
        };
        disbursementMethodSelect.addEventListener('change', syncDisbursementPanels);
        syncDisbursementPanels();

        const expGrid = el(doc, 'div', 'ops-grid-2');
        const fDocDt = el(doc, 'label', 'ops-field');
        fDocDt.appendChild(el(doc, 'span', 'ops-label', 'Ngày chứng từ'));
        documentDateInput = doc.createElement('input');
        documentDateInput.type = 'date';
        documentDateInput.className = 'ops-input';
        documentDateInput.value = todayIso();
        documentDateInput.setAttribute('data-field', 'document-date');
        fDocDt.appendChild(documentDateInput);

        const fPayDt = el(doc, 'label', 'ops-field');
        fPayDt.appendChild(el(doc, 'span', 'ops-label', 'Ngày thanh toán'));
        paymentDateInput = doc.createElement('input');
        paymentDateInput.type = 'date';
        paymentDateInput.className = 'ops-input';
        paymentDateInput.value = todayIso();
        paymentDateInput.setAttribute('data-field', 'payment-date');
        fPayDt.appendChild(paymentDateInput);
        expGrid.append(fDocDt, fPayDt);

        const expGrid2 = el(doc, 'div', 'ops-grid-2');
        const fBenMo = el(doc, 'label', 'ops-field');
        fBenMo.appendChild(el(doc, 'span', 'ops-label', 'Tháng hưởng'));
        benefitMonthInput = doc.createElement('input');
        benefitMonthInput.type = 'month';
        benefitMonthInput.className = 'ops-input';
        benefitMonthInput.value = currentYmIso();
        benefitMonthInput.setAttribute('data-field', 'benefit-month');
        fBenMo.appendChild(benefitMonthInput);

        const fOff = el(doc, 'label', 'ops-field');
        fOff.appendChild(el(doc, 'span', 'ops-label', 'Văn phòng'));
        officeCodeSelect = doc.createElement('select');
        officeCodeSelect.className = 'ops-select';
        officeCodeSelect.setAttribute('data-field', 'office-code');
        for (const ofOpt of OFFICE_CODE_OPTIONS) {
          const o = doc.createElement('option');
          o.value = ofOpt.value;
          o.textContent = ofOpt.label;
          officeCodeSelect.appendChild(o);
        }
        fOff.appendChild(officeCodeSelect);
        expGrid2.append(fBenMo, fOff);
        panel.append(expGrid, expGrid2);
      }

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
      fAcc.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản / Quỹ chi tiết'));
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

    const overpaymentBox = el(doc, 'div', 'ops-fin-overpayment-box');
    overpaymentBox.hidden = true;
    overpaymentBox.setAttribute('data-overpayment-confirm', 'true');
    panel.appendChild(overpaymentBox);

    const ptcDupGuardBox = el(doc, 'div', 'ops-fin-overpayment-box');
    ptcDupGuardBox.hidden = true;
    ptcDupGuardBox.setAttribute('data-ptc-duplicate-guard', 'true');
    panel.appendChild(ptcDupGuardBox);

    const submitRow = el(doc, 'div', '');
    submitRow.style.display = 'flex';
    submitRow.style.justifyContent = 'flex-end';
    submitRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      amtCtrl.destroy();
      activeForm = null;
      renderBody();
    });

    const saveBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', mode === 'ADJ' ? 'Lưu phiếu điều chỉnh' : `Lưu ${mode === 'PT' ? 'phiếu thu' : 'phiếu chi'}`);
    saveBtn.type = 'submit';
    saveBtn.disabled = busy;
    submitRow.append(cancelBtn, saveBtn);
    panel.appendChild(submitRow);

    let pendingVoucherPayload = null;
    let currentReqId = `vreq_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    async function submitVoucherToApi(payloadObj, confirmOverpayment = false, extraOpts = {}) {
      busy = true;
      saveBtn.disabled = true;
      errBox.hidden = true;
      overpaymentBox.hidden = true;
      ptcDupGuardBox.hidden = true;
      const isIndep = extraOpts?.confirmIndependentInstallment === true;
      const indepReason = String(extraOpts?.independentInstallmentReason || '').trim();
      try {
        if (mode === 'ADJ') {
          await ctx.client.createAdjustmentVoucher(payloadObj);
          toast(`Đã lập phiếu điều chỉnh (ADJ) cho đơn ${orderCode}.`, 'success');
        } else {
          const finalPayload = {
            ...payloadObj,
            confirmOverpayment: Boolean(confirmOverpayment),
            ...(isIndep
              ? {
                  confirmIndependentInstallment: true,
                  independentInstallmentReason: indepReason,
                  reason: indepReason
                    ? `${payloadObj.reason || ''} [Xác nhận đợt thu độc lập: ${indepReason}]`.trim()
                    : payloadObj.reason
                }
              : {}),
            clientRequestId: isIndep
              ? `vreq_ind_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
              : (confirmOverpayment
                ? `vreq_ovp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
                : currentReqId)
          };
          await ctx.client.createVoucher(finalPayload);
          toast(`Đã lập ${mode === 'PT' ? 'Phiếu thu' : 'Phiếu chi'} cho đơn ${orderCode}.`, 'success');
        }
        amtCtrl.destroy();
        activeForm = null;
        await loadVouchers();
      } catch (err) {
        const errCode = String(err?.code || err?.payload?.error || '').trim().toUpperCase();
        if (mode === 'PT' && errCode === 'PENDING_PTC_DUPLICATE_GUARD') {
          const info = err?.payload || {};
          const ptcNos = extractPendingPtcNosFromPayload(info);
          const primaryPtcNo = ptcNos[0] || '';
          const ptcText = ptcNos.length > 0 ? ptcNos.join(', ') : 'PTC đang chờ xác nhận';
          pendingVoucherPayload = payloadObj;

          ptcDupGuardBox.innerHTML = '';
          ptcDupGuardBox.appendChild(el(
            doc,
            'div',
            'ops-fin-overpayment-title',
            `Cảnh báo trùng Phiếu thu chờ (${ptcText})`
          ));
          ptcDupGuardBox.appendChild(el(
            doc,
            'div',
            'ops-fin-overpayment-desc',
            `Đơn ${orderCode} hiện đã có phiếu thu chờ ${ptcText} trùng số tiền ${formatVnd(payloadObj.amount)}. Nên xác nhận chuyển đổi từ ${primaryPtcNo || 'PTC'} sang đơn hàng để tránh cấp đúp phiếu thu. Chỉ lập PT mới nếu đây là đợt thu tiền độc lập khác.`
          ));

          const indepWrap = el(doc, 'div', 'ops-form-stack');
          indepWrap.style.marginTop = '8px';
          const chkLbl = el(doc, 'label', 'ops-fin-inline-flex');
          chkLbl.style.cursor = 'pointer';
          const indepChk = doc.createElement('input');
          indepChk.type = 'checkbox';
          indepChk.setAttribute('data-field', 'confirm-independent-installment');
          chkLbl.append(
            indepChk,
            el(doc, 'span', '', `Tôi xác nhận đây là đợt thu độc lập khác (không trùng ${ptcText})`)
          );

          const indepReasonInp = doc.createElement('input');
          indepReasonInp.type = 'text';
          indepReasonInp.className = 'ops-input';
          indepReasonInp.placeholder = 'Nhập lý do xác nhận đợt thu độc lập (bắt buộc)...';
          indepReasonInp.setAttribute('data-field', 'independent-installment-reason');
          indepReasonInp.disabled = true;

          const indepErr = el(doc, 'div', 'ops-fin-vnd-err');
          indepErr.hidden = true;
          indepWrap.append(chkLbl, indepReasonInp, indepErr);
          ptcDupGuardBox.appendChild(indepWrap);

          const guardActions = el(doc, 'div', 'ops-fin-modal-actions');
          guardActions.style.marginTop = '8px';

          const convertBtn = el(
            doc,
            'button',
            'ops-btn ops-fin-btn-terracotta ops-btn-sm',
            primaryPtcNo ? `Chuyển từ ${primaryPtcNo} sang đơn hàng` : 'Chuyển từ PTC sang đơn hàng'
          );
          convertBtn.type = 'button';
          convertBtn.setAttribute('data-action', 'switch-to-convert-ptc');
          convertBtn.addEventListener('click', () => {
            if (typeof ctx.onOpenFinanceSection === 'function') {
              closeDrawer();
              ctx.onOpenFinanceSection('thuchi', { tab: 'PTC', ptcVoucherNo: primaryPtcNo });
              return;
            }
            ptcDupGuardBox.hidden = true;
            pendingVoucherPayload = null;
            amtCtrl.destroy();
            activeForm = null;
            renderBody();
          });

          const confirmIndepBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận lập đợt thu độc lập');
          confirmIndepBtn.type = 'button';
          confirmIndepBtn.disabled = true;
          confirmIndepBtn.setAttribute('data-action', 'confirm-independent-installment');

          indepChk.addEventListener('change', () => {
            indepReasonInp.disabled = !indepChk.checked;
            confirmIndepBtn.disabled = !indepChk.checked;
            indepErr.hidden = true;
            if (indepChk.checked) indepReasonInp.focus();
          });

          confirmIndepBtn.addEventListener('click', () => {
            const reasonVal = indepReasonInp.value.trim();
            if (!indepChk.checked || reasonVal.length < 3) {
              indepErr.textContent = 'Vui lòng tích xác nhận và nhập lý do đợt thu độc lập (tối thiểu 3 ký tự).';
              indepErr.hidden = false;
              indepReasonInp.focus();
              return;
            }
            if (pendingVoucherPayload) {
              submitVoucherToApi(pendingVoucherPayload, false, {
                confirmIndependentInstallment: true,
                independentInstallmentReason: reasonVal
              });
            }
          });

          const dismissBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
          dismissBtn.type = 'button';
          dismissBtn.addEventListener('click', () => {
            ptcDupGuardBox.hidden = true;
            pendingVoucherPayload = null;
          });

          guardActions.append(dismissBtn, convertBtn, confirmIndepBtn);
          ptcDupGuardBox.appendChild(guardActions);
          ptcDupGuardBox.hidden = false;
        } else if (mode === 'PT' && (errCode === 'OVERPAYMENT_CONFIRMATION_REQUIRED' || (err?.status === 409 && !errCode))) {
          const info = err?.payload || {};
          const rem = Number(info.remainingReceivable ?? totals.remainingReceivable) || 0;
          const reqAmt = Number(info.requestedAmount ?? payloadObj.amount) || 0;
          const excess = Number(info.excessAmount ?? Math.max(0, reqAmt - rem)) || 0;
          pendingVoucherPayload = payloadObj;
          overpaymentBox.innerHTML = '';
          overpaymentBox.appendChild(el(
            doc,
            'div',
            'ops-fin-overpayment-title',
            `Cảnh báo thu thừa vượt Còn phải thu (${orderCode})`
          ));
          overpaymentBox.appendChild(el(
            doc,
            'div',
            'ops-fin-overpayment-desc',
            `Đơn còn phải thu ${formatVnd(rem)}, nhưng số tiền lập phiếu là ${formatVnd(reqAmt)} (vượt ${formatVnd(excess)}). Nếu xác nhận, hệ thống sẽ tự ghi nhận khoản Cần hoàn khách ${formatVnd(excess)} và không tự đóng đơn thành Hoàn thành.`
          ));
          const ovpActions = el(doc, 'div', 'ops-fin-modal-actions');
          const backBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Chỉnh lại số tiền');
          backBtn.type = 'button';
          backBtn.addEventListener('click', () => {
            overpaymentBox.hidden = true;
            pendingVoucherPayload = null;
          });
          const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận lập phiếu thu thừa');
          confirmBtn.type = 'button';
          confirmBtn.setAttribute('data-action', 'confirm-overpayment');
          confirmBtn.addEventListener('click', () => {
            if (pendingVoucherPayload) submitVoucherToApi(pendingVoucherPayload, true);
          });
          ovpActions.append(backBtn, confirmBtn);
          overpaymentBox.appendChild(ovpActions);
          overpaymentBox.hidden = false;
        } else {
          errBox.textContent = err?.message || 'Không thể lưu phiếu. Vui lòng thử lại.';
          errBox.hidden = false;
        }
      } finally {
        busy = false;
        saveBtn.disabled = false;
        if (!closed && activeForm === null) renderBody();
      }
    }

    panel.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy) return;
      errBox.hidden = true;
      overpaymentBox.hidden = true;
      ptcDupGuardBox.hidden = true;

      const parsedAmt = parseStrictVndInput(amountInput.value, { allowEmpty: false, allowNegative: mode === 'ADJ' });
      if (!parsedAmt.ok) {
        errBox.textContent = parsedAmt.message || 'Định dạng số tiền VND không hợp lệ.';
        errBox.hidden = false;
        return;
      }
      const amount = parsedAmt.value;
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

      if (mode === 'ADJ') {
        await submitVoucherToApi({
          orderCode,
          accountingImpact: impactSelect.value,
          signedAmount: amount,
          refVoucherNo: refInput.value.trim(),
          voucherDate,
          partyName: counterpartyName,
          counterpartyName,
          reason
        });
      } else {
        const disbMethod = mode === 'PC' && disbursementMethodSelect
          ? (disbursementMethodSelect.value || 'DIRECT_4_SOURCES')
          : 'DIRECT_4_SOURCES';
        const chosenFundId = mode === 'PC' && disbMethod === 'SUPPLIER_FUND'
          ? String(supplierFundSelect?.value || supplierFundManualInput?.value || '').trim()
          : '';
        const chosenVoucherKey = mode === 'PC' && disbMethod === 'SUPPLIER_VOUCHER'
          ? String(supplierVoucherSelect?.value || supplierVoucherManualInput?.value || '').trim()
          : '';

        if (mode === 'PC' && disbMethod === 'SUPPLIER_FUND' && !chosenFundId) {
          errBox.textContent = 'Vui lòng chọn hoặc nhập mã Quỹ tiền NCC cần trừ.';
          errBox.hidden = false;
          return;
        }
        if (mode === 'PC' && disbMethod === 'SUPPLIER_VOUCHER' && !chosenVoucherKey) {
          errBox.textContent = 'Vui lòng chọn hoặc nhập Voucher NCC cần dùng.';
          errBox.hidden = false;
          return;
        }

        const chosenSource = (mode === 'PC' && (disbMethod === 'SUPPLIER_FUND' || disbMethod === 'SUPPLIER_VOUCHER'))
          ? 'SUPPLIER_FUND_OFFSET'
          : (accountGroupSelect ? accountGroupSelect.value : 'COMPANY_BANK');
        const resolvedPaymentMethod = mode === 'PC' && disbMethod === 'SUPPLIER_VOUCHER'
          ? 'supplier_voucher'
          : (chosenSource === 'SUPPLIER_FUND_OFFSET' ? 'supplier_fund' : methodSelect.value);

        const chosenCat30 = category30Select ? category30Select.value : '';
        const chosenReserveFundCode = chosenCat30 === 'QUY_DU_PHONG'
          ? String(reserveFundCodeSelect?.value || '').trim().toUpperCase()
          : '';
        if (chosenCat30 === 'QUY_DU_PHONG' && !chosenReserveFundCode) {
          errBox.textContent = 'Vui lòng chọn Quỹ dự phòng tương ứng.';
          errBox.hidden = false;
          return;
        }

        await submitVoucherToApi({
          orderCode,
          voucherType: mode,
          voucherScope: 'order_payment',
          ...(mode === 'PT' ? { requireBankProof: true } : {}),
          businessCategory: categorySelect ? categorySelect.value : (mode === 'PC' ? 'ORDER_SUPPLIER_PAYMENT' : 'ORDER_RECEIPT'),
          category30: chosenCat30,
          ...(chosenReserveFundCode ? { reserveFundCode: chosenReserveFundCode, dpCode: chosenReserveFundCode } : {}),
          accountGroup: chosenSource,
          fundAccountGroup: chosenSource,
          ...(mode === 'PC'
            ? {
                disbursementMethod: disbMethod,
                supplierFundId: chosenFundId,
                supplierVoucherKey: chosenVoucherKey
              }
            : {}),
          amount,
          voucherDate,
          documentDate: documentDateInput ? documentDateInput.value : voucherDate,
          paymentDate: paymentDateInput ? paymentDateInput.value : voucherDate,
          benefitMonth: benefitMonthInput ? benefitMonthInput.value : '',
          officeCode: officeCodeSelect ? officeCodeSelect.value : '',
          partyName: counterpartyName,
          payerName: mode === 'PT' ? counterpartyName : '',
          receiverName: mode === 'PC' ? counterpartyName : '',
          counterpartyName,
          paymentMethod: resolvedPaymentMethod,
          bankAccount: accountSelect.value,
          reason
        }, false);
      }
    });

    return panel;
  }

  function renderBody() {
    if (closed) return;
    bodySlot.innerHTML = '';

    const totals = getOrderTotals();
    lockPill.hidden = !totals.isLocked;

    if (!canCreate) {
      const roBanner = el(
        doc,
        'div',
        'ops-alert ops-alert-blue',
        'Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu).'
      );
      roBanner.setAttribute('data-readonly-finance', 'true');
      roBanner.style.marginBottom = '0';
      bodySlot.appendChild(roBanner);
    }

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

    // Finance summary rows: HARD STRIP "Thực chi" when !canSeeActualPaid (Sales)
    const rowsWrap = el(doc, 'div', 'ops-fin-rows');
    const summaryRows = [
      { label: 'Tổng phải thu', value: formatVnd(totals.totalReceivable), isDue: false, key: 'totalReceivable' },
      { label: 'Thực thu', value: formatVnd(totals.actualReceived), isDue: false, key: 'actualReceived' },
      { label: 'Còn phải thu', value: formatVnd(totals.remainingReceivable), isDue: totals.remainingReceivable > 0, key: 'remainingReceivable' },
      { label: 'Tổng phải chi', value: formatVnd(totals.totalPayable), isDue: false, key: 'totalPayable' }
    ];
    if (canSeeActualPaid) {
      summaryRows.push({ label: 'Thực chi', value: formatVnd(totals.actualPaid), isDue: false, key: 'actualPaid' });
    }
    summaryRows.push({
      label: 'Lợi nhuận đơn',
      value: totals.hasMissingNet ? 'Chờ NET' : formatVnd(totals.orderProfit),
      isDue: totals.hasMissingNet,
      key: 'orderProfit'
    });
    for (const r of summaryRows) {
      const row = el(doc, 'div', 'ops-fin-row');
      row.setAttribute('data-fin-row', r.key);
      row.appendChild(el(doc, 'span', 'ops-fin-row-lbl', r.label));
      row.appendChild(el(doc, 'span', `ops-fin-row-val${r.isDue ? ' is-due' : ''}`, r.value));
      rowsWrap.appendChild(row);
    }
    bodySlot.appendChild(rowsWrap);

    if (totals.customerRefundRequired > 0 || totals.customerRefundPaid > 0) {
      const refundStrip = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Hoàn tiền khách: Đã thu ${formatVnd(totals.actualReceived)} \u00b7 Còn phải hoàn ${formatVnd(totals.customerRefundRequired)} \u00b7 Đã hoàn ${formatVnd(totals.customerRefundPaid)}`
      );
      refundStrip.setAttribute('data-customer-refund-strip', 'true');
      refundStrip.style.marginBottom = '0';
      bodySlot.appendChild(refundStrip);
    }

    if (loading) {
      const loadBox = el(doc, 'div', 'ops-help', 'Đang tải danh sách phiếu thu / chứng từ...');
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

    const ptcList = vouchers.filter((v) => normalizeVoucherType(v) === 'PTC');
    const ptList = vouchers.filter((v) => normalizeVoucherType(v) === 'PT');
    const pcList = canSeeActualPaid ? vouchers.filter((v) => normalizeVoucherType(v) === 'PC') : [];
    const adjList = vouchers.filter((v) => {
      if (normalizeVoucherType(v) !== 'ADJ') return false;
      if (!canSeeActualPaid && String(v?.accountingImpact || '').toUpperCase() === 'COST_ADJUST') return false;
      return true;
    });

    if (ptcList.length > 0) {
      const ptcSec = el(doc, 'section', 'ops-fin-section');
      ptcSec.setAttribute('data-voucher-section', 'PTC');
      ptcSec.appendChild(el(doc, 'div', 'ops-fin-section-title', `PHIẾU THU CHỜ (PTC) \u00b7 ${ptcList.length} phiếu (chưa cộng Thực thu)`));
      const ptcStepsHint = el(doc, 'div', 'ops-help');
      ptcStepsHint.setAttribute('data-ptc-steps', '3-step');
      ptcStepsHint.textContent = canCreate
        ? 'Quy trình 3 bước: 1. Chọn/tìm mã đơn -> 2. Xem phân bổ, chênh lệch và còn phải thu -> 3. Xác nhận & lập phiếu.'
        : 'Chế độ chỉ xem Phiếu thu chờ (chỉ Kế toán nghiệp vụ được xác nhận & lập phiếu thu).';
      ptcSec.appendChild(ptcStepsHint);
      const ptcListEl = buildVoucherCompactList(ptcList, false, { isPtc: true });
      if (ptcListEl) ptcSec.appendChild(ptcListEl);
      bodySlot.appendChild(ptcSec);
    }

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

    const exportablePt = ptList.find((v) => isVoucherPdfExportable(v));
    if (exportablePt) {
      const exportPtBtn = makeLinkButton('Xuất phiếu thu', {
        disabled: false,
        tone: 'blue',
        onClick: () => handleExportPdf(exportablePt)
      });
      exportPtBtn.setAttribute('data-action', 'export-pt');
      ptActions.appendChild(exportPtBtn);
    } else if (!canCreate && ptList.length === 0) {
      ptActions.appendChild(el(doc, 'span', 'ops-help', 'Chưa có phiếu thu nào.'));
    }

    ptSec.appendChild(ptActions);
    const ptListEl = buildVoucherCompactList(ptList, false);
    if (ptListEl) ptSec.appendChild(ptListEl);
    if (activeForm === 'PT' && canCreate && !totals.isLocked) {
      ptSec.appendChild(buildCreateVoucherForm('PT'));
    }
    bodySlot.appendChild(ptSec);

    // Block 2: PHIẾU CHI — NEVER rendered for Sales (!canSeeActualPaid)
    if (canSeeActualPaid) {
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

      const exportablePc = pcList.find((v) => isVoucherPdfExportable(v));
      if (exportablePc) {
        const exportPcBtn = makeLinkButton('Xuất phiếu chi', {
          disabled: false,
          tone: 'blue',
          onClick: () => handleExportPdf(exportablePc)
        });
        exportPcBtn.setAttribute('data-action', 'export-pc');
        pcActions.appendChild(exportPcBtn);
      } else if (!canCreate && pcList.length === 0) {
        pcActions.appendChild(el(doc, 'span', 'ops-help', 'Chưa có phiếu chi nào.'));
      }

      pcSec.appendChild(pcActions);
      const pcListEl = buildVoucherCompactList(pcList, false);
      if (pcListEl) pcSec.appendChild(pcListEl);
      if (activeForm === 'PC' && canCreate && !totals.isLocked) {
        pcSec.appendChild(buildCreateVoucherForm('PC'));
      }
      bodySlot.appendChild(pcSec);
    }

    // Block 3: PHIẾU ĐIỀU CHỈNH / ĐẢO (ADJ) — for Accountant or when ADJ exists
    if (canAdjust || (canSeeActualPaid && adjList.length > 0)) {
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

function currentYmIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Finance Hub Sub-tab 1: Phiếu thu/chi NCC & Chi phí vận hành (OpEx 4 nhóm) + Chốt kỳ vận hành.
 * Strictly separates 'order_payment' (trả NCC theo đơn) from 'operating_expense' (chi phí vận hành 4 nhóm).
 */
export async function renderOpsFinanceVouchersView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const canCreate = canActorCreateVoucher(actor);
  const canClosePeriod = canActorMutateFinanceVouchers(actor);
  const canSeeActualPaid = canActorSeeActualPaid(actor);

  let destroyed = false;
  let busy = false;
  let loadError = '';
  let activeScopeTab = params?.focusOpex ? 'operating_expense' : 'all'; // 'all' | 'order_payment' | 'operating_expense'
  let showOpexForm = Boolean(params?.focusOpex && canCreate);
  let showCloseForm = false;
  let vouchers = [];
  let closures = [];
  let summary = {};

  hostEl.innerHTML = '';
  const root = el(doc, 'div', 'ops-fin-view');
  root.setAttribute('data-ops-finance-subtab', 'vouchers');
  hostEl.appendChild(root);

  async function loadAll() {
    if (destroyed) return;
    loadError = '';
    root.innerHTML = '<div class="ops-loading-box">Đang tải danh sách phiếu thu/chi & chi phí vận hành...</div>';
    try {
      const res = await ctx.client.listVouchers({ includeClosures: true });
      if (destroyed) return;
      vouchers = Array.isArray(res?.vouchers) ? res.vouchers : [];
      closures = Array.isArray(res?.closures) ? res.closures : [];
      summary = res?.summary && typeof res.summary === 'object' ? res.summary : {};
      render();
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Lỗi tải dữ liệu chứng từ';
      render();
    }
  }

  async function handleExportPdf(v) {
    if (!v?.voucherNo || busy) return;
    if (!isVoucherPdfExportable(v)) {
      toast('Không thể xuất PDF cho phiếu thu chờ (PTC), phiếu chờ xác nhận hoặc phiếu đã hủy.', 'error');
      return;
    }
    busy = true;
    try {
      const pdfRes = await ctx.client.getVoucherPdfData(v.voucherNo);
      const brandConfig = pdfRes?.brandConfig || ctx.bootstrap?.config?.financeLiveConfig?.brandConfig || {};
      exportOpsVoucherPdf(
        {
          receipt: pdfRes?.receipt || null,
          voucher: pdfRes?.voucher || v,
          order: pdfRes?.order || null,
          companyProfile: pdfRes?.companyProfile || null,
          brand: pdfRes?.brand || null,
          dataEnv: pdfRes?.dataEnv || ctx.bootstrap?.config?.activeDataEnv || ''
        },
        { brandConfig, doc, paperSize: 'A4' }
      );
      toast(`Đã mở bản in phiếu ${v.voucherNo} (chỉ đọc).`, 'success');
    } catch (err) {
      toast(`Xuất PDF thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
    }
  }

  function buildOpexCreateForm() {
    const form = el(doc, 'form', 'ops-card ops-fin-voucher-form ops-opex-form');
    form.setAttribute('data-opex-create-form', 'true');

    const head = el(doc, 'div', 'ops-dash-card-head');
    const titleWrap = el(doc, 'div', '');
    titleWrap.append(
      el(doc, 'h3', 'ops-section-title', 'Lập Phiếu chi vận hành (Operating Expense)'),
      el(doc, 'p', 'ops-help', 'Tách biệt hoàn toàn khỏi phiếu chi trả NCC theo đơn (không gắn mã đơn hàng, chống cộng trùng).')
    );
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      showOpexForm = false;
      render();
    });
    head.append(titleWrap, closeBtn);
    form.appendChild(head);

    const grid1 = el(doc, 'div', 'ops-grid-2');
    const fGroup = el(doc, 'label', 'ops-field');
    fGroup.appendChild(el(doc, 'span', 'ops-label', 'Nhóm chi phí vận hành (4 nhóm) *'));
    const grpSel = doc.createElement('select');
    grpSel.className = 'ops-select';
    for (const opt of OPEX_GROUP_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      grpSel.appendChild(o);
    }
    fGroup.appendChild(grpSel);

    const fAmount = el(doc, 'label', 'ops-field');
    fAmount.appendChild(el(doc, 'span', 'ops-label', 'Số tiền chi (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'text';
    amtInp.inputMode = 'numeric';
    amtInp.className = 'ops-input';
    amtInp.placeholder = 'VD: 15.000.000';
    const opexAmtErr = el(doc, 'div', 'ops-fin-vnd-err');
    opexAmtErr.hidden = true;
    bindVndMoneyInput(amtInp, { allowEmpty: false, errorEl: opexAmtErr });
    fAmount.append(amtInp, opexAmtErr);
    grid1.append(fGroup, fAmount);
    form.appendChild(grid1);

    const grid2 = el(doc, 'div', 'ops-grid-2');
    const fDocDate = el(doc, 'label', 'ops-field');
    fDocDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày chứng từ'));
    const dateInp = doc.createElement('input');
    dateInp.type = 'date';
    dateInp.className = 'ops-input';
    dateInp.value = todayIso();
    dateInp.setAttribute('data-field', 'document-date');
    fDocDate.appendChild(dateInp);

    const fPayDate = el(doc, 'label', 'ops-field');
    fPayDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày thanh toán'));
    const payDateInp = doc.createElement('input');
    payDateInp.type = 'date';
    payDateInp.className = 'ops-input';
    payDateInp.value = todayIso();
    payDateInp.setAttribute('data-field', 'payment-date');
    fPayDate.appendChild(payDateInp);
    grid2.append(fDocDate, fPayDate);
    form.appendChild(grid2);

    const grid2b = el(doc, 'div', 'ops-grid-3');
    const fBenefitMonth = el(doc, 'label', 'ops-field');
    fBenefitMonth.appendChild(el(doc, 'span', 'ops-label', 'Tháng hưởng *'));
    const benefitMoInp = doc.createElement('input');
    benefitMoInp.type = 'month';
    benefitMoInp.className = 'ops-input';
    benefitMoInp.value = currentYmIso();
    benefitMoInp.setAttribute('data-field', 'benefit-month');
    fBenefitMonth.appendChild(benefitMoInp);

    const fOffice = el(doc, 'label', 'ops-field');
    fOffice.appendChild(el(doc, 'span', 'ops-label', 'Văn phòng *'));
    const officeSel = doc.createElement('select');
    officeSel.className = 'ops-select';
    officeSel.setAttribute('data-field', 'office-code');
    for (const ofOpt of OFFICE_CODE_OPTIONS) {
      const o = doc.createElement('option');
      o.value = ofOpt.value;
      o.textContent = ofOpt.label;
      officeSel.appendChild(o);
    }
    fOffice.appendChild(officeSel);

    const fParty = el(doc, 'label', 'ops-field');
    fParty.appendChild(el(doc, 'span', 'ops-label', 'Người nhận *'));
    const partyInp = doc.createElement('input');
    partyInp.type = 'text';
    partyInp.className = 'ops-input';
    partyInp.placeholder = 'VD: Chủ nhà văn phòng, Facebook Ads, Nhân sự...';
    partyInp.setAttribute('data-field', 'receiver-name');
    fParty.appendChild(partyInp);
    grid2b.append(fBenefitMonth, fOffice, fParty);
    form.appendChild(grid2b);

    const grid2c = el(doc, 'div', 'ops-grid-3');
    const fCat30Opex = el(doc, 'label', 'ops-field');
    fCat30Opex.appendChild(el(doc, 'span', 'ops-label', '30 Mục Thu/Chi (chỉ chiều Chi · OUT)'));
    const cat30OpexSel = doc.createElement('select');
    cat30OpexSel.className = 'ops-select';
    cat30OpexSel.setAttribute('data-field', 'category30');
    for (const c30 of filterDrawerCategories30ByDirection('OUT')) {
      const o = doc.createElement('option');
      o.value = c30.id;
      o.textContent = c30.label;
      cat30OpexSel.appendChild(o);
    }
    fCat30Opex.appendChild(cat30OpexSel);

    const fPeriods = el(doc, 'label', 'ops-field');
    fPeriods.appendChild(el(doc, 'span', 'ops-label', 'Số kỳ phân bổ (tháng)'));
    const periodsInp = doc.createElement('input');
    periodsInp.type = 'number';
    periodsInp.min = '1';
    periodsInp.max = '36';
    periodsInp.value = '1';
    periodsInp.className = 'ops-input';
    periodsInp.setAttribute('data-field', 'allocation-periods');
    fPeriods.appendChild(periodsInp);

    const fStartMo = el(doc, 'label', 'ops-field');
    fStartMo.appendChild(el(doc, 'span', 'ops-label', 'Tháng bắt đầu phân bổ'));
    const startMoInp = doc.createElement('input');
    startMoInp.type = 'month';
    startMoInp.className = 'ops-input';
    startMoInp.value = currentYmIso();
    startMoInp.setAttribute('data-field', 'allocation-start-month');
    fStartMo.appendChild(startMoInp);
    grid2c.append(fCat30Opex, fPeriods, fStartMo);
    form.appendChild(grid2c);

    const fOpexReserveFund = el(doc, 'label', 'ops-field');
    fOpexReserveFund.setAttribute('data-reserve-fund-field-wrap', 'true');
    fOpexReserveFund.hidden = true;
    fOpexReserveFund.appendChild(el(doc, 'span', 'ops-label', 'Quỹ dự phòng (nạp động) *'));
    const opexReserveFundSel = doc.createElement('select');
    opexReserveFundSel.className = 'ops-select';
    opexReserveFundSel.setAttribute('data-field', 'reserve-fund-code');
    populateReserveFundSelect(doc, opexReserveFundSel, DEFAULT_DRAWER_RESERVE_FUNDS);
    fOpexReserveFund.appendChild(opexReserveFundSel);
    form.appendChild(fOpexReserveFund);

    let opexReserveFundsLoaded = false;
    const syncOpexReserveFundField = () => {
      const isRf = String(cat30OpexSel.value || '').trim().toUpperCase() === 'QUY_DU_PHONG';
      fOpexReserveFund.hidden = !isRf;
      if (isRf && !opexReserveFundsLoaded) {
        opexReserveFundsLoaded = true;
        loadDynamicReserveFundsCatalog(ctx.client, {}).then((list) => {
          if (!destroyed) populateReserveFundSelect(doc, opexReserveFundSel, list);
        }).catch(() => { opexReserveFundsLoaded = false; });
      }
    };
    cat30OpexSel.addEventListener('change', syncOpexReserveFundField);
    syncOpexReserveFundField();

    const allocHint = el(doc, 'div', 'ops-help', 'Phân bổ 1 kỳ (ghi nhận toàn bộ vào Tháng hưởng).');
    allocHint.setAttribute('data-allocation-preview', 'true');
    const refreshOpexAllocHint = () => {
      const pCount = Math.max(1, Math.min(36, Math.floor(Number(periodsInp.value) || 1)));
      const parsed = parseStrictVndInput(amtInp.value, { allowEmpty: true });
      const totalAmt = parsed.ok && !parsed.isEmpty ? parsed.value : 0;
      if (pCount <= 1) {
        allocHint.textContent = 'Phân bổ 1 kỳ (ghi nhận toàn bộ vào Tháng hưởng).';
      } else {
        const perPeriod = Math.floor(totalAmt / pCount);
        allocHint.textContent = `Phân bổ ${pCount} kỳ x ${formatVnd(perPeriod)}/tháng, bắt đầu từ ${startMoInp.value || benefitMoInp.value}.`;
      }
    };
    periodsInp.addEventListener('input', refreshOpexAllocHint);
    startMoInp.addEventListener('change', refreshOpexAllocHint);
    amtInp.addEventListener('input', refreshOpexAllocHint);
    form.appendChild(allocHint);

    const grid3 = el(doc, 'div', 'ops-grid-3');
    const fAccGrp = el(doc, 'label', 'ops-field');
    fAccGrp.appendChild(el(doc, 'span', 'ops-label', 'Nguồn / Đích tiền (4 nguồn thực · tách Bù trừ NCC) *'));
    const accGrpSel = doc.createElement('select');
    accGrpSel.className = 'ops-select';
    accGrpSel.setAttribute('data-field', 'opex-account-group');
    populateSourceSelectWithSeparation(doc, accGrpSel, { qrOrCtvOnly: false });
    fAccGrp.appendChild(accGrpSel);

    const fMethod = el(doc, 'label', 'ops-field');
    fMethod.appendChild(el(doc, 'span', 'ops-label', 'Hình thức chi'));
    const methodSel = doc.createElement('select');
    methodSel.className = 'ops-select';
    [
      { v: 'bank_transfer', t: 'Chuyển khoản ngân hàng' },
      { v: 'cash', t: 'Tiền mặt tại quỹ' }
    ].forEach((m) => {
      const o = doc.createElement('option');
      o.value = m.v;
      o.textContent = m.t;
      methodSel.appendChild(o);
    });
    fMethod.appendChild(methodSel);

    const fAcc = el(doc, 'label', 'ops-field');
    fAcc.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản / Quỹ chi tiết'));
    const accSel = doc.createElement('select');
    accSel.className = 'ops-select';
    const defOpt = doc.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'Quỹ mặc định Times Travel';
    accSel.appendChild(defOpt);
    for (const acc of getConfiguredBankAccounts(ctx)) {
      const o = doc.createElement('option');
      o.value = acc.value;
      o.textContent = acc.label;
      accSel.appendChild(o);
    }
    fAcc.appendChild(accSel);
    grid3.append(fAccGrp, fMethod, fAcc);
    form.appendChild(grid3);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Nội dung chi phí vận hành *'));
    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.placeholder = 'VD: Tiền thuê văn phòng tháng 12, chạy quảng cáo...';
    fReason.appendChild(reasonInp);
    form.appendChild(fReason);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const saveBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', 'Lưu phiếu chi vận hành');
    saveBtn.type = 'submit';
    saveBtn.disabled = busy;
    actions.appendChild(saveBtn);
    form.appendChild(actions);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy) return;
      errBox.hidden = true;
      const parsedAmt = parseStrictVndInput(amtInp.value, { allowEmpty: false });
      if (!parsedAmt.ok) {
        errBox.textContent = parsedAmt.message || 'Định dạng số tiền VND không hợp lệ.';
        errBox.hidden = false;
        return;
      }
      const amount = parsedAmt.value;
      const partyName = partyInp.value.trim();
      const reason = reasonInp.value.trim();
      if (!Number.isFinite(amount) || amount <= 0) {
        errBox.textContent = 'Vui lòng nhập số tiền dương hợp lệ.';
        errBox.hidden = false;
        return;
      }
      if (!partyName || !reason) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Người nhận và Nội dung chi phí.';
        errBox.hidden = false;
        return;
      }
      const chosenOpexCat30 = String(cat30OpexSel.value || '').trim();
      const chosenOpexRfCode = chosenOpexCat30 === 'QUY_DU_PHONG'
        ? String(opexReserveFundSel.value || '').trim().toUpperCase()
        : '';
      if (chosenOpexCat30 === 'QUY_DU_PHONG' && !chosenOpexRfCode) {
        errBox.textContent = 'Vui lòng chọn Quỹ dự phòng tương ứng.';
        errBox.hidden = false;
        return;
      }
      busy = true;
      saveBtn.disabled = true;
      try {
        await ctx.client.createVoucher({
          voucherType: 'PC',
          voucherScope: 'operating_expense',
          businessCategory: grpSel.value,
          opexGroup: grpSel.value,
          category30: chosenOpexCat30,
          ...(chosenOpexRfCode ? { reserveFundCode: chosenOpexRfCode, dpCode: chosenOpexRfCode } : {}),
          accountGroup: accGrpSel.value,
          fundAccountGroup: accGrpSel.value,
          orderCode: '',
          amount,
          voucherDate: dateInp.value || todayIso(),
          documentDate: dateInp.value || todayIso(),
          paymentDate: payDateInp.value || dateInp.value || todayIso(),
          benefitMonth: benefitMoInp.value || currentYmIso(),
          branchOffice: officeSel.value || 'VPDN',
          officeCode: officeSel.value || 'VPDN',
          allocationPeriods: Math.max(1, Math.min(36, Math.floor(Number(periodsInp.value) || 1))),
          allocationStartMonth: startMoInp.value || benefitMoInp.value || currentYmIso(),
          partyName,
          receiverName: partyName,
          paymentMethod: accGrpSel.value === 'SUPPLIER_FUND_OFFSET' ? 'supplier_fund' : methodSel.value,
          bankAccount: accSel.value,
          reason
        });
        toast('Đã lưu phiếu chi phí vận hành.', 'success');
        showOpexForm = false;
        await loadAll();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu phiếu chi vận hành.';
        errBox.hidden = false;
      } finally {
        busy = false;
        saveBtn.disabled = false;
      }
    });

    return form;
  }

  function buildPeriodCloseForm() {
    const form = el(doc, 'form', 'ops-card ops-fin-voucher-form');
    form.setAttribute('data-opex-close-form', 'true');

    const head = el(doc, 'div', 'ops-dash-card-head');
    head.appendChild(el(doc, 'h3', 'ops-section-title', 'Chốt sổ Chi phí vận hành theo Ngày / Kỳ'));
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      showCloseForm = false;
      render();
    });
    head.appendChild(closeBtn);
    form.appendChild(head);

    const grid = el(doc, 'div', 'ops-grid-2');
    const fType = el(doc, 'label', 'ops-field');
    fType.appendChild(el(doc, 'span', 'ops-label', 'Loại chốt sổ'));
    const typeSel = doc.createElement('select');
    typeSel.className = 'ops-select';
    [
      { v: 'period', t: 'Chốt theo tháng / kỳ (YYYY-MM)' },
      { v: 'day', t: 'Chốt theo ngày (YYYY-MM-DD)' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.v;
      o.textContent = opt.t;
      typeSel.appendChild(o);
    });
    fType.appendChild(typeSel);

    const fKey = el(doc, 'label', 'ops-field');
    fKey.appendChild(el(doc, 'span', 'ops-label', 'Mã kỳ chốt *'));
    const keyInp = doc.createElement('input');
    keyInp.type = 'text';
    keyInp.className = 'ops-input';
    keyInp.value = currentYmIso();
    keyInp.placeholder = 'VD: 2026-12 hoặc 2026-12-20';
    fKey.appendChild(keyInp);

    typeSel.addEventListener('change', () => {
      keyInp.value = typeSel.value === 'day' ? todayIso() : currentYmIso();
    });
    grid.append(fType, fKey);
    form.appendChild(grid);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú chốt sổ (tùy chọn)'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.placeholder = 'VD: Đã đối chiếu đủ hóa đơn chi phí cố định tháng...';
    fNote.appendChild(noteInp);
    form.appendChild(fNote);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const submitBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận chốt kỳ chi phí');
    submitBtn.type = 'submit';
    submitBtn.disabled = busy;
    actions.appendChild(submitBtn);
    form.appendChild(actions);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy) return;
      errBox.hidden = true;
      const periodKey = keyInp.value.trim();
      if (!periodKey) {
        errBox.textContent = 'Vui lòng nhập ngày hoặc tháng cần chốt.';
        errBox.hidden = false;
        return;
      }
      busy = true;
      submitBtn.disabled = true;
      try {
        const res = await ctx.client.closeOperatingPeriod({
          closureType: typeSel.value,
          periodKey,
          note: noteInp.value.trim()
        });
        const total = res?.closure?.totalOpex ?? 0;
        toast(`Đã chốt sổ chi phí vận hành kỳ ${periodKey} (Tổng: ${formatVnd(total)}).`, 'success');
        showCloseForm = false;
        await loadAll();
      } catch (err) {
        errBox.textContent = err?.message || 'Chốt sổ thất bại.';
        errBox.hidden = false;
      } finally {
        busy = false;
        submitBtn.disabled = false;
      }
    });
    return form;
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    const head = el(doc, 'div', 'ops-fin-page-head');
    const hLeft = el(doc, 'div', '');
    hLeft.append(
      el(doc, 'p', 'ops-dash-eyebrow', 'TÀI CHÍNH · CHỨNG TỪ & VẬN HÀNH'),
      el(doc, 'h1', 'ops-page-title', 'Phiếu thu/chi NCC & Chi phí vận hành'),
      el(doc, 'p', 'ops-page-sub', 'Tách biệt rạch ròi Phiếu thu/Trả NCC theo đơn (order_payment) và Chi phí vận hành 4 nhóm (operating_expense).')
    );

    const hRight = el(doc, 'div', 'ops-fin-head-actions');
    if (canCreate) {
      const addOpexBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', '+ Lập chi phí vận hành');
      addOpexBtn.type = 'button';
      addOpexBtn.setAttribute('data-action', 'open-opex-form');
      addOpexBtn.addEventListener('click', () => {
        showOpexForm = !showOpexForm;
        showCloseForm = false;
        render();
      });
      hRight.appendChild(addOpexBtn);
    }
    if (canClosePeriod) {
      const closeBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Chốt kỳ chi phí');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-action', 'open-close-period');
      closeBtn.addEventListener('click', () => {
        showCloseForm = !showCloseForm;
        showOpexForm = false;
        render();
      });
      hRight.appendChild(closeBtn);
    }
    const refBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refBtn.type = 'button';
    refBtn.addEventListener('click', () => loadAll());
    hRight.appendChild(refBtn);

    head.append(hLeft, hRight);
    root.appendChild(head);

    if (!canCreate) {
      const roBanner = el(doc, 'div', 'ops-alert ops-alert-blue', 'Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu).');
      roBanner.setAttribute('data-readonly-finance', 'true');
      roBanner.style.marginBottom = '0';
      root.appendChild(roBanner);
    }

    if (loadError) {
      root.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải chứng từ: ${loadError}`));
      return;
    }

    // 4-group OpEx KPI strip
    const opexByGroup = summary.operatingExpensesByGroup || {};
    const kpi4 = el(doc, 'div', 'ops-fin-kpi-4');
    for (const opt of OPEX_GROUP_OPTIONS) {
      const card = el(doc, 'div', 'ops-fin-stat-card');
      card.append(
        el(doc, 'div', 'ops-fin-stat-lbl', opt.label),
        el(doc, 'div', 'ops-fin-stat-val', formatVnd(opexByGroup[opt.value] || 0)),
        el(doc, 'div', 'ops-fin-stat-meta', 'Chi phí vận hành (OpEx)')
      );
      kpi4.appendChild(card);
    }
    root.appendChild(kpi4);

    if (showOpexForm && canCreate) {
      root.appendChild(buildOpexCreateForm());
    }
    if (showCloseForm && canClosePeriod) {
      root.appendChild(buildPeriodCloseForm());
    }

    // Scope filter tabs
    const scopeTabs = el(doc, 'div', 'ops-tabs');
    [
      { key: 'all', label: `Tất cả (${vouchers.length})` },
      { key: 'order_payment', label: 'Thu / Trả NCC theo đơn' },
      { key: 'operating_expense', label: 'Chi phí vận hành (4 nhóm)' }
    ].forEach((tab) => {
      const b = el(doc, 'button', `ops-tab-btn${activeScopeTab === tab.key ? ' is-active' : ''}`, tab.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        activeScopeTab = tab.key;
        render();
      });
      scopeTabs.appendChild(b);
    });
    root.appendChild(scopeTabs);

    const visible = vouchers.filter((v) => {
      const vt = normalizeVoucherType(v);
      if (!canSeeActualPaid && (vt === 'PC' || vt === 'CQ')) return false;
      if (activeScopeTab === 'all') return true;
      const isOpex = vt === 'PC' && v.voucherScope === 'operating_expense' && !v.orderCode;
      if (activeScopeTab === 'operating_expense') return isOpex;
      return !isOpex;
    });

    const tblCard = el(doc, 'section', 'ops-card');
    if (!visible.length) {
      tblCard.appendChild(el(doc, 'div', 'ops-fin-empty', 'Chưa có chứng từ nào trong nhóm này.'));
    } else {
      const wrap = el(doc, 'div', 'ops-fin-table-wrap');
      const tbl = el(doc, 'table', 'ops-fin-table');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      ['Số phiếu', 'Phân loại', 'Đơn / Nhóm OpEx', 'Đối tượng & Lý do', 'Ngày', 'Số tiền', 'PDF'].forEach((h, i) => {
        hr.appendChild(el(doc, 'th', i === 5 ? 'is-num' : '', h));
      });
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const v of visible) {
        const vt = normalizeVoucherType(v);
        const isOpex = vt === 'PC' && v.voucherScope === 'operating_expense' && !v.orderCode;
        const tr = doc.createElement('tr');
        tr.appendChild(el(doc, 'td', '', v.voucherNo || '-'));

        const tdType = doc.createElement('td');
        const badgeTone = isOpex
          ? 'is-amber'
          : (vt === 'PTC' ? 'is-amber' : (vt === 'PT' ? 'is-green' : (vt === 'ADJ' ? 'is-brand' : 'is-blue')));
        const badgeTxt = isOpex
          ? 'PC · Vận hành'
          : (vt === 'PTC'
            ? 'PTC · Thu chờ'
            : (vt === 'CQ'
              ? 'CQ · Chuyển quỹ'
              : (vt === 'PT' ? 'PT · Thu đơn' : (vt === 'ADJ' ? 'ADJ · Điều chỉnh' : 'PC · Trả NCC'))));
        tdType.appendChild(el(doc, 'span', `ops-fin-badge ${badgeTone}`, badgeTxt));
        tr.appendChild(tdType);

        const tdScope = doc.createElement('td');
        if (isOpex) {
          tdScope.textContent = OPEX_GROUP_LABEL_MAP[v.opexGroup] || v.expenseCategory || 'Chi phí vận hành';
        } else if (v.orderCode) {
          const ordBtn = el(doc, 'button', 'ops-comm-order-link', v.orderCode);
          ordBtn.type = 'button';
          ordBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(v.orderCode));
          tdScope.appendChild(ordBtn);
        } else {
          tdScope.textContent = '-';
        }
        tr.appendChild(tdScope);

        const tdReason = doc.createElement('td');
        tdReason.append(
          el(doc, 'div', 'ops-bi-sup-name', v.partyName || v.payerName || v.receiverName || '-'),
          el(doc, 'div', 'ops-comm-cell-sub', v.reason || '')
        );
        tr.appendChild(tdReason);

        tr.appendChild(el(doc, 'td', '', formatShortDate(v.voucherDate || v.createdAt)));
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(vt === 'ADJ' ? (v.signedAmount ?? v.amount) : v.amount, { showPlus: vt === 'ADJ' })));

        const tdPdf = doc.createElement('td');
        if (isVoucherPdfExportable(v)) {
          const pBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'PDF');
          pBtn.type = 'button';
          pBtn.addEventListener('click', () => handleExportPdf(v));
          tdPdf.appendChild(pBtn);
        } else if (vt === 'PT') {
          const unvBadge = el(doc, 'span', 'ops-status-badge ops-status-cancelled', UNVERIFIED_RECEIPT_LABEL);
          unvBadge.setAttribute('data-unverified-receipt', 'true');
          tdPdf.appendChild(unvBadge);
        } else {
          tdPdf.appendChild(el(doc, 'span', 'ops-help', '—'));
        }
        tr.appendChild(tdPdf);

        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      tblCard.appendChild(wrap);
    }
    root.appendChild(tblCard);

    // Closed operating periods history
    if (closures.length > 0) {
      const clCard = el(doc, 'section', 'ops-card');
      clCard.appendChild(el(doc, 'h2', 'ops-section-title', 'Lịch sử chốt sổ Chi phí vận hành'));
      const list = el(doc, 'div', 'ops-fin-voucher-list');
      list.style.marginTop = '10px';
      for (const c of closures.slice(0, 12)) {
        const row = el(doc, 'div', 'ops-fin-voucher-item');
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', `${c.closureType === 'day' ? 'Chốt ngày' : 'Chốt kỳ'} ${c.periodKey}`),
          el(doc, 'div', 'ops-fin-voucher-meta', `Người chốt: ${c.closedByName || c.closedBy || '-'} \u00b7 ${c.voucherCount || 0} phiếu${c.note ? ` \u00b7 ${c.note}` : ''}`)
        );
        const right = el(doc, 'strong', '', formatVnd(c.totalOpex || 0));
        row.append(left, right);
        list.appendChild(row);
      }
      clCard.appendChild(list);
      root.appendChild(clCard);
    }
  }

  await loadAll();
  return () => {
    destroyed = true;
  };
}

/**
 * Finance Hub Sub-tab 5: Chỉ tiêu KPI theo Mã NV (NVxxx).
 * Strictly adheres to [31.1] B: ZERO manual sync button on UI; background read-through populates data automatically.
 * Clearly distinguishes missing period ("Chưa có dữ liệu KPI kỳ này") vs unassigned staff ("Chưa giao KPI").
 */
export async function renderOpsKpiTargetsView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const isPersonaReadOnly = Boolean(actor.pilotPersonaActive || actor.isPersonaReadOnly === true);
  let serverCanEdit = null;
  const canEdit = () => Boolean(
    !isPersonaReadOnly
    && serverCanEdit !== false
    && (actor.isSuperAdmin || actor.isFounderViewer || actor.isFounder || actor.isManager || actor.isAdmin)
  );

  let destroyed = false;
  let ym = params?.ym || currentYmIso();
  let loading = true;
  let saving = false;
  let loadError = '';
  let rows = [];
  let updatedMeta = '';
  let periodHasData = false;
  let periodMessage = '';
  let kpiSourceState = 'never';
  let branchScopeLabel = '';
  let manualAddMode = false;

  hostEl.innerHTML = '';
  const root = el(doc, 'div', 'ops-fin-view');
  root.setAttribute('data-ops-finance-subtab', 'kpi');
  hostEl.appendChild(root);

  function normalizeKpiValue(rawVal) {
    if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') return null;
    const n = Number(String(rawVal).replace(/[.,\sđvnd]/gi, ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n);
  }

  async function loadKpi() {
    if (destroyed) return;
    loading = true;
    loadError = '';
    manualAddMode = false;
    root.innerHTML = '<div class="ops-loading-box">Đang tải bảng chỉ tiêu KPI theo Mã nhân viên...</div>';
    try {
      const res = await ctx.client.listKpiTargets({ ym });
      if (destroyed) return;
      serverCanEdit = typeof res?.canEdit === 'boolean' ? res.canEdit : null;

      // Support both object map ({ "003": {...} }) and array ([{ staffId: "003", ... }]) while preserving leading zeros
      const targetsMap = {};
      if (Array.isArray(res?.targets)) {
        for (const item of res.targets) {
          const sid = String(item?.staffId ?? '').trim().toUpperCase();
          if (sid) targetsMap[sid] = item;
        }
      } else if (res?.targets && typeof res.targets === 'object') {
        for (const [k, item] of Object.entries(res.targets)) {
          const sid = String(item?.staffId ?? k ?? '').trim().toUpperCase();
          if (sid) targetsMap[sid] = item;
        }
      }

      const staffList = Array.isArray(res?.staffList) ? res.staffList : [];
      updatedMeta = res?.updatedAt ? `Cập nhật gần nhất: ${formatShortDate(res.updatedAt)}${res.updatedBy ? ` (${res.updatedBy})` : ''}` : '';

      const merged = new Map();
      for (const s of staffList) {
        const sid = String(s?.staffId ?? '').trim().toUpperCase();
        if (!sid) continue;
        const existing = targetsMap[sid] || {};
        const kpiVal = normalizeKpiValue(existing.kpiTargetVnd ?? existing.targetProfitVnd);
        merged.set(sid, {
          staffId: sid,
          staffName: s.staffName || existing.staffName || '',
          staffEmail: s.staffEmail || existing.staffEmail || '',
          branchCode: s.branchCode || existing.branchCode || 'VPĐN',
          kpiTargetVnd: kpiVal,
          targetProfitVnd: kpiVal === null ? '' : kpiVal,
          targetOrdersCount: existing.targetOrdersCount ?? '',
          note: existing.note || '',
          _hasVndError: false
        });
      }
      for (const [sid, t] of Object.entries(targetsMap)) {
        const cleanSid = String(sid || '').trim().toUpperCase();
        if (!cleanSid || merged.has(cleanSid)) continue;
        const kpiVal = normalizeKpiValue(t?.kpiTargetVnd ?? t?.targetProfitVnd);
        merged.set(cleanSid, {
          staffId: cleanSid,
          staffName: t?.staffName || '',
          staffEmail: t?.staffEmail || '',
          branchCode: t?.branchCode || 'VPĐN',
          kpiTargetVnd: kpiVal,
          targetProfitVnd: kpiVal === null ? '' : kpiVal,
          targetOrdersCount: t?.targetOrdersCount ?? '',
          note: t?.note || '',
          _hasVndError: false
        });
      }
      rows = Array.from(merged.values()).sort((a, b) => a.staffId.localeCompare(b.staffId));

      const assignedCount = rows.filter((r) => r.kpiTargetVnd !== null && r.kpiTargetVnd > 0).length;
      periodHasData = typeof res?.periodHasData === 'boolean' ? res.periodHasData : (assignedCount > 0);
      periodMessage = String(
        res?.periodMessage || (periodHasData ? '' : 'Chưa có dữ liệu KPI kỳ này')
      ).trim();
      kpiSourceState = String(
        res?.kpiSourceState || res?.syncMeta?.status || (periodHasData ? 'synced' : 'never')
      ).trim().toLowerCase();
      branchScopeLabel = String(
        res?.branchCode || (actor.isManager && !actor.isSuperAdmin ? (actor.branchCode || actor.branch || '') : '')
      ).trim();

      loading = false;
      render();
    } catch (err) {
      if (destroyed) return;
      loading = false;
      loadError = err?.message || 'Lỗi tải chỉ tiêu KPI';
      render();
    }
  }

  async function handleSave() {
    if (saving || !canEdit()) return;
    // Strict VND validation across all rows before saving
    for (const r of rows) {
      if (!String(r.staffId || '').trim()) continue;
      if (r._hasVndError) {
        toast(`Chỉ tiêu KPI của mã ${r.staffId} có định dạng tiền không hợp lệ.`, 'error');
        return;
      }
      const parsed = parseStrictVndInput(r.targetProfitVnd, { allowEmpty: true });
      if (!parsed.ok) {
        toast(`Mã ${r.staffId}: ${parsed.message}`, 'error');
        return;
      }
    }

    saving = true;
    render();
    try {
      const payload = rows
        .filter((r) => String(r.staffId || '').trim())
        .map((r) => {
          const parsed = parseStrictVndInput(r.targetProfitVnd, { allowEmpty: true });
          const cleanVnd = parsed.ok && !parsed.isEmpty && parsed.value > 0 ? parsed.value : null;
          return {
            staffId: String(r.staffId || '').trim().toUpperCase(),
            staffName: String(r.staffName || '').trim(),
            staffEmail: String(r.staffEmail || '').trim().toLowerCase(),
            branchCode: String(r.branchCode || '').trim(),
            kpiTargetVnd: cleanVnd,
            targetProfitVnd: cleanVnd,
            targetOrdersCount: r.targetOrdersCount === '' || r.targetOrdersCount === null ? null : Math.max(0, Math.round(Number(r.targetOrdersCount) || 0)),
            note: String(r.note || '').trim()
          };
        });
      await ctx.client.saveKpiTargets({ ym, targets: payload });
      toast(`Đã lưu chỉ tiêu KPI tháng ${ym} thành công.`, 'success');
      await loadKpi();
    } catch (err) {
      toast(`Lưu KPI thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      saving = false;
      if (!destroyed) render();
    }
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    const editable = canEdit();
    const assignedCount = rows.filter((r) => r.kpiTargetVnd !== null && r.kpiTargetVnd > 0).length;
    const unassignedCount = rows.length - assignedCount;

    const head = el(doc, 'div', 'ops-fin-page-head');
    const hLeft = el(doc, 'div', '');
    hLeft.append(
      el(doc, 'p', 'ops-dash-eyebrow', 'TÀI CHÍNH · CHỈ TIÊU KPI'),
      el(doc, 'h1', 'ops-page-title', 'Chỉ tiêu KPI theo Mã nhân viên'),
      el(doc, 'p', 'ops-page-sub', 'Ghép theo Kỳ (YYYY-MM) + Mã nhân viên (giữ số 0 đầu). Nhân viên chưa được giao hiển thị "Chưa giao KPI" (không hiển thị 0).')
    );

    const hRight = el(doc, 'div', 'ops-fin-head-actions');
    const ymInp = doc.createElement('input');
    ymInp.type = 'month';
    ymInp.className = 'ops-input';
    ymInp.style.width = '160px';
    ymInp.value = ym;
    ymInp.setAttribute('aria-label', 'Chọn tháng KPI');
    ymInp.addEventListener('change', () => {
      if (ymInp.value) {
        ym = ymInp.value;
        loadKpi();
      }
    });
    hRight.appendChild(ymInp);

    if (editable) {
      const addRowBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', '+ Thêm Mã NV');
      addRowBtn.type = 'button';
      addRowBtn.addEventListener('click', () => {
        manualAddMode = true;
        rows.push({
          staffId: '',
          staffName: '',
          staffEmail: '',
          branchCode: branchScopeLabel || 'VPĐN',
          kpiTargetVnd: null,
          targetProfitVnd: '',
          targetOrdersCount: '',
          note: '',
          _hasVndError: false
        });
        render();
      });

      const saveBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', saving ? 'Đang lưu...' : 'Lưu chỉ tiêu KPI');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'save-kpi');
      saveBtn.disabled = saving || loading;
      saveBtn.addEventListener('click', () => handleSave());

      hRight.append(addRowBtn, saveBtn);
    }

    head.append(hLeft, hRight);
    root.appendChild(head);

    if (isPersonaReadOnly) {
      const roBanner = el(doc, 'div', 'ops-alert ops-alert-blue', 'Chế độ Xem thử vai (Persona) — chỉ xem chỉ tiêu KPI.');
      roBanner.setAttribute('data-readonly-kpi', 'true');
      roBanner.style.marginBottom = '0';
      root.appendChild(roBanner);
    }

    if (loadError) {
      root.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', `Lỗi tải KPI: ${loadError}`));
      return;
    }

    const card = el(doc, 'section', 'ops-card');

    if (!periodHasData && !manualAddMode) {
      const emptyBox = el(doc, 'div', 'ops-fin-kpi-empty-box');
      emptyBox.setAttribute('data-kpi-period-empty', 'true');
      emptyBox.append(
        el(doc, 'div', 'ops-fin-kpi-empty-title', periodMessage || 'Chưa có dữ liệu KPI kỳ này'),
        el(doc, 'p', 'ops-help', `Tháng ${ym} chưa có dữ liệu KPI. Hệ thống không hiển thị số 0 và không lấy lại chỉ tiêu của tháng trước.`)
      );
      if ((kpiSourceState === 'source_access_denied' || kpiSourceState === 'error') && (actor.isSuperAdmin || actor.isManager || actor.isStrictAccountant)) {
        emptyBox.appendChild(el(
          doc,
          'p',
          'ops-help',
          'Nguồn File KPI chưa hoàn tất đồng bộ nền (kiểm tra quyền đọc Service Account hoặc Bridge).'
        ));
      }
      card.appendChild(emptyBox);
    } else {
      const metaStrip = el(doc, 'div', 'ops-fin-card-top');
      metaStrip.style.marginBottom = '10px';
      const summaryParts = [`Kỳ ${ym}`, `${assignedCount} NV đã giao KPI`];
      if (unassignedCount > 0) summaryParts.push(`${unassignedCount} NV Chưa giao KPI`);
      if (branchScopeLabel) summaryParts.push(`Chi nhánh: ${branchScopeLabel}`);
      metaStrip.appendChild(el(doc, 'strong', 'ops-help', summaryParts.join(' · ')));
      if (updatedMeta) {
        metaStrip.appendChild(el(doc, 'span', 'ops-help', updatedMeta));
      }
      card.appendChild(metaStrip);

      const wrap = el(doc, 'div', 'ops-fin-table-wrap');
      const tbl = el(doc, 'table', 'ops-fin-table');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      ['Mã NV', 'Nhân viên & Email', 'Chi nhánh', 'Chỉ tiêu KPI tháng (VND)', 'Chỉ tiêu số đơn', 'Ghi chú'].forEach((h) => {
        hr.appendChild(el(doc, 'th', '', h));
      });
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      rows.forEach((row) => {
        const tr = doc.createElement('tr');
        const isUnassigned = row.kpiTargetVnd === null || row.kpiTargetVnd === undefined || row.kpiTargetVnd <= 0;

        const tdId = doc.createElement('td');
        const idInp = doc.createElement('input');
        idInp.type = 'text';
        idInp.className = 'ops-input';
        idInp.style.minWidth = '88px';
        idInp.placeholder = 'VD: 003 / NV001';
        idInp.value = row.staffId;
        idInp.disabled = !editable;
        idInp.addEventListener('input', () => { row.staffId = idInp.value.toUpperCase(); });
        tdId.appendChild(idInp);

        const tdName = doc.createElement('td');
        const nmInp = doc.createElement('input');
        nmInp.type = 'text';
        nmInp.className = 'ops-input';
        nmInp.placeholder = 'Họ tên nhân viên';
        nmInp.value = row.staffName;
        nmInp.disabled = !editable;
        nmInp.addEventListener('input', () => { row.staffName = nmInp.value; });
        const emSub = el(doc, 'div', 'ops-comm-cell-sub', row.staffEmail || '');
        tdName.append(nmInp, emSub);

        const tdBr = doc.createElement('td');
        const brSel = doc.createElement('select');
        brSel.className = 'ops-select';
        brSel.disabled = !editable;
        ['VPĐN', 'VPPT', 'VPHN', 'ONLINE'].forEach((bc) => {
          const o = doc.createElement('option');
          o.value = bc;
          o.textContent = bc;
          if (row.branchCode === bc) o.selected = true;
          brSel.appendChild(o);
        });
        brSel.addEventListener('change', () => { row.branchCode = brSel.value; });
        tdBr.appendChild(brSel);

        const tdProfit = doc.createElement('td');
        const statusPill = el(doc, 'span', 'ops-fin-kpi-unassigned-pill', 'Chưa giao KPI');
        statusPill.setAttribute('data-kpi-status', 'unassigned');
        statusPill.hidden = !isUnassigned;

        if (editable) {
          const pInp = doc.createElement('input');
          pInp.type = 'text';
          pInp.inputMode = 'numeric';
          pInp.className = 'ops-input';
          pInp.placeholder = 'Chưa giao KPI';
          pInp.value = isUnassigned ? '' : formatVndNumberDots(row.kpiTargetVnd);
          const pErrEl = el(doc, 'div', 'ops-fin-vnd-err');
          pErrEl.hidden = true;
          bindVndMoneyInput(pInp, {
            allowEmpty: true,
            errorEl: pErrEl,
            onValidChange: (val, { isEmpty }) => {
              row._hasVndError = false;
              const hasVal = !isEmpty && Number.isFinite(val) && val > 0;
              row.kpiTargetVnd = hasVal ? val : null;
              row.targetProfitVnd = hasVal ? val : '';
              statusPill.hidden = hasVal;
            },
            onError: () => {
              row._hasVndError = true;
            }
          });
          tdProfit.append(pInp, statusPill, pErrEl);
        } else if (isUnassigned) {
          tdProfit.appendChild(statusPill);
        } else {
          tdProfit.appendChild(el(doc, 'strong', '', formatVnd(row.kpiTargetVnd)));
        }

        const tdOrd = doc.createElement('td');
        const oInp = doc.createElement('input');
        oInp.type = 'number';
        oInp.min = '0';
        oInp.className = 'ops-input';
        oInp.style.minWidth = '84px';
        oInp.placeholder = 'Tùy chọn';
        oInp.value = row.targetOrdersCount === null || row.targetOrdersCount === undefined ? '' : String(row.targetOrdersCount);
        oInp.disabled = !editable;
        oInp.addEventListener('input', () => { row.targetOrdersCount = oInp.value; });
        tdOrd.appendChild(oInp);

        const tdNote = doc.createElement('td');
        const nInp = doc.createElement('input');
        nInp.type = 'text';
        nInp.className = 'ops-input';
        nInp.placeholder = 'Ghi chú';
        nInp.value = row.note || '';
        nInp.disabled = !editable;
        nInp.addEventListener('input', () => { row.note = nInp.value; });
        tdNote.appendChild(nInp);

        tr.append(tdId, tdName, tdBr, tdProfit, tdOrd, tdNote);
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      card.appendChild(wrap);
    }
    root.appendChild(card);
  }

  await loadKpi();
  return () => {
    destroyed = true;
  };
}
