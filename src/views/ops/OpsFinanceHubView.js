/**
 * Times Travel CTV v6.8.36 — Finance Hub 4-Zone Architecture (#21, #19, #22, #23)
 * File: src/views/ops/OpsFinanceHubView.js
 * Exports:
 *   - FINANCE_HUB_4_ZONES
 *   - canViewDirectorDebtUi(actor)
 *   - classifyDueStatusVn(dueDateIso, nowMs)
 *   - canActorReceivePaymentDueReminder(actor)
 *   - mountOpsFinanceHubView(host, ctx = {}, params = {})
 *   - renderOpsFinanceHubView (alias)
 * Design contract (v6.8.36):
 *   - Exact 4 approved top zones (#21):
 *       1) Đối soát (default/primary; embeds Hóa đơn VAT cleanly as sub-tab without a 5th top zone;
 *          keeps legacy section='invoices' route alias opening Đối soát -> Hóa đơn VAT)
 *       2) Công nợ (embeds Công nợ Giám đốc as dedicated sub-tab visible ONLY to Accountant & Founder;
 *          completely hidden for Sales/CTV)
 *       3) Lương & hoa hồng (Commissions + Web Payroll/Insurance & Multi-period Cost Allocation helper)
 *       4) Báo cáo (strictly READ-ONLY aggregation — ZERO data-entry forms; embeds Quỹ Dự phòng 5 mã DP
 *          & Báo cáo 2027 7 nhóm x 5 cột preview with "Chờ Lan Anh xác nhận công thức chính thức")
 *   - Preserves VIỆC CỦA TÔI hero card, 24h payment due reminder RBAC, VietQR quick filters,
 *     4 account group chips + separated SUPPLIER_FUND_OFFSET chip, and Điểm QR nhân sự table.
 *   - Zero Unicode Emoji (pure inline SVG), Zero external CDN.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL = 'dieuhanh.timestravel@gmail.com';
import {
  openOutsideVoucherModal,
  canActorCreateOutsideVoucherUi
} from './OpsOutsideVoucherModal.js';

export const FINANCE_HUB_4_ZONES = Object.freeze([
  Object.freeze({
    id: 'reconcile',
    legacyKey: 'thuchi',
    label: 'Đối soát',
    desc: 'Thu/Chi, đối soát 2027, sao kê ngân hàng và Hóa đơn VAT',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'reconcile_2027', label: 'Đối soát 2027 & Thu/Chi' }),
      Object.freeze({ id: 'vat_invoices', label: 'Hóa đơn VAT', legacyKey: 'invoices' })
    ])
  }),
  Object.freeze({
    id: 'debts',
    legacyKey: 'congno',
    label: 'Công nợ',
    desc: 'Phải thu khách, phải trả NCC và Công nợ Giám đốc (theo quyền)',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'customer_supplier_debt', label: 'Công nợ Khách & NCC' }),
      Object.freeze({ id: 'director_debt', label: 'Công nợ Giám đốc', restrictedRoles: Object.freeze(['accountant', 'founder']) })
    ])
  }),
  Object.freeze({
    id: 'payroll_commissions',
    legacyKey: 'commissions',
    label: 'Lương & hoa hồng',
    desc: 'Hoa hồng Sales/CTV, lương & bảo hiểm và phân bổ chi phí nhiều kỳ',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'commissions', label: 'Hoa hồng Sales/CTV' }),
      Object.freeze({ id: 'payroll_multi_period', label: 'Lương, BH & Phân bổ nhiều kỳ' })
    ])
  }),
  Object.freeze({
    id: 'reports',
    legacyKey: 'reports',
    label: 'Báo cáo',
    desc: 'Chỉ đọc tổng hợp: Báo cáo (Mẫu 6) + Xuất Excel, Quỹ dự phòng (5 mã DP) & Báo cáo 2027 (7 nhóm x 5 cột)',
    readOnly: true,
    subTabs: Object.freeze([
      Object.freeze({ id: 'report_2027_dp', label: 'Báo cáo 2027 & Quỹ dự phòng' }),
      Object.freeze({ id: 'bi_dashboard', label: 'Báo cáo (Mẫu 6) & Xuất Excel' })
    ])
  })
]);

const RESERVE_FUND_CODES_5_UI = Object.freeze([
  Object.freeze({ code: 'DP-DULICH', label: 'Du lịch nhân sự' }),
  Object.freeze({ code: 'DP-YEP', label: 'YEP / tổng kết năm' }),
  Object.freeze({ code: 'DP-THUONG', label: 'Thưởng dự kiến' }),
  Object.freeze({ code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự' }),
  Object.freeze({ code: 'DP-KHAC', label: 'Dự phòng khác' })
]);

const REPORT_2027_COLS_5_UI = Object.freeze([
  Object.freeze({ key: 'VPPT', label: 'VPPT' }),
  Object.freeze({ key: 'VPDN', label: 'VPĐN' }),
  Object.freeze({ key: 'VPHN', label: 'VPHN' }),
  Object.freeze({ key: 'HQ', label: 'Trụ sở' }),
  Object.freeze({ key: 'TOTAL', label: 'Tổng cộng', isTotal: true })
]);

const REPORT_2027_GROUPS_7_UI = Object.freeze([
  Object.freeze({ id: 'REVENUE_AND_GROSS_PROFIT', order: 1, label: 'Doanh thu & Lợi nhuận gộp' }),
  Object.freeze({ id: 'PAYROLL_AND_INSURANCE', order: 2, label: 'Lương & bảo hiểm' }),
  Object.freeze({ id: 'COMMISSIONS', order: 3, label: 'Hoa hồng Sales/CTV' }),
  Object.freeze({ id: 'MARKETING', order: 4, label: 'Marketing (tách riêng Hoa hồng)' }),
  Object.freeze({ id: 'OFFICE_AND_OPERATIONS', order: 5, label: 'Văn phòng & Vận hành' }),
  Object.freeze({ id: 'FINANCE_TAX_AND_OTHER', order: 6, label: 'Tài chính, Thuế & Chi phí khác' }),
  Object.freeze({ id: 'RESERVE_AND_PARTNER_SETTLEMENT', order: 7, label: 'Quỹ dự phòng & Đối tác Commit' })
]);

const DIRECTOR_DEBT_DEFAULT_PARTIES_UI = Object.freeze([
  'Mai Khánh Linh',
  'Phạm Quang Huy'
]);

const REAL_4_SOURCES_UI = Object.freeze([
  Object.freeze({ id: 'COMPANY_BANK', label: 'TK Công ty' }),
  Object.freeze({ id: 'PL_ACCOUNT', label: 'TK PL' }),
  Object.freeze({ id: 'NTS_ACCOUNT', label: 'TK NTS' }),
  Object.freeze({ id: 'OTHER_SOURCE', label: 'Nguồn khác' })
]);

const MULTI_PERIOD_PRESETS = Object.freeze([
  Object.freeze({
    id: 'sms_12',
    label: 'SMS Brandname (12 kỳ)',
    category30: 'VAN_PHONG_DICH_VU',
    opexGroup: 'OPEX_OFFICE',
    defaultPeriods: 12,
    sampleReason: 'Phân bổ chi phí SMS Brandname 12 tháng'
  }),
  Object.freeze({
    id: 'internet_6',
    label: 'Internet văn phòng (6–12 kỳ)',
    category30: 'VAN_PHONG_DICH_VU',
    opexGroup: 'OPEX_OFFICE',
    defaultPeriods: 6,
    sampleReason: 'Phân bổ cước Internet văn phòng nhiều kỳ'
  }),
  Object.freeze({
    id: 'office_rent_3',
    label: 'Thuê văn phòng (3–6 kỳ)',
    category30: 'THUE_VAN_PHONG',
    opexGroup: 'OPEX_OFFICE',
    defaultPeriods: 3,
    sampleReason: 'Phân bổ tiền thuê văn phòng trả trước nhiều tháng'
  })
]);

const HUB_FUND_ACCOUNT_GROUP_CHIPS = Object.freeze([
  { key: 'COMPANY_BANK', label: 'TK Công ty' },
  { key: 'PL_ACCOUNT', label: 'TK PL' },
  { key: 'NTS_ACCOUNT', label: 'TK NTS' },
  { key: 'OTHER_SOURCE', label: 'Nguồn khác' }
]);

const SECTION_META = Object.freeze({
  reconcile: { label: 'Đối soát', route: 'reconcile', mode: 'thuchi' },
  thuchi: { label: 'Đối soát', route: 'reconcile', mode: 'thuchi' },
  invoices: { label: 'Đối soát · Hóa đơn VAT', route: 'invoices', mode: 'invoices' },
  payment: { label: 'Thanh toán', route: 'finance', mode: 'payment' },
  payments: { label: 'Thanh toán', route: 'finance', mode: 'payment' },
  payment_hub: { label: 'Thanh toán', route: 'finance', mode: 'payment' },
  debts: { label: 'Công nợ', route: 'reconcile', mode: 'congno' },
  congno: { label: 'Công nợ', route: 'reconcile', mode: 'congno' },
  payroll_commissions: { label: 'Lương & hoa hồng', route: 'commissions', mode: 'commissions' },
  commissions: { label: 'Lương & hoa hồng', route: 'commissions', mode: 'commissions' },
  reports: { label: 'Báo cáo', route: 'reports', mode: 'reports' }
});

/**
 * Resolve 3-role accounting subrole on the UI side (parity with Wave 0 resolveAccountingSubrole).
 */
export function resolveAccountingSubroleUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  if (
    actor.isTaxAccountant === true
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || role === 'vat_accountant'
    || staffId === 'NV006'
    || perms.ops_vat_only === true
    || perms.col_BK === true
    || perms.vat_only === true
  ) {
    return 'accountant_tax';
  }
  if (
    actor.isPaymentAccountant === true
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || role === 'payment_accountant'
    || staffId === 'NV007'
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || perms.payment_only === true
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

/**
 * Determine whether actor may access the dedicated "Thanh toán" (OpsPaymentHubView) tab.
 * HARD-HIDES Payment Hub for NV006 (accountant_tax) and Sales/CTV.
 */
export function canAccessPaymentHubUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const sub = resolveAccountingSubroleUi(actor);
  if (sub === 'accountant_tax') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || sub === 'accountant_general'
    || sub === 'accountant_payment'
    || actor.canExecutePayment === true
  );
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function currentYmIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function addMonthsToYm(ym, offset) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return '';
  const baseMonths = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(offset || 0);
  const y = Math.floor(baseMonths / 12);
  const mo = (baseMonths % 12) + 1;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

function createHubIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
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

  if (kind === 'thuchi' || kind === 'reconcile') {
    addPath('M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5v-7z');
    addPath('M3 8.5h14M13 12h1.5');
  } else if (kind === 'reports') {
    addPath('M4 16V10M8.5 16V6M13 16V8.5M16.5 16V4.5M3 16h14');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  } else if (kind === 'back') {
    addPath('M12.5 5l-5 5 5 5');
  } else if (kind === 'refresh') {
    addPath('M16 10a6 6 0 1 1-1.5-4');
    addPath('M16 4v3.5h-3.5');
  } else if (kind === 'seed') {
    addPath('M10 3v14M3 10h14');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'shield') {
    addPath('M10 2.5l6 2.5v4.5c0 4-2.5 6.8-6 8-3.5-1.2-6-4-6-8V5l6-2.5z');
  }
  return svg;
}

function parseIsoDateUtcMs(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

function getVnIsoDate(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnDt = new Date(ms + 7 * 3_600_000);
  const y = vnDt.getUTCFullYear();
  const m = String(vnDt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnDt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Classify payment/debt due status in Vietnam timezone (GMT+7):
 *   < 0 days  -> 'overdue'  ('Quá hạn')
 *   0..3 days -> 'due_soon' ('Sắp đến hạn')
 *   > 3 days  -> 'upcoming' ('Chưa đến hạn')
 */
export function classifyDueStatusVn(dueDateIso, nowMs = Date.now()) {
  const todayVn = getVnIsoDate(nowMs);
  const todayMs = parseIsoDateUtcMs(todayVn);
  const raw = String(dueDateIso || '').trim();
  if (!raw || todayMs === null) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }
  let dueDateVn = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    dueDateVn = raw;
  } else {
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs)) {
      dueDateVn = getVnIsoDate(parsedMs);
    } else {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
      if (m) dueDateVn = m[1];
    }
  }
  const dueMs = parseIsoDateUtcMs(dueDateVn);
  if (dueMs === null) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }
  const daysRemaining = Math.round((dueMs - todayMs) / 86_400_000);
  if (daysRemaining < 0) {
    return { status: 'overdue', label: 'Quá hạn', daysRemaining, dueDateVn, todayVn };
  }
  if (daysRemaining <= 3) {
    return { status: 'due_soon', label: 'Sắp đến hạn', daysRemaining, dueDateVn, todayVn };
  }
  return { status: 'upcoming', label: 'Chưa đến hạn', daysRemaining, dueDateVn, todayVn };
}

/**
 * Strictly verify whether actor is allowed to receive 24h payment/deposit due reminders.
 * HARD BLOCKS Sales, CTV, and Lan Anh (internal accountant dieuhanh.timestravel@gmail.com).
 */
export function canActorReceivePaymentDueReminder(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const email = String(actor.email || '').trim().toLowerCase();
  if (email === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL) return false;
  if (actor.isInternalAccountantNoDeposit === true) return false;
  const roleText = String(actor.title || actor.accountantSubtype || '').toLowerCase();
  if (roleText.includes('noi bo') || roleText.includes('nội bộ')) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  if (actor.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === false) return false;
  return Boolean(actor.isStrictAccountant === true);
}

/**
 * Strictly verify whether actor may view the "Công nợ Giám đốc" UI sub-tab (#19).
 * Allowed ONLY for Accountant & Founder. Completely hidden for Sales, CTV, and non-founder Managers.
 */
export function canViewDirectorDebtUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const sub = resolveAccountingSubroleUi(actor);
  if (sub === 'accountant_tax' || sub === 'accountant_payment') return false;
  if (actor.pilotPersonaActive) {
    const pRole = String(actor.pilotPersonaRole || actor.staffRole || actor.role || '').trim().toLowerCase();
    return ['accountant', 'ops_accountant', 'founder', 'super_admin', 'director'].includes(pRole);
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'manager' || role === 'ops_manager') {
    if (actor.isStrictAccountant !== true && actor.isSuperAdmin !== true && actor.isFounderViewer !== true) {
      return false;
    }
  }
  if (
    actor.isStrictAccountant === true
    || actor.isAccountant === true
    || actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
  ) {
    return true;
  }
  return ['accountant', 'ops_accountant', 'founder', 'super_admin', 'director'].includes(role);
}

function isRealFounderActor(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaReadOnly === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true || role === 'founder' || role === 'super_admin');
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaReadOnly === true) return false;
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true) return false;
  return actor.canMutateFinanceVouchers === true && actor.isStrictAccountant === true;
}

function resolveZoneAndSubTab(rawSection, rawSubTab, actor = {}) {
  const sec = String(rawSection || '').trim().toLowerCase();
  const sub = String(rawSubTab || '').trim().toLowerCase();
  const allowDirector = canViewDirectorDebtUi(actor);
  const accSubrole = resolveAccountingSubroleUi(actor);
  const allowPaymentHub = canAccessPaymentHubUi(actor);

  // NV006 Tax Accountant: strictly VAT invoices only — Payment Hub, Director Debt, Reserve Funds & P&L hidden
  if (accSubrole === 'accountant_tax') {
    return { zone: 'reconcile', subTab: 'vat_invoices' };
  }

  // NV007 Payment Accountant: default visible tab is Thanh toán (payment); hide Director Debt, Reserve Funds & General P&L
  if (accSubrole === 'accountant_payment') {
    if (sec === 'debts' || sec === 'congno' || sec === 'debt' || sec === 'receivable' || sec === 'payable') {
      return { zone: 'debts', subTab: 'customer_supplier_debt' };
    }
    if (
      sec === 'reconcile'
      || sec === 'thuchi'
      || sec === 'vouchers'
      || sec === 'cashflow'
      || sub === 'vouchers'
      || sub === 'reconcile_2027'
      || sub === 'pending_receipt'
      || sub === 'receipt'
      || sub === 'payment'
    ) {
      return { zone: 'reconcile', subTab: 'reconcile_2027' };
    }
    return { zone: 'payment', subTab: 'payment_hub' };
  }

  if (sec === 'payment' || sec === 'payments' || sec === 'payment_hub' || sec === 'thanhtoan') {
    return allowPaymentHub ? { zone: 'payment', subTab: 'payment_hub' } : { zone: 'hub', subTab: '' };
  }

  if (!sec || sec === 'hub' || sec === 'overview' || sec === 'home' || sec === 'finance') {
    if (sub === 'vouchers' || sub === 'reconcile_2027' || sub === 'pending_receipt' || sub === 'receipt' || sub === 'payment') {
      return { zone: 'reconcile', subTab: 'reconcile_2027' };
    }
    if (sub === 'vat' || sub === 'vat_invoices' || sub === 'invoices') {
      return { zone: 'reconcile', subTab: 'vat_invoices' };
    }
    if (sub === 'commissions' || sub === 'payroll_multi_period') {
      return { zone: 'payroll_commissions', subTab: sub === 'payroll_multi_period' ? 'payroll_multi_period' : 'commissions' };
    }
    if (sub === 'director_debt') {
      return { zone: 'debts', subTab: allowDirector ? 'director_debt' : 'customer_supplier_debt' };
    }
    return { zone: 'hub', subTab: '' };
  }
  if (sec === 'invoices' || sec === 'vat' || sec === 'hoadon') {
    return { zone: 'reconcile', subTab: 'vat_invoices' };
  }
  if (sec === 'reconcile' || sec === 'thuchi' || sec === 'vouchers' || sec === 'cashflow' || sec === 'ptc' || sec === 'gd' || sec === 'cq') {
    const resolvedSub = (sub === 'vat_invoices' || sub === 'invoices' || sub === 'vat') ? 'vat_invoices' : 'reconcile_2027';
    return { zone: 'reconcile', subTab: resolvedSub };
  }
  if (sec === 'director_debt' || sec === 'congno_giamdoc') {
    return { zone: 'debts', subTab: allowDirector ? 'director_debt' : 'customer_supplier_debt' };
  }
  if (sec === 'debts' || sec === 'congno' || sec === 'debt' || sec === 'receivable' || sec === 'payable') {
    const wantsDirector = sub === 'director_debt' || sub === 'congno_giamdoc';
    return { zone: 'debts', subTab: (wantsDirector && allowDirector) ? 'director_debt' : 'customer_supplier_debt' };
  }
  if (sec === 'payroll_commissions' || sec === 'commissions' || sec === 'hoahong' || sec === 'commission' || sec === 'payroll' || sec === 'luong') {
    const wantsPayroll = sec === 'payroll' || sec === 'luong' || sub === 'payroll_multi_period' || sub === 'payroll' || sub === 'multi_period_cost';
    return { zone: 'payroll_commissions', subTab: wantsPayroll ? 'payroll_multi_period' : 'commissions' };
  }
  if (sec === 'reports' || sec === 'baocao' || sec === 'report' || sec === 'reserve_funds' || sec === 'report_2027' || sec === 'mau6' || sec === 'finance_report') {
    const wantsBi = sub === 'bi_dashboard' || sub === 'bi' || sub === 'mau6' || sub === 'finance_report' || sec === 'mau6' || sec === 'finance_report';
    return { zone: 'reports', subTab: wantsBi ? 'bi_dashboard' : 'report_2027_dp' };
  }
  return { zone: 'hub', subTab: '' };
}

function normalizeHubSummary(res = {}) {
  const s = (res && typeof res === 'object') ? (res.summary || res.data || res) : {};
  const counts = (s.counts && typeof s.counts === 'object') ? s.counts : s;

  const recheckOrdersCount = Math.max(0, Number(
    counts.recheckCommentsCount
    ?? counts.recheckOrdersCount
    ?? counts.editRequestsPendingCount
    ?? counts.needFixOrdersCount
    ?? counts.ordersPendingRecheck
    ?? 0
  ) || 0);
  const pendingReceiptsCount = Math.max(0, Number(
    counts.pendingReceiptsCount
    ?? counts.ptcCount
    ?? counts.pendingPtcCount
    ?? 0
  ) || 0);
  const qrAutoReceiptCount = Math.max(0, Number(
    counts.qrAutoReceiptCount
    ?? s.qrAutoReceiptCount
    ?? 0
  ) || 0);
  const mbAutoReceiptLiveEnabled = Boolean(
    s.mbAutoReceiptLiveEnabled === true
    || counts.mbAutoReceiptLiveEnabled === true
    || res?.mbAutoReceiptLiveEnabled === true
  );
  const unallocatedTxCount = Math.max(0, Number(
    counts.unallocatedTxCount
    ?? counts.unallocatedGdCount
    ?? counts.unallocatedCount
    ?? 0
  ) || 0);
  const unallocatedAmount = Math.max(0, Number(
    s.unallocatedAmount
    ?? counts.unallocatedAmount
    ?? 0
  ) || 0);
  const reviewQueueCount = Math.max(0, Number(
    counts.reviewQueueCount
    ?? counts.reconcileReviewCount
    ?? counts.ambiguousQueueCount
    ?? 0
  ) || 0);
  const pendingVatCount = Math.max(0, Number(
    counts.pendingVatCount
    ?? counts.vatPendingCount
    ?? counts.invoicePendingCount
    ?? 0
  ) || 0);
  const pendingCommissionCount = Math.max(0, Number(
    counts.pendingCommissionCount
    ?? counts.commissionPendingCount
    ?? counts.commissionsPendingCount
    ?? 0
  ) || 0);
  const overdueDebtCount = Math.max(0, Number(
    counts.overdueDebtCount
    ?? counts.overduePayablesCount
    ?? counts.debtOverdueCount
    ?? 0
  ) || 0);
  const dueSoonDebtCount = Math.max(0, Number(
    counts.dueSoonDebtCount
    ?? counts.dueSoonPayablesCount
    ?? counts.debtDueSoonCount
    ?? 0
  ) || 0);
  const upcomingDebtCount = Math.max(0, Number(
    counts.upcomingDebtCount
    ?? 0
  ) || 0);
  const paymentDueReminder24hCount = Math.max(0, Number(
    counts.paymentDueReminder24hCount
    ?? s.paymentDueReminder24hCount
    ?? res?.paymentDueReminder24hCount
    ?? 0
  ) || 0);
  const customerRefundOrdersCount = Math.max(0, Number(
    counts.pendingRefundOrdersCount
    ?? counts.customerRefundOrdersCount
    ?? counts.refundRequiredCount
    ?? 0
  ) || 0);

  const computedTotal = recheckOrdersCount
    + pendingReceiptsCount
    + unallocatedTxCount
    + reviewQueueCount
    + pendingVatCount
    + pendingCommissionCount
    + customerRefundOrdersCount;

  const rawTotal = s.totalMyTasks ?? counts.totalMyTasks ?? s.totalPendingTasks ?? counts.totalPendingTasks;
  const totalPendingTasks = Number.isFinite(Number(rawTotal))
    ? Math.max(0, Number(rawTotal))
    : computedTotal;

  return {
    totalPendingTasks,
    recheckOrdersCount,
    pendingReceiptsCount,
    qrAutoReceiptCount,
    mbAutoReceiptLiveEnabled,
    unallocatedTxCount,
    unallocatedAmount,
    reviewQueueCount,
    pendingVatCount,
    pendingCommissionCount,
    overdueDebtCount,
    dueSoonDebtCount,
    upcomingDebtCount,
    paymentDueReminder24hCount,
    customerRefundOrdersCount
  };
}

/**
 * Mount Finance Hub Overview (4-Zone Architecture) and coordinate navigation across all sub-screens.
 * @param {HTMLElement} host
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup function
 */
export async function mountOpsFinanceHubView(host, ctx = {}, params = {}) {
  const doc = ctx.doc || host?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootModalHost = doc.getElementById('tt-ops-root') || doc.body;

  const activeEnv = String(ctx.bootstrap?.config?.activeDataEnv || 'pilot').trim().toLowerCase();
  const isPersonaReadOnly = Boolean(actor.pilotPersonaActive || actor.isPersonaReadOnly === true);
  const canSeedPilot = activeEnv === 'pilot' && !isPersonaReadOnly && Boolean(actor.isSuperAdmin || actor.isStrictAccountant);
  const canMutate = canActorMutateFinanceVouchers(actor);
  const canCreateOutsideVoucher = canActorCreateOutsideVoucherUi(actor, { dataEnv: activeEnv });
  const allowDirectorDebt = canViewDirectorDebtUi(actor);
  const isFounder = isRealFounderActor(actor);
  const accountingSubrole = resolveAccountingSubroleUi(actor);
  const allowPaymentHub = canAccessPaymentHubUi(actor);

  let destroyed = false;
  const initialRoute = resolveZoneAndSubTab(params?.section || params?.zone || 'hub', params?.subTab || '', actor);
  let activeZone = initialRoute.zone;
  let activeSubTab = initialRoute.subTab;
  let activeSubParams = params && typeof params === 'object' ? { ...params } : {};
  let childCleanup = null;
  let activeModalBackdrop = null;
  let renderSeq = 0;

  let loadingSummary = true;
  let summaryError = '';
  let summary = normalizeHubSummary({});
  let qrStaffPointsSummary = {
    rows: [],
    totals: { staffCount: 0, qrAutoPaidOrdersCount: 0, qrPointsTotal: 0, qrPointsValueVnd: 0 },
    mbAutoReceiptLiveEnabled: false
  };
  let tasksExpanded = false;
  let seeding = false;

  // Director Debt state (#19, #22)
  let directorDebtState = {
    loading: false,
    error: '',
    parties: DIRECTOR_DEBT_DEFAULT_PARTIES_UI.map((name) => ({
      partyName: name,
      active: true,
      openingBalance: 0,
      openingStatus: 'PENDING_VERIFICATION',
      totalPrincipalIn: 0,
      totalPrincipalOut: 0,
      closingPrincipalBalance: 0,
      totalInterestIn: 0,
      totalInterestOut: 0,
      netInterest: 0,
      movements: []
    })),
    legacyMigratedCount: 0
  };

  // Reports 2027 & Reserve Funds state (STRICTLY READ-ONLY)
  let reportsReadOnlyState = {
    loading: false,
    mode: 'ACTUAL', // 'ACTUAL' | 'PLANNED'
    reserveFunds: {
      items: RESERVE_FUND_CODES_5_UI.map((d) => ({
        code: d.code,
        label: d.label,
        budgetConfigured: false,
        plannedBudget: 0,
        actualIn: 0,
        actualOut: 0,
        actualNetSpend: 0,
        remainingBudget: 0
      })),
      totals: { totalPlannedBudget: 0, totalActualIn: 0, totalActualOut: 0, totalActualNetSpend: 0, totalRemainingBudget: 0 }
    },
    report2027: {
      formulaPendingLanAnh: true,
      bannerText: 'Chờ Lan Anh xác nhận công thức chính thức',
      groups: REPORT_2027_GROUPS_7_UI.map((g) => ({
        ...g,
        VPPT: 0,
        VPDN: 0,
        VPHN: 0,
        HQ: 0,
        TOTAL: 0
      }))
    }
  };

  host.innerHTML = '';
  const root = el(doc, 'div', 'ops-fin-hub-page');
  root.setAttribute('data-ops-finance-hub', 'v6836');
  root.setAttribute('data-finance-zones-version', '4zones');
  host.appendChild(root);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function runChildCleanup() {
    closeModal();
    if (typeof childCleanup === 'function') {
      try { childCleanup(); } catch (_) {}
    } else if (childCleanup && typeof childCleanup.destroy === 'function') {
      try { childCleanup.destroy(); } catch (_) {}
    }
    childCleanup = null;
  }

  async function loadSummary() {
    if (destroyed) return;
    loadingSummary = true;
    summaryError = '';
    if (activeZone === 'hub') renderHub();

    try {
      const [sumRes, qrPtsRes] = await Promise.all([
        ctx.client && typeof ctx.client.getFinanceHubSummary === 'function'
          ? ctx.client.getFinanceHubSummary({})
          : Promise.resolve({}),
        ctx.client && typeof ctx.client.getQrStaffPointsSummary === 'function'
          ? ctx.client.getQrStaffPointsSummary({}).catch(() => null)
          : (ctx.client && typeof ctx.client.listQrStaffPoints === 'function'
              ? ctx.client.listQrStaffPoints({}).catch(() => null)
              : (ctx.client && typeof ctx.client._request === 'function'
                  ? ctx.client._request('/api/ops-vouchers', { method: 'POST', body: { action: 'qr_staff_points_summary' } }).catch(() => null)
                  : Promise.resolve(null)))
      ]);
      if (destroyed) return;
      summary = normalizeHubSummary(sumRes);
      if (qrPtsRes && Array.isArray(qrPtsRes.rows)) {
        qrStaffPointsSummary = {
          rows: qrPtsRes.rows,
          totals: qrPtsRes.totals || {
            staffCount: qrPtsRes.rows.length,
            qrAutoPaidOrdersCount: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrAutoPaidOrdersCount) || 0), 0),
            qrPointsTotal: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrPointsTotal) || 0), 0),
            qrPointsValueVnd: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrPointsValueVnd) || 0), 0)
          },
          mbAutoReceiptLiveEnabled: qrPtsRes.mbAutoReceiptLiveEnabled === true
        };
      } else {
        qrStaffPointsSummary = {
          ...qrStaffPointsSummary,
          mbAutoReceiptLiveEnabled: summary.mbAutoReceiptLiveEnabled === true
        };
      }
    } catch (err) {
      if (destroyed) return;
      summaryError = err?.message || 'Chưa tải được tổng hợp việc chờ xử lý';
    } finally {
      loadingSummary = false;
      if (!destroyed && activeZone === 'hub') renderHub();
    }
  }

  async function handleSeedPilotThe14() {
    if (!canSeedPilot || seeding) return;
    if (!ctx.client || typeof ctx.client.seedPilotThe14 !== 'function') {
      toast('Chưa kết nối API nạp dữ liệu mẫu Thẻ 14.', 'error');
      return;
    }
    seeding = true;
    renderHub();
    try {
      const res = await ctx.client.seedPilotThe14({});
      if (destroyed) return;
      const countMsg = res?.seededScenariosCount || res?.scenariosCount || 14;
      toast(`Đã nạp thành công dữ liệu mẫu Thẻ 14 (${countMsg} kịch bản Pilot).`, 'success');
      await loadSummary();
    } catch (err) {
      if (destroyed) return;
      toast(`Nạp dữ liệu mẫu Thẻ 14 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      seeding = false;
      if (!destroyed && activeZone === 'hub') renderHub();
    }
  }

  function openSection(sectionKey, extraParams = {}) {
    const resolved = resolveZoneAndSubTab(sectionKey, extraParams?.subTab || '', actor);
    if (params?.delegateNavigation === true && typeof ctx.onNavigate === 'function') {
      const meta = SECTION_META[sectionKey] || SECTION_META[resolved.zone];
      ctx.onNavigate(meta ? meta.route : 'finance', {
        ...extraParams,
        section: sectionKey,
        zone: resolved.zone,
        subTab: resolved.subTab || sectionKey,
        mode: meta ? meta.mode : undefined
      });
      return;
    }
    activeZone = resolved.zone;
    activeSubTab = resolved.subTab;
    activeSubParams = { ...extraParams, section: sectionKey, zone: resolved.zone, subTab: resolved.subTab };
    if (activeZone === 'hub') {
      runChildCleanup();
      renderHub();
      loadSummary();
    } else {
      mountSubSection(activeZone, activeSubTab, activeSubParams);
    }
  }

  // --------------------------------------------------------------------------
  // Zone 2 Sub-tab: Công nợ Giám đốc (#19, #22) — Accountant & Founder ONLY
  // --------------------------------------------------------------------------
  async function loadDirectorDebtData() {
    if (!allowDirectorDebt) return;
    directorDebtState.loading = true;
    directorDebtState.error = '';
    try {
      if (ctx.client && typeof ctx.client.listDirectorDebt === 'function') {
        const res = await ctx.client.listDirectorDebt({});
        if (destroyed) return;
        const rawParties = Array.isArray(res?.parties)
          ? res.parties
          : (Array.isArray(res?.items) ? res.items : []);
        if (rawParties.length > 0) {
          directorDebtState.parties = rawParties.map((p) => {
            const openingBalance = Math.round(Number(p.openingBalance) || 0);
            const totalPrincipalIn = Math.max(0, Math.round(Number(p.totalPrincipalIn ?? p.principalIn) || 0));
            const totalPrincipalOut = Math.max(0, Math.round(Number(p.totalPrincipalOut ?? p.principalOut) || 0));
            const closingPrincipalBalance = p.closingPrincipalBalance !== undefined
              ? Math.round(Number(p.closingPrincipalBalance) || 0)
              : (p.closingBalance !== undefined
                  ? Math.round(Number(p.closingBalance) || 0)
                  : (openingBalance + totalPrincipalIn - totalPrincipalOut));
            const totalInterestIn = Math.max(0, Math.round(Number(p.totalInterestIn ?? p.interestIn) || 0));
            const totalInterestOut = Math.max(0, Math.round(Number(p.totalInterestOut ?? p.interestOut) || 0));
            return {
              partyId: String(p.partyId || p.id || p.partyKey || p.partyName || p.name || ''),
              partyName: String(p.partyName || p.name || ''),
              active: p.active !== false && p.isHidden !== true && p.hidden !== true,
              openingBalance,
              openingStatus: String(p.openingStatus || p.openingBalanceStatus || 'PENDING_VERIFICATION').toUpperCase(),
              totalPrincipalIn,
              totalPrincipalOut,
              closingPrincipalBalance,
              totalInterestIn,
              totalInterestOut,
              netInterest: totalInterestIn - totalInterestOut,
              movements: Array.isArray(p.movements) ? p.movements : []
            };
          });
        }
        directorDebtState.legacyMigratedCount = Math.max(0, Number(res?.legacyMigratedCount || 0) || 0);
      }
    } catch (err) {
      if (destroyed) return;
      directorDebtState.error = err?.message || 'Chưa tải được sổ Công nợ Giám đốc';
    } finally {
      directorDebtState.loading = false;
    }
  }

  function openDirectorMovementModal(party, direction, onRefresh) {
    if (!canMutate) {
      toast('Chế độ Chỉ xem — chỉ Kế toán thực được ghi nhận Thu / Chi Công nợ Giám đốc.', 'warn');
      return;
    }
    closeModal();
    const isIn = direction === 'IN';
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-director-modal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-director-movement-modal', direction);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `${isIn ? 'Thu (IN)' : 'Chi (OUT)'} · Công nợ Giám đốc · ${party.partyName}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    const grid1 = el(doc, 'div', 'ops-grid-2');

    const fPrincipal = el(doc, 'label', 'ops-field');
    fPrincipal.appendChild(el(doc, 'span', 'ops-label', 'Số tiền gốc (VND) *'));
    const principalInp = doc.createElement('input');
    principalInp.type = 'number';
    principalInp.min = '0';
    principalInp.className = 'ops-input';
    principalInp.placeholder = 'VD: 5000000';
    principalInp.setAttribute('data-field', 'director-principal-amount');
    fPrincipal.appendChild(principalInp);

    const fInterest = el(doc, 'label', 'ops-field');
    fInterest.appendChild(el(doc, 'span', 'ops-label', 'Tiền lãi tách riêng (VND — không cộng vào gốc)'));
    const interestInp = doc.createElement('input');
    interestInp.type = 'number';
    interestInp.min = '0';
    interestInp.value = '0';
    interestInp.className = 'ops-input';
    interestInp.setAttribute('data-field', 'director-interest-amount');
    fInterest.appendChild(interestInp);
    grid1.append(fPrincipal, fInterest);

    const grid2 = el(doc, 'div', 'ops-grid-2');
    const fSource = el(doc, 'label', 'ops-field');
    fSource.appendChild(el(doc, 'span', 'ops-label', 'Nguồn tiền thực (4 nguồn)'));
    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-select';
    for (const s of REAL_4_SOURCES_UI) {
      const o = doc.createElement('option');
      o.value = s.id;
      o.textContent = s.label;
      srcSel.appendChild(o);
    }
    fSource.appendChild(srcSel);

    const fLoan = el(doc, 'label', 'ops-field');
    fLoan.appendChild(el(doc, 'span', 'ops-label', 'Mã vay (tùy chọn, VD: VAY000001)'));
    const loanInp = doc.createElement('input');
    loanInp.type = 'text';
    loanInp.className = 'ops-input';
    loanInp.placeholder = 'VAY000001';
    fLoan.appendChild(loanInp);
    grid2.append(fSource, fLoan);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Diễn giải & Mã đơn (nếu áp dụng Ngoại lệ 21.5)'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.placeholder = isIn
      ? 'VD: Giám đốc hoàn trả về TK Công ty (chỉ giảm công nợ GĐ, không cộng trùng doanh thu)'
      : 'VD: Công ty chi trả/tạm ứng Giám đốc';
    fNote.appendChild(noteInp);

    const exNote = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Quy tắc Ngoại lệ 21.5: Nếu khách chuyển tiền booking vào TK Giám đốc (Nguồn khác + mã đơn TIMESBK), hệ thống ghi đồng thời Thực thu đơn và tăng Công nợ GĐ. Khi Giám đốc chuyển trả về TK Công ty, CHỈ giảm Công nợ GĐ và không cộng đúp đơn.'
    );
    exNote.style.marginBottom = '0';

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', isIn ? 'Lưu khoản Thu' : 'Lưu khoản Chi');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(grid1, grid2, fNote, exNote, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const principalAmount = Math.max(0, Math.round(Number(principalInp.value) || 0));
      const interestAmount = Math.max(0, Math.round(Number(interestInp.value) || 0));
      if (principalAmount <= 0 && interestAmount <= 0) {
        errBox.textContent = 'Vui lòng nhập Số tiền gốc hoặc Tiền lãi lớn hơn 0.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        if (typeof ctx.client?.recordDirectorDebtMovement !== 'function') {
          throw new Error('Chưa kết nối API ghi nhận Công nợ Giám đốc.');
        }
        const basePayload = {
          partyName: party.partyName,
          directorParty: party.partyName,
          direction,
          accountGroup: srcSel.value,
          loanCode: loanInp.value.trim().toUpperCase(),
          note: noteInp.value.trim()
        };
        if (principalAmount > 0) {
          await ctx.client.recordDirectorDebtMovement({
            ...basePayload,
            amount: principalAmount,
            isInterest: false,
            principalAmount,
            interestAmount: 0
          });
        }
        if (interestAmount > 0) {
          await ctx.client.recordDirectorDebtMovement({
            ...basePayload,
            amount: interestAmount,
            isInterest: true,
            principalAmount: 0,
            interestAmount
          });
        }
        toast(`Đã ghi nhận ${isIn ? 'Thu' : 'Chi'} Công nợ Giám đốc (${party.partyName}).`, 'success');
        closeModal();
        await onRefresh();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu phát sinh Công nợ Giám đốc.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  function openDirectorOpeningBalanceModal(party, onRefresh) {
    if (!canMutate && !isFounder) {
      toast('Chỉ Kế toán hoặc Founder được nhập/đề xuất số dư đầu kỳ 01/01/2027.', 'warn');
      return;
    }
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-director-opening-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-director-opening-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Nhập số dư đầu kỳ 01/01/2027 · ${party.partyName}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const zeroFakeNotice = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Lưu ý quan trọng: Nhập/sửa số dư đầu kỳ 01/01/2027 KHÔNG sinh phiếu thu/chi tiền mặt giả (0 giao dịch tiền mặt ảo), tự động lưu nhật ký kiểm toán và yêu cầu Founder duyệt khi điều chỉnh.'
    );
    zeroFakeNotice.setAttribute('data-zero-fake-cash-notice', 'true');
    zeroFakeNotice.style.marginBottom = '0';

    const form = el(doc, 'form', 'ops-form-stack');
    const fBal = el(doc, 'label', 'ops-field');
    fBal.appendChild(el(doc, 'span', 'ops-label', 'Số dư đầu kỳ tại 01/01/2027 (VND — mặc định 0đ nếu đã đối chiếu sạch)'));
    const balInp = doc.createElement('input');
    balInp.type = 'number';
    balInp.className = 'ops-input';
    balInp.value = String(Math.round(Number(party.openingBalance) || 0));
    balInp.setAttribute('data-field', 'director-opening-balance');
    fBal.appendChild(balInp);

    const fStatus = el(doc, 'label', 'ops-field');
    fStatus.appendChild(el(doc, 'span', 'ops-label', 'Trạng thái xác minh số dư đầu kỳ *'));
    const statusSel = doc.createElement('select');
    statusSel.className = 'ops-select';
    statusSel.setAttribute('data-field', 'director-opening-status');
    [
      { value: 'VERIFIED', label: 'Đã xác minh' },
      { value: 'PENDING_VERIFICATION', label: 'Chờ xác minh' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (party.openingStatus === opt.value) o.selected = true;
      statusSel.appendChild(o);
    });
    fStatus.appendChild(statusSel);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú đối chiếu đầu kỳ (lưu lịch sử kiểm toán)'));
    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.placeholder = 'VD: Chốt số dư chuyển tiếp từ sổ 2026 sang 01/01/2027';
    fReason.appendChild(reasonInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lưu số dư đầu kỳ 01/01/2027');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(zeroFakeNotice, fBal, fStatus, fReason, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const openingBalance = Math.round(Number(balInp.value) || 0);
      saveBtn.disabled = true;
      try {
        if (typeof ctx.client?.setDirectorOpeningBalance !== 'function') {
          throw new Error('Chưa kết nối API lưu số dư đầu kỳ 01/01/2027.');
        }
        await ctx.client.setDirectorOpeningBalance({
          partyName: party.partyName,
          directorParty: party.partyName,
          openingDate: '2027-01-01',
          openingBalance,
          openingBalanceStatus: statusSel.value,
          openingStatus: statusSel.value,
          reason: reasonInp.value.trim(),
          noFakeCashTx: true
        });
        toast(`Đã cập nhật số dư đầu kỳ 01/01/2027 cho ${party.partyName} (${statusSel.value === 'VERIFIED' ? 'Đã xác minh' : 'Chờ xác minh'}).`, 'success');
        closeModal();
        await onRefresh();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu số dư đầu kỳ.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootModalHost.appendChild(backdrop);
  }

  async function renderDirectorDebtPanel(subHost) {
    if (!allowDirectorDebt) {
      subHost.innerHTML = '';
      subHost.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', 'Bạn không có quyền truy cập Công nợ Giám đốc.'));
      return;
    }

    const paint = () => {
      if (destroyed) return;
      subHost.innerHTML = '';
      const wrap = el(doc, 'div', 'ops-form-stack');
      wrap.setAttribute('data-director-debt-panel', 'true');

      // Migration note replacing old "Công nợ Linh Huy" (#22)
      const migNote = el(
        doc,
        'div',
        'ops-alert ops-alert-blue',
        'Chuyển đổi danh mục (#22): Nhãn cũ "Công nợ Linh Huy" đã được chuẩn hóa thành "Công nợ Giám đốc" với từng đối tượng riêng (Mai Khánh Linh, Phạm Quang Huy). Toàn bộ lịch sử sổ cũ được giữ nguyên 100%, không xóa mất dữ liệu.'
      );
      migNote.setAttribute('data-director-debt-migration-note', 'true');
      migNote.style.marginBottom = '0';
      wrap.appendChild(migNote);

      if (directorDebtState.error) {
        wrap.appendChild(el(doc, 'div', 'ops-alert ops-alert-amber', `Lưu ý: ${directorDebtState.error}. Đang hiển thị cấu trúc chuẩn 2 đối tượng mặc định.`));
      }

      // Party Cards
      const cardsGrid = el(doc, 'div', 'ops-grid-2');
      for (const party of directorDebtState.parties) {
        const card = el(doc, 'article', 'ops-card');
        card.setAttribute('data-director-party-card', party.partyName);
        if (!party.active) card.style.opacity = '0.68';

        const top = el(doc, 'div', 'ops-fin-m-card-top');
        const nameCol = el(doc, 'div', '');
        nameCol.append(
          el(doc, 'strong', 'ops-fin-m-code', party.partyName),
          el(doc, 'div', 'ops-help', party.active ? 'Đang theo dõi (cột AI)' : 'Đã ẩn khỏi chọn mới (vẫn giữ nguyên lịch sử)')
        );
        const isVerified = party.openingStatus === 'VERIFIED';
        const stBadge = el(
          doc,
          'span',
          `ops-fin-pill-tag ${isVerified ? 'is-mint' : 'is-peach'}`,
          isVerified ? 'Đã xác minh' : 'Chờ xác minh'
        );
        stBadge.setAttribute('data-opening-status', party.openingStatus);
        top.append(nameCol, stBadge);
        card.appendChild(top);

        const metrics = el(doc, 'div', 'ops-form-stack');
        metrics.style.margin = '10px 0';
        metrics.append(
          el(doc, 'div', 'ops-help', `Số dư đầu kỳ 01/01/2027: ${formatVnd(party.openingBalance)} (${isVerified ? 'Đã xác minh' : 'Chờ xác minh'})`),
          el(doc, 'div', 'ops-help', `Thu gốc: ${formatVnd(party.totalPrincipalIn)} · Chi gốc: ${formatVnd(party.totalPrincipalOut)}`),
          el(doc, 'strong', '', `Dư cuối gốc (= Dư đầu + Thu gốc - Chi gốc): ${formatVnd(party.closingPrincipalBalance)}`),
          el(doc, 'div', 'ops-help', `Tiền lãi tách riêng (không gộp vào gốc): Thu lãi ${formatVnd(party.totalInterestIn)} · Chi lãi ${formatVnd(party.totalInterestOut)}`)
        );
        card.appendChild(metrics);

        const btnRow = el(doc, 'div', 'ops-fin-pill-row');
        const thuBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Thu');
        thuBtn.type = 'button';
        thuBtn.disabled = !canMutate || !party.active;
        thuBtn.setAttribute('data-action', 'director-debt-thu');
        thuBtn.addEventListener('click', () => openDirectorMovementModal(party, 'IN', async () => {
          await loadDirectorDebtData();
          paint();
        }));

        const chiBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Chi');
        chiBtn.type = 'button';
        chiBtn.disabled = !canMutate || !party.active;
        chiBtn.setAttribute('data-action', 'director-debt-chi');
        chiBtn.addEventListener('click', () => openDirectorMovementModal(party, 'OUT', async () => {
          await loadDirectorDebtData();
          paint();
        }));

        const openBalBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Nhập số dư đầu kỳ 01/01/2027');
        openBalBtn.type = 'button';
        openBalBtn.disabled = !canMutate && !isFounder;
        openBalBtn.setAttribute('data-action', 'open-director-opening-balance');
        openBalBtn.addEventListener('click', () => openDirectorOpeningBalanceModal(party, async () => {
          await loadDirectorDebtData();
          paint();
        }));

        btnRow.append(thuBtn, chiBtn, openBalBtn);

        if (isFounder) {
          const toggleHideBtn = el(
            doc,
            'button',
            'ops-btn ops-btn-neutral ops-btn-sm',
            party.active ? 'Ẩn đối tượng' : 'Hiện lại đối tượng'
          );
          toggleHideBtn.type = 'button';
          toggleHideBtn.setAttribute('data-action', 'toggle-director-party-visibility');
          toggleHideBtn.addEventListener('click', async () => {
            try {
              if (typeof ctx.client?.manageDirectorParty === 'function') {
                await ctx.client.manageDirectorParty({
                  operation: party.active ? 'hide' : 'unhide',
                  partyName: party.partyName,
                  directorParty: party.partyName
                });
              }
              party.active = !party.active;
              toast(party.active ? `Đã bật hiển thị ${party.partyName}.` : `Đã ẩn ${party.partyName} (giữ nguyên toàn bộ lịch sử).`, 'success');
              paint();
            } catch (err) {
              toast(`Thao tác thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            }
          });
          btnRow.appendChild(toggleHideBtn);
        }

        card.appendChild(btnRow);
        cardsGrid.appendChild(card);
      }
      wrap.appendChild(cardsGrid);

      // Founder-only: Thêm/Ẩn đối tượng (STRICTLY NO delete-history button!)
      if (isFounder) {
        const manageCard = el(doc, 'section', 'ops-card');
        manageCard.setAttribute('data-founder-manage-director-party', 'true');
        manageCard.append(
          el(doc, 'h3', 'ops-section-title', 'Quản lý đối tượng Công nợ Giám đốc (Chỉ Founder — Thêm / Ẩn)'),
          el(doc, 'p', 'ops-help', 'Founder có thể thêm đối tượng mới hoặc ẩn đối tượng không còn sử dụng. Hệ thống khóa vĩnh viễn thao tác xóa lịch sử để bảo toàn vết kiểm toán.')
        );
        const addRow = el(doc, 'div', 'ops-fin-inline-flex');
        addRow.style.marginTop = '8px';
        const newNameInp = doc.createElement('input');
        newNameInp.type = 'text';
        newNameInp.className = 'ops-input';
        newNameInp.placeholder = 'Nhập họ tên Giám đốc / Cổ đông mới...';
        newNameInp.setAttribute('data-field', 'new-director-party-name');
        const addBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Thêm đối tượng');
        addBtn.type = 'button';
        addBtn.setAttribute('data-action', 'add-director-party');
        addBtn.addEventListener('click', async () => {
          const cleanName = newNameInp.value.trim();
          if (cleanName.length < 2) {
            toast('Vui lòng nhập tên đối tượng tối thiểu 2 ký tự.', 'warn');
            return;
          }
          addBtn.disabled = true;
          try {
            if (typeof ctx.client?.manageDirectorParty === 'function') {
              await ctx.client.manageDirectorParty({ operation: 'add', partyName: cleanName });
            }
            if (!directorDebtState.parties.some((p) => p.partyName.toLowerCase() === cleanName.toLowerCase())) {
              directorDebtState.parties.push({
                partyName: cleanName,
                active: true,
                openingBalance: 0,
                openingStatus: 'PENDING_VERIFICATION',
                totalPrincipalIn: 0,
                totalPrincipalOut: 0,
                closingPrincipalBalance: 0,
                totalInterestIn: 0,
                totalInterestOut: 0,
                netInterest: 0,
                movements: []
              });
            }
            newNameInp.value = '';
            toast(`Đã thêm đối tượng Công nợ Giám đốc: ${cleanName}.`, 'success');
            paint();
          } catch (err) {
            toast(`Không thể thêm đối tượng: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            addBtn.disabled = false;
          }
        });
        addRow.append(newNameInp, addBtn);
        manageCard.appendChild(addRow);
        wrap.appendChild(manageCard);
      }

      subHost.appendChild(wrap);
    };

    subHost.innerHTML = '<div class="ops-loading-box">Đang tải sổ Công nợ Giám đốc...</div>';
    await loadDirectorDebtData();
    paint();
  }

  // --------------------------------------------------------------------------
  // Zone 3 Sub-tab: Web Payroll/Insurance & Multi-period Cost Allocation (#23)
  // --------------------------------------------------------------------------
  function renderPayrollMultiPeriodPanel(subHost) {
    subHost.innerHTML = '';
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-payroll-multi-period-panel', 'true');

    // Card 1: Web Payroll & Insurance overview
    const payrollCard = el(doc, 'section', 'ops-card');
    payrollCard.append(
      el(doc, 'h2', 'ops-section-title', 'Bảng lương & Bảo hiểm nhân sự (Tách riêng Marketing & Hoa hồng)'),
      el(doc, 'p', 'ops-help', 'Ghi nhận chi phí Lương & bảo hiểm theo đúng Mục 3/30 và phân tách rõ văn phòng (VPPT, VPĐN, VPHN, Trụ sở) để lên Báo cáo 2027 (7 nhóm x 5 cột).')
    );
    wrap.appendChild(payrollCard);

    // Card 2: Multi-period Cost Allocation helper panel (#23: SMS 12 kỳ / Internet / Thuê VP)
    const allocCard = el(doc, 'section', 'ops-card');
    allocCard.setAttribute('data-multi-period-cost-panel', 'true');
    allocCard.append(
      el(doc, 'h2', 'ops-section-title', 'Phân bổ chi phí trả trước nhiều kỳ (#23 — SMS 12 kỳ / Internet / Thuê VP)'),
      el(doc, 'p', 'ops-help', 'Nhập 1 lần tổng số tiền thanh toán, chọn Số kỳ phân bổ và Tháng bắt đầu — hệ thống tự chia lịch chi phí theo từng tháng hưởng (không làm méo lợi nhuận 1 tháng).')
    );

    const presetRow = el(doc, 'div', 'ops-fin-pill-row');
    presetRow.style.margin = '10px 0';

    const form = el(doc, 'form', 'ops-form-stack');
    const g1 = el(doc, 'div', 'ops-grid-3');

    const fAmt = el(doc, 'label', 'ops-field');
    fAmt.appendChild(el(doc, 'span', 'ops-label', 'Tổng tiền thanh toán (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '0';
    amtInp.className = 'ops-input';
    amtInp.value = '12000000';
    amtInp.setAttribute('data-field', 'multi-period-total');
    fAmt.appendChild(amtInp);

    const fPeriods = el(doc, 'label', 'ops-field');
    fPeriods.appendChild(el(doc, 'span', 'ops-label', 'Số kỳ phân bổ (tháng) *'));
    const periodsInp = doc.createElement('input');
    periodsInp.type = 'number';
    periodsInp.min = '1';
    periodsInp.max = '36';
    periodsInp.className = 'ops-input';
    periodsInp.value = '12';
    periodsInp.setAttribute('data-field', 'multi-period-count');
    fPeriods.appendChild(periodsInp);

    const fStart = el(doc, 'label', 'ops-field');
    fStart.appendChild(el(doc, 'span', 'ops-label', 'Tháng bắt đầu phân bổ *'));
    const startInp = doc.createElement('input');
    startInp.type = 'month';
    startInp.className = 'ops-input';
    startInp.value = '2027-01';
    startInp.setAttribute('data-field', 'multi-period-start');
    fStart.appendChild(startInp);
    g1.append(fAmt, fPeriods, fStart);

    const g2 = el(doc, 'div', 'ops-grid-2');
    const fOffice = el(doc, 'label', 'ops-field');
    fOffice.appendChild(el(doc, 'span', 'ops-label', 'Văn phòng hưởng chi phí'));
    const officeSel = doc.createElement('select');
    officeSel.className = 'ops-select';
    [
      { value: 'VPDN', label: 'VPĐN' },
      { value: 'VPPT', label: 'VPPT' },
      { value: 'VPHN', label: 'VPHN' },
      { value: 'HQ', label: 'Trụ sở' }
    ].forEach((o) => {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      officeSel.appendChild(opt);
    });
    fOffice.appendChild(officeSel);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Nội dung chi phí phân bổ *'));
    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.value = MULTI_PERIOD_PRESETS[0].sampleReason;
    fReason.appendChild(reasonInp);
    g2.append(fOffice, fReason);

    let selectedPreset = MULTI_PERIOD_PRESETS[0];
    const scheduleHost = el(doc, 'div', 'ops-inline-panel');
    scheduleHost.setAttribute('data-multi-period-schedule', 'true');

    const updateSchedulePreview = () => {
      const total = Math.max(0, Math.round(Number(amtInp.value) || 0));
      const periods = Math.max(1, Math.min(36, Math.floor(Number(periodsInp.value) || 1)));
      const startYm = startInp.value || currentYmIso();
      const baseEach = Math.floor(total / periods);
      const remainder = total - baseEach * periods;
      scheduleHost.innerHTML = '';
      scheduleHost.appendChild(el(
        doc,
        'strong',
        '',
        `Lịch phân bổ dự kiến (${periods} kỳ · bắt đầu ${startYm}): ${formatVnd(baseEach)}/tháng${remainder > 0 ? ` (kỳ cuối +${formatVnd(remainder)})` : ''}`
      ));
      const chips = el(doc, 'div', 'ops-fin-pill-row');
      chips.style.marginTop = '6px';
      for (let i = 0; i < Math.min(periods, 12); i += 1) {
        const ymLabel = addMonthsToYm(startYm, i);
        const amt = i === periods - 1 ? baseEach + remainder : baseEach;
        chips.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-mint', `${ymLabel}: ${formatVnd(amt)}`));
      }
      if (periods > 12) {
        chips.appendChild(el(doc, 'span', 'ops-help', `... còn ${periods - 12} kỳ tiếp theo`));
      }
      scheduleHost.appendChild(chips);
    };

    for (const pr of MULTI_PERIOD_PRESETS) {
      const b = el(doc, 'button', 'ops-fin-pill-btn', pr.label);
      b.type = 'button';
      b.setAttribute('data-multi-period-preset', pr.id);
      b.addEventListener('click', () => {
        selectedPreset = pr;
        periodsInp.value = String(pr.defaultPeriods);
        reasonInp.value = pr.sampleReason;
        updateSchedulePreview();
      });
      presetRow.appendChild(b);
    }
    allocCard.appendChild(presetRow);

    amtInp.addEventListener('input', updateSchedulePreview);
    periodsInp.addEventListener('input', updateSchedulePreview);
    startInp.addEventListener('change', updateSchedulePreview);
    updateSchedulePreview();

    form.append(g1, g2, scheduleHost);

    if (canMutate) {
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Ghi nhận chi phí phân bổ nhiều kỳ');
      submitBtn.type = 'submit';
      actRow.appendChild(submitBtn);
      form.appendChild(actRow);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const total = Math.max(0, Math.round(Number(amtInp.value) || 0));
        const periods = Math.max(1, Math.min(36, Math.floor(Number(periodsInp.value) || 1)));
        if (total <= 0) {
          toast('Vui lòng nhập Tổng tiền thanh toán > 0.', 'warn');
          return;
        }
        submitBtn.disabled = true;
        try {
          if (typeof ctx.client?.createVoucher === 'function') {
            await ctx.client.createVoucher({
              voucherType: 'PC',
              voucherScope: 'operating_expense',
              businessCategory: selectedPreset.opexGroup,
              opexGroup: selectedPreset.opexGroup,
              category30: selectedPreset.category30,
              accountGroup: 'COMPANY_BANK',
              amount: total,
              allocationPeriods: periods,
              allocationStartMonth: startInp.value || '2027-01',
              benefitMonth: startInp.value || '2027-01',
              branchOffice: officeSel.value,
              officeCode: officeSel.value,
              partyName: 'Nhà cung cấp dịch vụ định kỳ',
              reason: reasonInp.value.trim() || selectedPreset.sampleReason
            });
            toast(`Đã tạo phiếu chi phân bổ ${periods} kỳ (${formatVnd(total)}).`, 'success');
          }
        } catch (err) {
          toast(`Lưu thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          submitBtn.disabled = false;
        }
      });
    } else {
      form.appendChild(el(doc, 'div', 'ops-help', 'Chế độ Chỉ xem — Kế toán thực mới được lập phiếu chi phân bổ.'));
    }

    allocCard.appendChild(form);
    wrap.appendChild(allocCard);
    subHost.appendChild(wrap);
  }

  // --------------------------------------------------------------------------
  // Zone 4 Sub-tab: Báo cáo 2027 (7 nhóm x 5 cột) & Quỹ Dự phòng (5 mã DP)
  // STRICTLY READ-ONLY AGGREGATION — ZERO <form>, ZERO data-entry inputs!
  // --------------------------------------------------------------------------
  async function loadReportsReadOnlyData() {
    reportsReadOnlyState.loading = true;
    try {
      const [rfRes, repRes] = await Promise.all([
        ctx.client && typeof ctx.client.listReserveFunds === 'function'
          ? ctx.client.listReserveFunds({}).catch(() => null)
          : Promise.resolve(null),
        ctx.client && typeof ctx.client.getReport2027SevenGroups === 'function'
          ? ctx.client.getReport2027SevenGroups({ mode: reportsReadOnlyState.mode }).catch(() => null)
          : Promise.resolve(null)
      ]);
      if (destroyed) return;
      const rfItems = Array.isArray(rfRes?.summary?.items)
        ? rfRes.summary.items
        : (Array.isArray(rfRes?.items) ? rfRes.items : []);
      if (rfItems.length > 0) {
        reportsReadOnlyState.reserveFunds = {
          items: rfItems.map((it) => ({
            code: String(it.code || ''),
            label: String(it.label || it.code || ''),
            budgetConfigured: it.budgetConfigured === true || (it.annualBudget !== null && it.annualBudget !== undefined) || (it.plannedBudget !== null && it.plannedBudget !== undefined && Number(it.plannedBudget) > 0),
            plannedBudget: Number(it.plannedBudget ?? it.annualBudget ?? 0) || 0,
            actualIn: Number(it.actualIn ?? it.actualRefund ?? 0) || 0,
            actualOut: Number(it.actualOut ?? it.actualSpend ?? it.actualOutNet ?? 0) || 0,
            remainingBudget: Number(it.remainingBudget ?? it.remaining ?? 0) || 0
          })),
          totals: rfRes?.summary?.totals || rfRes?.totals || reportsReadOnlyState.reserveFunds.totals
        };
      }
      if (repRes && Array.isArray(repRes.groups) && repRes.groups.length > 0) {
        reportsReadOnlyState.report2027 = {
          formulaPendingLanAnh: repRes.formulaPendingLanAnh !== false && repRes.formulaStatus !== 'CONFIRMED',
          bannerText: String(repRes.bannerText || 'Chờ Lan Anh xác nhận công thức chính thức'),
          groups: repRes.groups
        };
      }
    } finally {
      reportsReadOnlyState.loading = false;
    }
  }

  async function renderReports2027AndReservePanel(subHost) {
    const paint = () => {
      if (destroyed) return;
      subHost.innerHTML = '';
      const wrap = el(doc, 'div', 'ops-form-stack');
      wrap.setAttribute('data-reports-readonly', 'true');

      // Strictly Read-Only aggregation notice
      const roStrip = el(doc, 'div', 'ops-fin-readonly-strip');
      roStrip.setAttribute('data-reports-readonly-banner', 'true');
      roStrip.append(
        createHubIconSvg(doc, 'shield'),
        el(doc, 'span', '', 'Khu vực Báo cáo chỉ đọc tổng hợp — không có biểu mẫu nhập liệu tại đây. Mọi chứng từ được ghi nhận từ khu Đối soát, Công nợ hoặc Lương & hoa hồng.')
      );
      wrap.appendChild(roStrip);

      // 1. Quỹ Dự phòng nội bộ (5 mã DP) — Read-Only Table
      const dpCard = el(doc, 'section', 'ops-card');
      dpCard.setAttribute('data-reserve-funds-panel', 'true');
      dpCard.append(
        el(doc, 'h2', 'ops-section-title', 'Quỹ Dự phòng nội bộ (5 mã DP · Cột AJ)'),
        el(
          doc,
          'p',
          'ops-help',
          'Mặc định để trống định mức = 0 chi phí ảo. Trích lập quản trị tách biệt hoàn toàn khỏi thực chi ngân hàng; KHÔNG tự trừ lợi nhuận kế toán hay hoa hồng 1% của Lan Anh cho đến khi chốt công thức chính thức.'
        )
      );

      const dpWrap = el(doc, 'div', 'ops-table-wrap');
      const dpTable = el(doc, 'table', 'ops-table');
      dpTable.setAttribute('data-reserve-funds-table', 'true');
      const dpThead = doc.createElement('thead');
      const dpHr = doc.createElement('tr');
      ['Mã DP', 'Tên quỹ dự phòng', 'Định mức kế hoạch', 'Thực thu quỹ', 'Thực chi ngân hàng', 'Còn lại'].forEach((h) => {
        dpHr.appendChild(el(doc, 'th', '', h));
      });
      dpThead.appendChild(dpHr);
      dpTable.appendChild(dpThead);

      const dpTbody = doc.createElement('tbody');
      const dpItems = reportsReadOnlyState.reserveFunds.items || [];
      for (const item of dpItems) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-dp-code', item.code);
        const budgetText = item.budgetConfigured
          ? formatVnd(item.plannedBudget)
          : 'Chưa đặt định mức (0 chi phí ảo)';
        [
          item.code,
          item.label,
          budgetText,
          formatVnd(item.actualIn || 0),
          formatVnd(item.actualOut || 0),
          formatVnd(item.remainingBudget || 0)
        ].forEach((val) => {
          tr.appendChild(el(doc, 'td', '', val));
        });
        dpTbody.appendChild(tr);
      }
      dpTable.appendChild(dpTbody);
      dpWrap.appendChild(dpTable);
      dpCard.appendChild(dpWrap);
      wrap.appendChild(dpCard);

      // 2. Báo cáo 2027 (7 nhóm x 5 cột) — Read-Only Preview
      const repCard = el(doc, 'section', 'ops-card');
      repCard.setAttribute('data-report-2027-panel', 'true');

      const repHead = el(doc, 'div', 'ops-fin-m-card-top');
      repHead.appendChild(el(doc, 'h2', 'ops-section-title', 'Báo cáo 2027 (7 nhóm x 5 cột · Xem trước chỉ đọc)'));

      // View-mode switch buttons (purely read-only filter, NOT a data-entry form)
      const modeRow = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'ACTUAL', label: 'Thực tế' },
        { key: 'PLANNED', label: 'Kế hoạch' }
      ].forEach((m) => {
        const b = el(doc, 'button', `ops-fin-pill-btn${reportsReadOnlyState.mode === m.key ? ' is-active' : ''}`, m.label);
        b.type = 'button';
        b.setAttribute('data-report-2027-mode', m.key);
        b.addEventListener('click', async () => {
          reportsReadOnlyState.mode = m.key;
          await loadReportsReadOnlyData();
          paint();
        });
        modeRow.appendChild(b);
      });
      repHead.appendChild(modeRow);
      repCard.appendChild(repHead);

      const lanAnhBanner = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `${reportsReadOnlyState.report2027.bannerText || 'Chờ Lan Anh xác nhận công thức chính thức'} — Khung 7 nhóm x 5 cột chỉ đọc (Marketing tách riêng Hoa hồng Sales/CTV; Quỹ dự phòng không tự giảm lợi nhuận kế toán).`
      );
      lanAnhBanner.setAttribute('data-lan-anh-formula-banner', 'true');
      lanAnhBanner.style.margin = '8px 0 10px';
      repCard.appendChild(lanAnhBanner);

      const repWrap = el(doc, 'div', 'ops-table-wrap');
      const repTable = el(doc, 'table', 'ops-table');
      repTable.setAttribute('data-report-2027-table', 'true');
      const rThead = doc.createElement('thead');
      const rHr = doc.createElement('tr');
      rHr.appendChild(el(doc, 'th', '', 'Nhóm chỉ tiêu (7 nhóm)'));
      for (const col of REPORT_2027_COLS_5_UI) {
        const th = el(doc, 'th', '', col.label);
        th.setAttribute('data-report-col', col.key);
        rHr.appendChild(th);
      }
      rThead.appendChild(rHr);
      repTable.appendChild(rThead);

      const rTbody = doc.createElement('tbody');
      const activeModeField = reportsReadOnlyState.mode === 'PLANNED' ? 'planned' : 'actual';
      for (const g of (reportsReadOnlyState.report2027.groups || REPORT_2027_GROUPS_7_UI)) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-report-group', g.id);
        tr.appendChild(el(doc, 'td', '', `${g.order ? `${g.order}. ` : ''}${g.label}`));
        for (const col of REPORT_2027_COLS_5_UI) {
          const val = Number(g?.[activeModeField]?.[col.key] ?? g[col.key] ?? g.columns?.[col.key] ?? 0) || 0;
          tr.appendChild(el(doc, 'td', col.isTotal ? 'is-num' : '', formatVnd(val)));
        }
        rTbody.appendChild(tr);
      }
      repTable.appendChild(rTbody);
      repWrap.appendChild(repTable);
      repCard.appendChild(repWrap);
      wrap.appendChild(repCard);

      subHost.appendChild(wrap);
    };

    subHost.innerHTML = '<div class="ops-loading-box">Đang tải Báo cáo 2027 và Quỹ dự phòng...</div>';
    await loadReportsReadOnlyData();
    paint();
  }

  async function mountSubSection(zoneKey, subTabKey, subParams = {}) {
    const seq = ++renderSeq;
    runChildCleanup();
    root.innerHTML = '';

    const isPaymentZone = zoneKey === 'payment' && allowPaymentHub;
    const zoneDef = isPaymentZone
      ? { id: 'payment', label: 'Thanh toán', subTabs: [{ id: 'payment_hub', label: 'Thanh toán' }] }
      : (FINANCE_HUB_4_ZONES.find((z) => z.id === zoneKey) || FINANCE_HUB_4_ZONES[0]);
    const effectiveSubTab = subTabKey || zoneDef.subTabs[0].id;

    // Top breadcrumb + back bar
    const crumbBar = el(doc, 'div', 'ops-fin-crumb-bar');
    const backBtn = el(doc, 'button', 'ops-fin-crumb-back');
    backBtn.type = 'button';
    backBtn.setAttribute('data-action', 'back-to-finance-hub');
    backBtn.append(createHubIconSvg(doc, 'back'), el(doc, 'span', '', 'Quay lại Tổng quan Tài chính'));
    backBtn.addEventListener('click', () => openSection('hub', {}));

    const trail = el(doc, 'div', 'ops-fin-crumb-trail');
    const trailRoot = el(doc, 'button', 'ops-fin-crumb-root', 'TÀI CHÍNH');
    trailRoot.type = 'button';
    trailRoot.addEventListener('click', () => openSection('hub', {}));
    const sep = createHubIconSvg(doc, 'chevron');
    sep.setAttribute('class', 'ops-fin-crumb-sep');
    const trailCur = el(doc, 'span', 'ops-fin-crumb-cur', zoneDef.label);
    trail.append(trailRoot, sep, trailCur);

    crumbBar.append(trail);
    if (accountingSubrole !== 'accountant_payment' && accountingSubrole !== 'accountant_tax') {
      crumbBar.append(backBtn);
    }
    root.appendChild(crumbBar);

    // Role-scoped Finance Navigation Strip:
    // - General Accountant / Founder / SuperAdmin: 4 zones + dedicated Thanh toán tab
    // - NV007 Payment Accountant: Thanh toán (default) + Đối soát + Công nợ Khách & NCC (hides Director Debt / Reserve Funds / General P&L / Payroll)
    // - NV006 Tax Accountant: Hóa đơn VAT only (hides Thanh toán / Debts / Reports / Payroll)
    const visibleZones = FINANCE_HUB_4_ZONES.filter((z) => {
      if (accountingSubrole === 'accountant_tax') return z.id === 'reconcile';
      if (accountingSubrole === 'accountant_payment') return z.id === 'reconcile' || z.id === 'debts';
      return true;
    });

    const zoneNav = el(doc, 'div', 'ops-fin-pill-row');
    zoneNav.setAttribute('data-finance-zone-nav', 'true');
    zoneNav.style.marginBottom = '10px';
    if (allowPaymentHub) {
      const payTabBtn = el(doc, 'button', `ops-fin-pill-btn${zoneDef.id === 'payment' ? ' is-active' : ''}`, 'Thanh toán');
      payTabBtn.type = 'button';
      payTabBtn.setAttribute('data-finance-payment-tab', 'true');
      payTabBtn.setAttribute('data-finance-tab', 'payment');
      payTabBtn.addEventListener('click', () => openSection('payment', {}));
      zoneNav.appendChild(payTabBtn);
    }
    for (const z of visibleZones) {
      const zb = el(doc, 'button', `ops-fin-pill-btn${zoneDef.id === z.id ? ' is-active' : ''}`, z.label);
      zb.type = 'button';
      zb.setAttribute('data-zone-nav-btn', z.id);
      zb.addEventListener('click', () => openSection(z.id, {}));
      zoneNav.appendChild(zb);
    }
    root.appendChild(zoneNav);

    // Sub-tabs inside the active Zone
    const visibleSubTabs = zoneDef.subTabs.filter((st) => {
      if (st.id === 'director_debt' && !allowDirectorDebt) return false;
      if (accountingSubrole === 'accountant_tax' && st.id !== 'vat_invoices') return false;
      if (accountingSubrole === 'accountant_payment' && st.id === 'vat_invoices') return false;
      return true;
    });
    if (visibleSubTabs.length > 1) {
      const subBar = el(doc, 'div', 'ops-fin-seg-tabs is-2col');
      subBar.setAttribute('data-zone-subtabs', zoneDef.id);
      subBar.style.marginBottom = '12px';
      for (const st of visibleSubTabs) {
        const sb = el(doc, 'button', `ops-fin-seg-btn${effectiveSubTab === st.id ? ' is-active' : ''}`, st.label);
        sb.type = 'button';
        sb.setAttribute('data-zone-subtab', st.id);
        sb.addEventListener('click', () => {
          activeSubTab = st.id;
          mountSubSection(zoneDef.id, st.id, { ...subParams, subTab: st.id });
        });
        subBar.appendChild(sb);
      }
      root.appendChild(subBar);
    }

    const subHost = el(doc, 'div', 'ops-fin-subscreen-host');
    subHost.setAttribute('data-active-zone', zoneDef.id);
    subHost.setAttribute('data-active-subtab', effectiveSubTab);
    subHost.innerHTML = '<div class="ops-loading-box">Đang tải màn hình tài chính...</div>';
    root.appendChild(subHost);

    const childCtx = {
      ...ctx,
      onBackToFinanceHub: () => openSection('hub', {}),
      onOpenFinanceSection: (sec, p = {}) => openSection(sec, p)
    };

    try {
      let maybeCleanup = null;
      if (zoneDef.id === 'payment' && allowPaymentHub) {
        const mod = await import('./OpsPaymentHubView.js');
        if (destroyed || seq !== renderSeq) return;
        maybeCleanup = await mod.mountOpsPaymentHubView(subHost, childCtx, subParams);
      } else if (zoneDef.id === 'reconcile') {
        if (effectiveSubTab === 'vat_invoices') {
          const mod = await import('./OpsInvoiceView.js');
          if (destroyed || seq !== renderSeq) return;
          maybeCleanup = await mod.renderOpsInvoiceView(subHost, childCtx, {
            ...subParams,
            embeddedInReconcile: true
          });
        } else {
          const mod = await import('./OpsReconcileView.js');
          if (destroyed || seq !== renderSeq) return;
          maybeCleanup = await mod.renderOpsReconcileView(subHost, childCtx, {
            ...subParams,
            tab: subParams.tab || subParams.voucherType || '',
            mode: 'thuchi'
          });
        }
      } else if (zoneDef.id === 'debts') {
        if (effectiveSubTab === 'director_debt' && allowDirectorDebt) {
          await renderDirectorDebtPanel(subHost);
        } else {
          const mod = await import('./OpsReconcileView.js');
          if (destroyed || seq !== renderSeq) return;
          maybeCleanup = await mod.renderOpsReconcileView(subHost, childCtx, {
            ...subParams,
            mode: 'congno'
          });
        }
      } else if (zoneDef.id === 'payroll_commissions') {
        if (effectiveSubTab === 'payroll_multi_period') {
          renderPayrollMultiPeriodPanel(subHost);
        } else {
          const mod = await import('./OpsCommissionView.js');
          if (destroyed || seq !== renderSeq) return;
          maybeCleanup = await mod.renderOpsCommissionView(subHost, childCtx, subParams);
        }
      } else if (zoneDef.id === 'reports') {
        if (effectiveSubTab === 'bi_dashboard') {
          const mod = await import('./OpsDashboardView.js');
          if (destroyed || seq !== renderSeq) return;
          const reportFn = typeof mod.renderOpsFinanceReportView === 'function'
            ? mod.renderOpsFinanceReportView
            : (typeof mod.renderOpsFinanceDashboardView === 'function'
                ? mod.renderOpsFinanceDashboardView
                : mod.renderOpsDashboardView);
          if (typeof reportFn === 'function') {
            maybeCleanup = await reportFn(subHost, childCtx, {
              ...subParams,
              mode: 'finance_report',
              view: 'reports',
              readOnly: true
            });
          }
        } else {
          await renderReports2027AndReservePanel(subHost);
        }
      }
      if (destroyed || seq !== renderSeq) {
        if (typeof maybeCleanup === 'function') {
          try { maybeCleanup(); } catch (_) {}
        }
        return;
      }
      childCleanup = maybeCleanup;
    } catch (err) {
      if (destroyed || seq !== renderSeq) return;
      subHost.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể mở mục ${zoneDef.label}: ${err?.message || 'Lỗi tải dữ liệu'}`);
      subHost.appendChild(errBox);
    }
  }

  function renderHub() {
    if (destroyed) return;
    root.innerHTML = '';

    // 1. Top Header
    const head = el(doc, 'div', 'ops-fin-m1-head');
    const headLeft = el(doc, 'div', 'ops-fin-m1-head-left');
    headLeft.append(
      el(doc, 'p', 'ops-fin-m1-eyebrow', 'TÀI CHÍNH · 4 KHU CHUẨN 2027'),
      el(doc, 'h1', 'ops-fin-m1-title', 'Tài chính'),
      el(doc, 'p', 'ops-fin-m1-sub', '4 khu chức năng hiển thị theo quyền của tài khoản')
    );

    const headRight = el(doc, 'div', 'ops-fin-m1-head-actions');
    if (canCreateOutsideVoucher) {
      const quickPtBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', '+ Lập phiếu thu');
      quickPtBtn.type = 'button';
      quickPtBtn.setAttribute('data-action', 'open-outside-voucher-pt');
      quickPtBtn.setAttribute('data-outside-voucher-btn', 'PT');
      quickPtBtn.addEventListener('click', () => {
        openOutsideVoucherModal({
          voucherType: 'PT',
          client: ctx.client,
          actor,
          doc,
          hostEl: rootModalHost,
          toast,
          dataEnv: activeEnv,
          onSaved: () => { loadSummary(); }
        });
      });

      const quickPcBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Lập phiếu chi');
      quickPcBtn.type = 'button';
      quickPcBtn.setAttribute('data-action', 'open-outside-voucher-pc');
      quickPcBtn.setAttribute('data-outside-voucher-btn', 'PC');
      quickPcBtn.addEventListener('click', () => {
        openOutsideVoucherModal({
          voucherType: 'PC',
          client: ctx.client,
          actor,
          doc,
          hostEl: rootModalHost,
          toast,
          dataEnv: activeEnv,
          onSaved: () => { loadSummary(); }
        });
      });
      headRight.append(quickPtBtn, quickPcBtn);
    }
    if (allowPaymentHub) {
      const paymentShortcutBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Thanh toán');
      paymentShortcutBtn.type = 'button';
      paymentShortcutBtn.setAttribute('data-finance-payment-tab', 'true');
      paymentShortcutBtn.setAttribute('data-finance-tab', 'payment');
      paymentShortcutBtn.addEventListener('click', () => openSection('payment', {}));
      headRight.appendChild(paymentShortcutBtn);
    }
    if (canSeedPilot) {
      const seedBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm ops-fin-seed-btn');
      seedBtn.type = 'button';
      seedBtn.disabled = seeding;
      seedBtn.setAttribute('data-action', 'seed-pilot-the14');
      seedBtn.append(
        createHubIconSvg(doc, 'seed'),
        el(doc, 'span', '', seeding ? 'Đang nạp 14 kịch bản...' : 'Nạp dữ liệu mẫu Thẻ 14 (14 kịch bản)')
      );
      seedBtn.addEventListener('click', () => handleSeedPilotThe14());
      headRight.appendChild(seedBtn);
    }

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm');
    refreshBtn.type = 'button';
    refreshBtn.disabled = loadingSummary;
    refreshBtn.setAttribute('aria-label', 'Làm mới tổng quan Tài chính');
    refreshBtn.append(createHubIconSvg(doc, 'refresh'), el(doc, 'span', '', 'Làm mới'));
    refreshBtn.addEventListener('click', () => loadSummary());
    headRight.appendChild(refreshBtn);

    head.append(headLeft, headRight);
    root.appendChild(head);

    if (!canMutate) {
      const roBadge = el(doc, 'div', 'ops-fin-readonly-strip');
      roBadge.setAttribute('data-readonly-finance', 'true');
      roBadge.append(
        createHubIconSvg(doc, 'lock'),
        el(
          doc,
          'span',
          '',
          isPersonaReadOnly
            ? 'Chế độ Chỉ xem — Đang xem thử vai Persona (chỉ Kế toán thực được lập/điều chỉnh phiếu)'
            : 'Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu)'
        )
      );
      root.appendChild(roBadge);
    }

    // 2. Dark Navy Hero Card: VIỆC CỦA TÔI
    const hero = el(doc, 'section', 'ops-fin-m1-hero');
    hero.setAttribute('data-finance-hero', 'my-tasks');

    const heroTop = el(doc, 'div', 'ops-fin-m1-hero-row');
    const heroLeft = el(doc, 'div', 'ops-fin-m1-hero-left');
    heroLeft.append(
      el(doc, 'div', 'ops-fin-m1-hero-kicker', 'VIỆC CỦA TÔI'),
      el(
        doc,
        'div',
        'ops-fin-m1-hero-count',
        loadingSummary ? 'Đang tổng hợp...' : `${summary.totalPendingTasks} việc cần xử lý`
      )
    );

    const openTasksBtn = el(doc, 'button', 'ops-fin-m1-hero-cta', tasksExpanded ? 'Thu gọn danh sách' : 'Mở danh sách');
    openTasksBtn.type = 'button';
    openTasksBtn.setAttribute('data-action', 'toggle-my-tasks');
    openTasksBtn.addEventListener('click', () => {
      tasksExpanded = !tasksExpanded;
      renderHub();
    });

    heroTop.append(heroLeft, openTasksBtn);
    hero.appendChild(heroTop);

    const taskBreakdown = [
      {
        key: 'recheck',
        label: 'Đơn chờ kiểm lại (Cần sửa)',
        count: summary.recheckOrdersCount,
        onClick: () => {
          if (typeof ctx.navigate === 'function') {
            ctx.navigate('orders', { needFixOnly: true });
          } else if (typeof ctx.onNavigate === 'function') {
            ctx.onNavigate('orders', { needFixOnly: true });
          }
        }
      },
      {
        key: 'ptc',
        label: 'Phiếu thu chờ (PTC)',
        count: summary.pendingReceiptsCount,
        onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'PTC' })
      },
      {
        key: 'gd',
        label: 'Tiền chưa phân bổ (GD)',
        count: summary.unallocatedTxCount,
        meta: summary.unallocatedAmount > 0 ? formatVnd(summary.unallocatedAmount) : '',
        onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'UNALLOCATED' })
      },
      {
        key: 'review_queue',
        label: 'Hàng chờ đối soát',
        count: summary.reviewQueueCount,
        onClick: () => openSection('reconcile', { subTab: 'reconcile_2027', tab: 'REVIEW_QUEUE' })
      },
      {
        key: 'vat',
        label: 'Yêu cầu VAT (trong Đối soát)',
        count: summary.pendingVatCount,
        onClick: () => openSection('invoices', {})
      },
      {
        key: 'commission',
        label: 'Duyệt hoa hồng',
        count: summary.pendingCommissionCount,
        onClick: () => openSection('payroll_commissions', { tab: 'pending' })
      }
    ];

    if (tasksExpanded) {
      const taskList = el(doc, 'div', 'ops-fin-m1-task-list');
      for (const item of taskBreakdown) {
        const row = el(doc, 'button', 'ops-fin-m1-task-row');
        row.type = 'button';
        row.setAttribute('data-hub-task', item.key);
        const leftTxt = el(doc, 'span', 'ops-fin-m1-task-lbl', item.label);
        const rightWrap = el(doc, 'span', 'ops-fin-m1-task-right');
        if (item.meta) {
          rightWrap.appendChild(el(doc, 'span', 'ops-fin-m1-task-meta', item.meta));
        }
        const pill = el(
          doc,
          'span',
          `ops-fin-m1-task-badge${item.count > 0 ? ' is-active' : ''}`,
          String(item.count)
        );
        rightWrap.append(pill, createHubIconSvg(doc, 'chevron'));
        row.append(leftTxt, rightWrap);
        row.addEventListener('click', item.onClick);
        taskList.appendChild(row);
      }
      hero.appendChild(taskList);
    }
    root.appendChild(hero);

    if (canActorReceivePaymentDueReminder(actor) && summary.paymentDueReminder24hCount > 0) {
      const rem24Banner = el(doc, 'div', 'ops-alert ops-alert-amber');
      rem24Banner.setAttribute('data-payment-due-reminder-24h', 'true');
      rem24Banner.style.display = 'flex';
      rem24Banner.style.alignItems = 'center';
      rem24Banner.style.justifyContent = 'space-between';
      rem24Banner.style.gap = '8px';
      rem24Banner.appendChild(
        el(
          doc,
          'span',
          '',
          `Nhắc hạn thanh toán trước 24h (Kế toán thanh toán): ${summary.paymentDueReminder24hCount} khoản sắp đến hạn cần thanh toán.`
        )
      );
      const openPayBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Mở Công nợ NCC');
      openPayBtn.type = 'button';
      openPayBtn.addEventListener('click', () => openSection('debts', { debtTab: 'PAYABLE', debtFilter: 'DUE_SOON' }));
      rem24Banner.appendChild(openPayBtn);
      root.appendChild(rem24Banner);
    }

    if (summaryError) {
      const warn = el(doc, 'div', 'ops-alert ops-alert-amber', `Lưu ý: ${summaryError}. Bạn vẫn có thể mở trực tiếp từng khu bên dưới.`);
      warn.style.marginBottom = '0';
      root.appendChild(warn);
    }

    // 3. EXACTLY 4 Approved Top Finance Zones (#21)
    root.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', '4 KHU TÀI CHÍNH CHUẨN 2027'));

    const navList = el(doc, 'div', 'ops-fin-m1-cards');
    navList.setAttribute('data-finance-zones-count', '4');

    const zoneCards = [
      {
        zoneId: 'reconcile',
        legacyModuleKey: 'thuchi',
        title: 'Đối soát',
        desc: 'Thu/Chi, Đối soát 2027 (Mục 23.1), sao kê và Hóa đơn VAT',
        badgeText: summary.pendingReceiptsCount > 0 ? `${summary.pendingReceiptsCount} phiếu chờ` : 'Mở Đối soát',
        badgeTone: 'is-terracotta',
        iconTone: 'is-peach',
        iconKind: 'reconcile',
        subShortcuts: [
          {
            subTab: 'vat_invoices',
            legacyModuleKey: 'invoices',
            label: summary.pendingVatCount > 0 ? `Hóa đơn VAT (${summary.pendingVatCount} chờ)` : 'Hóa đơn VAT',
            onClick: () => openSection('invoices', {})
          }
        ]
      },
      {
        zoneId: 'debts',
        legacyModuleKey: 'congno',
        title: 'Công nợ',
        desc: allowDirectorDebt
          ? 'Phải thu khách, phải trả NCC và Công nợ Giám đốc'
          : 'Theo dõi phải thu khách và phải trả NCC',
        badgeText: summary.overdueDebtCount > 0
          ? `${summary.overdueDebtCount} quá hạn`
          : (summary.dueSoonDebtCount > 0
              ? `${summary.dueSoonDebtCount} sắp đến hạn`
              : (summary.customerRefundOrdersCount > 0 ? `${summary.customerRefundOrdersCount} chờ hoàn` : 'Xem công nợ')),
        badgeTone: summary.overdueDebtCount > 0 ? 'is-terracotta' : 'is-emerald',
        iconTone: 'is-mint',
        iconText: 'đ',
        subShortcuts: allowDirectorDebt
          ? [
              {
                subTab: 'director_debt',
                label: 'Công nợ Giám đốc (Kế toán & Founder)',
                onClick: () => openSection('debts', { subTab: 'director_debt' })
              }
            ]
          : []
      },
      {
        zoneId: 'payroll_commissions',
        legacyModuleKey: 'commissions',
        title: 'Lương & hoa hồng',
        desc: 'Hoa hồng Sales/CTV, lương & bảo hiểm, phân bổ chi phí nhiều kỳ',
        badgeText: summary.pendingCommissionCount > 0 ? `${summary.pendingCommissionCount} chờ duyệt` : 'Mở theo kỳ',
        badgeTone: 'is-terracotta',
        iconTone: 'is-peach',
        iconText: '%',
        subShortcuts: [
          {
            subTab: 'payroll_multi_period',
            label: 'Phân bổ chi phí nhiều kỳ (SMS/Internet/VP)',
            onClick: () => openSection('payroll_commissions', { subTab: 'payroll_multi_period' })
          }
        ]
      },
      {
        zoneId: 'reports',
        legacyModuleKey: 'reports',
        title: 'Báo cáo',
        desc: 'Chỉ đọc tổng hợp: Báo cáo (Mẫu 6) + Xuất Excel, Quỹ dự phòng (5 mã DP) & Báo cáo 2027',
        badgeText: 'Chỉ đọc',
        badgeTone: 'is-emerald',
        iconTone: 'is-mint',
        iconKind: 'reports',
        subShortcuts: [
          {
            subTab: 'bi_dashboard',
            label: 'Báo cáo (Mẫu 6) & Xuất Excel',
            onClick: () => openSection('reports', { subTab: 'bi_dashboard' })
          }
        ]
      }
    ];

    for (const z of zoneCards) {
      const zoneWrap = el(doc, 'div', 'ops-fin-m1-zone-wrap');
      zoneWrap.setAttribute('data-finance-zone', z.zoneId);

      const cardBtn = el(doc, 'button', 'ops-fin-m1-card');
      cardBtn.type = 'button';
      cardBtn.setAttribute('data-finance-module', z.legacyModuleKey);

      const iconBox = el(doc, 'span', `ops-fin-m1-icon ${z.iconTone}`);
      if (z.iconText) {
        iconBox.textContent = z.iconText;
      } else {
        iconBox.appendChild(createHubIconSvg(doc, z.iconKind));
      }

      const textCol = el(doc, 'span', 'ops-fin-m1-card-text');
      textCol.append(
        el(doc, 'span', 'ops-fin-m1-card-title', z.title),
        el(doc, 'span', 'ops-fin-m1-card-desc', z.desc)
      );

      const rightCol = el(doc, 'span', 'ops-fin-m1-card-right');
      rightCol.append(
        el(doc, 'span', `ops-fin-m1-card-stat ${z.badgeTone}`, z.badgeText),
        createHubIconSvg(doc, 'chevron')
      );

      cardBtn.append(iconBox, textCol, rightCol);
      cardBtn.addEventListener('click', () => openSection(z.zoneId, {}));
      zoneWrap.appendChild(cardBtn);

      if (z.subShortcuts.length > 0) {
        const subRow = el(doc, 'div', 'ops-fin-pill-row');
        subRow.style.marginTop = '6px';
        subRow.style.paddingLeft = '8px';
        for (const sc of z.subShortcuts) {
          const scBtn = el(doc, 'button', 'ops-fin-pill-btn', sc.label);
          scBtn.type = 'button';
          scBtn.setAttribute('data-finance-subtab', sc.subTab);
          if (sc.legacyModuleKey) {
            scBtn.setAttribute('data-finance-module', sc.legacyModuleKey);
          }
          scBtn.addEventListener('click', sc.onClick);
          subRow.appendChild(scBtn);
        }
        zoneWrap.appendChild(subRow);
      }

      navList.appendChild(zoneWrap);
    }

    root.appendChild(navList);

    // 3b. Quick Filters: QR tự lập phiếu | Phiếu thu chờ & 4 Account Groups + Separated Offset
    const qrQuickBar = el(doc, 'section', 'ops-card');
    qrQuickBar.setAttribute('data-finance-hub-qr-filters', 'true');
    qrQuickBar.style.marginTop = '12px';
    qrQuickBar.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'BỘ LỌC NHANH VIETQR & 4 NHÓM TÀI KHOẢN'));

    const quickRow = el(doc, 'div', 'ops-fin-pill-row');
    quickRow.style.margin = '8px 0';
    const qrAutoBtn = el(
      doc,
      'button',
      'ops-fin-pill-btn',
      `QR tự lập phiếu${summary.qrAutoReceiptCount > 0 ? ` (${summary.qrAutoReceiptCount})` : ''}`
    );
    qrAutoBtn.type = 'button';
    qrAutoBtn.setAttribute('data-quick-filter', 'qr_auto_receipt');
    qrAutoBtn.addEventListener('click', () => openSection('reconcile', { tab: 'PT', voucherFilter: 'qr_auto_receipt', qrAutoOnly: true, excludePendingPtc: true }));

    const ptcQuickBtn = el(
      doc,
      'button',
      'ops-fin-pill-btn',
      `Phiếu thu chờ${summary.pendingReceiptsCount > 0 ? ` (${summary.pendingReceiptsCount})` : ''}`
    );
    ptcQuickBtn.type = 'button';
    ptcQuickBtn.setAttribute('data-quick-filter', 'pending_ptc');
    ptcQuickBtn.addEventListener('click', () => openSection('reconcile', { tab: 'PTC', voucherFilter: 'pending_ptc' }));
    quickRow.append(qrAutoBtn, ptcQuickBtn);

    const groupRow = el(doc, 'div', 'ops-fin-pill-row');
    for (const g of HUB_FUND_ACCOUNT_GROUP_CHIPS) {
      const gb = el(doc, 'button', 'ops-fin-pill-btn', g.label);
      gb.type = 'button';
      gb.setAttribute('data-account-group-chip', g.key);
      gb.addEventListener('click', () => openSection('reconcile', { tab: 'PT', accountGroup: g.key, excludePendingPtc: true }));
      groupRow.appendChild(gb);
    }
    const offsetRow = el(doc, 'div', 'ops-fin-pill-row');
    offsetRow.style.marginTop = '6px';
    const offsetBtn = el(doc, 'button', 'ops-fin-pill-btn', 'Bù trừ Quỹ/Công nợ NCC (tách riêng)');
    offsetBtn.type = 'button';
    offsetBtn.setAttribute('data-offset-group-chip', 'SUPPLIER_FUND_OFFSET');
    offsetBtn.addEventListener('click', () => openSection('reconcile', { tab: 'PT', accountGroup: 'SUPPLIER_FUND_OFFSET', excludePendingPtc: true }));
    offsetRow.appendChild(offsetBtn);
    qrQuickBar.append(quickRow, groupRow, offsetRow);
    root.appendChild(qrQuickBar);

    // 3c. Dedicated Separated Table: Điểm QR nhân sự
    const qrSection = el(doc, 'section', 'ops-card');
    qrSection.setAttribute('data-qr-staff-points-section', 'true');
    qrSection.style.marginTop = '12px';

    const qrHead = el(doc, 'div', 'ops-fin-m-card-top');
    qrHead.append(
      el(doc, 'h2', 'ops-section-title', 'Điểm QR nhân sự'),
      el(
        doc,
        'span',
        `ops-fin-pill-tag ${qrStaffPointsSummary.mbAutoReceiptLiveEnabled ? 'is-mint' : 'is-peach'}`,
        qrStaffPointsSummary.mbAutoReceiptLiveEnabled
          ? 'Tự lập phiếu QR Live: ĐANG BẬT'
          : 'Tự lập phiếu QR Live: ĐANG TẮT (chờ chứng nhận MB Bank)'
      )
    );
    qrSection.appendChild(qrHead);

    qrSection.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Bảng điểm QR theo nhân sự, văn phòng & tháng: Khi Tingee xác nhận giao dịch QR thành công, tự cộng +1 điểm/đơn gốc cho Sales phụ trách (tối đa 1 điểm/đơn dù khách chuyển nhiều lần · Chi phí Marketing, không trừ hoa hồng). Chuyển khoản thường = 0 điểm.'
    ));

    const qrTableWrap = el(doc, 'div', 'ops-table-wrap');
    const qrTable = el(doc, 'table', 'ops-table');
    qrTable.setAttribute('data-qr-staff-points-table', 'true');
    const thead = doc.createElement('thead');
    const trHead = doc.createElement('tr');
    ['Mã NV', 'Nhân sự', 'Văn phòng', 'Đơn QR thành công', 'Điểm QR (+1/đơn)', 'Chi phí Marketing'].forEach((h) => {
      const th = doc.createElement('th');
      th.textContent = h;
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    qrTable.appendChild(thead);

    const tbody = doc.createElement('tbody');
    const qrRows = Array.isArray(qrStaffPointsSummary.rows) ? qrStaffPointsSummary.rows : [];
    if (!qrRows.length) {
      const tr = doc.createElement('tr');
      const td = doc.createElement('td');
      td.colSpan = 6;
      td.className = 'ops-help';
      td.textContent = 'Chưa có đơn hàng xác nhận thanh toán qua QR Tingee (chuyển khoản thường được 0 điểm QR).';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of qrRows) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-qr-staff-row', String(r.staffId || ''));
        [
          String(r.staffId || '—'),
          String(r.salesName || r.salesEmail || '—'),
          String(r.branch || '—'),
          String(Number(r.qrAutoPaidOrdersCount) || 0),
          `+${Number(r.qrPointsTotal) || 0} điểm`,
          `${formatVnd(Number(r.qrPointsValueVnd) || (Number(r.qrPointsTotal) || 0) * 1000)} (Chi phí Marketing)`
        ].forEach((val) => {
          const td = doc.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
    }
    qrTable.appendChild(tbody);
    qrTableWrap.appendChild(qrTable);
    qrSection.appendChild(qrTableWrap);
    root.appendChild(qrSection);

    // 4. Bottom Soft Mint Note Box
    const noteBox = el(doc, 'div', 'ops-fin-mint-note');
    noteBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Tài chính gọn đúng 4 khu chuẩn 2027'),
      el(doc, 'div', 'ops-fin-mint-note-desc', 'Đối soát (gồm Hóa đơn VAT) · Công nợ (gồm Công nợ Giám đốc) · Lương & hoa hồng · Báo cáo (chỉ đọc).')
    );
    root.appendChild(noteBox);
  }

  if (activeZone === 'hub') {
    renderHub();
    await loadSummary();
  } else {
    await mountSubSection(activeZone, activeSubTab, activeSubParams);
  }

  return () => {
    destroyed = true;
    runChildCleanup();
  };
}

export { mountOpsFinanceHubView as renderOpsFinanceHubView };
