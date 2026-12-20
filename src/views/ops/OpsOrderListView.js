/**
 * Times Travel CTV v6.8.1 — OpsOrderListView (src/views/ops/OpsOrderListView.js)
 * Role-based Order List strictly matching approved Images 05, 06, 07, 08:
 *  - Sales mobile/desktop: "Don cua toi", never repeats own name per card
 *  - Manager mobile: "Danh sach don", shows Sales + Branch per card
 *  - Accountant mobile: "Danh sach don" (Doi soat va chung tu)
 *  - Finance Desktop (Accountant / Manager with finance rights): "Danh sach don · Tai chinh" table (Image 08)
 *  - Persists filters & scroll position across navigation to Order Detail and back
 *  - 0 Emoji Unicode, 0 external CDN, strictly follows OPS_UI_CONTRACT_VER = '1.0'
 */

import { OPS_UI_CONTRACT_VER, OPS_UI_EVENTS } from '../../utils/OpsClient.js';

export const OPS_ORDER_LIST_CONTRACT_VER = OPS_UI_CONTRACT_VER;

const ORDER_TABS = Object.freeze([
  { key: 'ALL', label: 'Tất cả' },
  { key: 'BOOKING', label: 'Booking' },
  { key: 'RETAIL_SERVICE', label: 'Dịch vụ lẻ' },
  { key: 'TOUR_GROUP', label: 'Tour' }
]);

const ORDER_TYPE_LABELS = Object.freeze({
  BOOKING: 'Booking',
  RETAIL_SERVICE: 'Dịch vụ lẻ',
  TOUR_GROUP: 'Tour'
});

const STATUS_META = Object.freeze({
  confirmed: { label: 'Đã xác nhận', cls: 'st-confirmed' },
  waiting_supplier: { label: 'Chờ NCC', cls: 'st-waiting_supplier' },
  draft_unsent: { label: 'Chưa gửi', cls: 'st-draft_unsent' },
  completed: { label: 'Đã hoàn thành', cls: 'st-completed' },
  cancelled: { label: 'Đã hủy', cls: 'st-cancelled' },
  send_error: { label: 'Cần xử lý', cls: 'st-send_error' }
});

const STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'draft_unsent', label: 'Chưa gửi' },
  { value: 'waiting_supplier', label: 'Chờ NCC' },
  { value: 'confirmed', label: 'Đã xác nhận' },
  { value: 'completed', label: 'Đã hoàn thành' },
  { value: 'cancelled', label: 'Đã hủy' },
  { value: 'send_error', label: 'Cần xử lý / Gửi lỗi' }
]);

const DEFAULT_BRANCHES = Object.freeze(['Hà Nội', 'Đà Nẵng', 'Phú Thọ']);

const ACCOUNT_GROUP_OPTIONS = Object.freeze([
  { value: 'COMPANY_ACCOUNT', label: 'Tài khoản công ty', bit: 1 },
  { value: 'PERSONAL_ACCOUNT', label: 'Tài khoản cá nhân', bit: 2 },
  { value: 'CASH', label: 'Tiền mặt', bit: 4 }
]);

function getCurrentVnYm() {
  const vn = new Date(Date.now() + 7 * 3600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function createDefaultState() {
  return {
    orderType: 'ALL',
    q: '',
    status: '',
    bookedFrom: '',
    bookedTo: '',
    checkInFrom: '',
    checkInTo: '',
    dateFrom: '',
    dateTo: '',
    accountGroups: [],
    salesEmail: '',
    branch: '',
    needFixOnly: false,
    exportMonth: getCurrentVnYm(),
    filterOpen: false,
    scrollTop: 0
  };
}

let moduleState = createDefaultState();

export function getOpsOrderListState() {
  return { ...moduleState };
}

export function resetOpsOrderListState() {
  moduleState = createDefaultState();
}

function getSharedState(ctx) {
  if (ctx && typeof ctx === 'object') {
    if (!ctx.__opsOrderListState || typeof ctx.__opsOrderListState !== 'object') {
      ctx.__opsOrderListState = { ...moduleState };
    }
    return ctx.__opsOrderListState;
  }
  return moduleState;
}

function syncSharedState(ctx, state) {
  moduleState = { ...state };
  if (ctx && typeof ctx === 'object') {
    ctx.__opsOrderListState = { ...state };
  }
}

function formatNumberDot(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatVnd(amount) {
  return `${formatNumberDot(amount)}đ`;
}

function formatPaidOverTotal(actualReceived, totalReceivable) {
  return `${formatNumberDot(actualReceived)} / ${formatNumberDot(totalReceivable)}đ`;
}

function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return null;
  return { year: m[1], month: m[2], day: m[3], iso: `${m[1]}-${m[2]}-${m[3]}` };
}

function formatDateArrowRange(checkIn, checkOut) {
  const a = parseIsoDate(checkIn);
  const b = parseIsoDate(checkOut);
  if (!a && !b) return 'Chưa có ngày';
  if (a && !b) return `${a.day}/${a.month}/${a.year}`;
  if (!a && b) return `${b.day}/${b.month}/${b.year}`;
  if (a.year === b.year) {
    return `${a.day}/${a.month} \u2013 ${b.day}/${b.month}/${b.year}`;
  }
  return `${a.day}/${a.month}/${a.year} \u2013 ${b.day}/${b.month}/${b.year}`;
}

function formatCanonicalBranchCode(rawBranch) {
  const raw = String(rawBranch || '').trim();
  if (!raw) return '';
  const folded = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (folded === 'ONLINE') return 'ONLINE';
  if (folded === 'VPDN' || folded === 'DN' || folded.includes('DANANG')) return 'VPĐN';
  if (folded === 'VPPT' || folded === 'PT' || folded.includes('PHUTHO') || folded.includes('VIETTRI')) return 'VPPT';
  if (folded === 'VPHN' || folded === 'HN' || folded.includes('HANOI')) return 'VPHN';
  return raw.toUpperCase();
}

function formatBranchLabel(branch) {
  const canonical = formatCanonicalBranchCode(branch);
  return canonical || String(branch || '').trim();
}

function resolveNvptDisplay(order) {
  if (!order || typeof order !== 'object') return 'NVPT: Chưa xác định nhân viên';
  const branchCode = order.branchCode || formatCanonicalBranchCode(order.branch || '');
  let staffName = '';
  if (typeof order.salesStaffName === 'string') {
    staffName = order.salesStaffName.trim();
  } else {
    const candidate = String(order.salesName || '').trim();
    const localPart = String(order.salesEmail || '').trim().toLowerCase().split('@')[0] || '';
    const isGuestDup = Boolean(order.guestRepName && candidate.toLowerCase() === String(order.guestRepName).trim().toLowerCase());
    if (candidate && !candidate.includes('@') && (!localPart || candidate.toLowerCase() !== localPart) && !isGuestDup) {
      staffName = candidate;
    }
  }
  if (!staffName) return 'NVPT: Chưa xác định nhân viên';
  return branchCode ? `NVPT: ${staffName} \u00b7 ${branchCode}` : `NVPT: ${staffName}`;
}

function resolveCommissionStatus(order) {
  const raw = String(order?.commissionStatus || '').trim().toLowerCase();
  if (raw === 'rejected') return 'rejected';
  if (raw === 'approved' || raw === 'locked' || order?.isLocked === true) return 'approved';
  return 'pending';
}

const COMMISSION_STATUS_META = Object.freeze({
  pending: { label: 'Chờ duyệt', cls: 'is-pending' },
  approved: { label: 'Đã duyệt', cls: 'is-approved' },
  rejected: { label: 'Không duyệt', cls: 'is-rejected' }
});

function normalizeFold(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeOrderRow(raw = {}) {
  const totalReceivable = Math.max(0, Math.round(Number(raw.totalReceivable) || 0));
  const actualReceived = Math.max(0, Math.round(Number(raw.actualReceived) || 0));
  const remainingReceivable = raw.remainingReceivable !== undefined && raw.remainingReceivable !== null
    ? Math.max(0, Math.round(Number(raw.remainingReceivable) || 0))
    : Math.max(0, totalReceivable - actualReceived);
  const totalPayable = Math.max(0, Math.round(Number(raw.totalPayable ?? raw.totalNet) || 0));
  const actualPaid = raw.actualPaid !== undefined && raw.actualPaid !== null
    ? Math.max(0, Math.round(Number(raw.actualPaid) || 0))
    : undefined;
  const orderType = String(raw.orderType || 'BOOKING').toUpperCase();
  const status = String(raw.status || 'draft_unsent').toLowerCase();
  const checkIn = String(raw.checkIn || '').slice(0, 10);
  const activeHotelCheckIns = Array.isArray(raw.activeHotelCheckIns)
    ? raw.activeHotelCheckIns.map((d) => String(d || '').slice(0, 10)).filter(Boolean)
    : (checkIn ? [checkIn] : []);
  const cancelledHotelCheckIns = Array.isArray(raw.cancelledHotelCheckIns)
    ? raw.cancelledHotelCheckIns.map((d) => String(d || '').slice(0, 10)).filter(Boolean)
    : [];

  return {
    ...raw,
    orderCode: String(raw.orderCode || '').trim().toUpperCase(),
    orderType: ORDER_TYPE_LABELS[orderType] ? orderType : 'BOOKING',
    status: STATUS_META[status] ? status : 'draft_unsent',
    guestRepName: String(raw.guestRepName || '').trim(),
    guestPhone: String(raw.guestPhone || '').trim(),
    ctvName: String(raw.ctvName || '').trim(),
    salesEmail: String(raw.salesEmail || '').trim().toLowerCase(),
    salesName: String(raw.salesName || '').trim(),
    salesStaffId: String(raw.salesStaffId || '').trim().toUpperCase(),
    salesStaffName: typeof raw.salesStaffName === 'string' ? raw.salesStaffName.trim() : undefined,
    branch: String(raw.branch || '').trim(),
    branchCode: formatCanonicalBranchCode(raw.branchCode || raw.branch || ''),
    primaryServiceName: String(raw.primaryServiceName || raw.supplierName || '').trim(),
    itemCount: Math.max(1, Number(raw.itemCount) || 1),
    bookedDate: String(raw.bookedDate || '').slice(0, 10),
    checkIn,
    checkOut: String(raw.checkOut || '').slice(0, 10),
    activeHotelCheckIns,
    cancelledHotelCheckIns,
    confirmedAccountMask: Math.max(0, Math.min(63, Number(raw.confirmedAccountMask) || 0)),
    editRequestState: String(raw.editRequestState || '').trim().toLowerCase(),
    hasPendingRefund: raw.hasPendingRefund === true,
    totalRooms: Math.max(0, Number(raw.totalRooms) || 0),
    primarySupplierCodeRef: String(raw.primarySupplierCodeRef || '').trim(),
    totalReceivable,
    actualReceived,
    remainingReceivable,
    totalPayable,
    ...(actualPaid !== undefined ? { actualPaid } : {}),
    isLocked: raw.isLocked === true,
    isDeleted: raw.isDeleted === true || status === 'deleted',
    commissionStatus: String(raw.commissionStatus || (raw.isLocked === true ? 'approved' : 'pending')).toLowerCase(),
    invoiceStatus: String(raw.invoiceStatus || '').toLowerCase(),
    deleteRequested: raw.deleteRequested === true,
    netMissingCount: Math.max(0, Number(raw.netMissingCount) || 0),
    allotmentTag: String(raw.allotmentTag || '').trim(),
    updatedAtEpoch: Number(raw.updatedAtEpoch) || (Date.parse(raw.updatedAt || '') ? Math.floor(Date.parse(raw.updatedAt) / 1000) : 0)
  };
}

function createSvgIcon(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'tt-ol-icon-svg');

  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'search') {
    const c = doc.createElementNS(ns, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
    addPath('M13.5 13.5L17 17');
  } else if (kind === 'filter') {
    addPath('M3 5h14M6 10h8M8.5 15h3');
  } else if (kind === 'refresh') {
    addPath('M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7M16.5 3.5V7H13');
  } else if (kind === 'alert') {
    addPath('M10 3.2L17.2 16H2.8L10 3.2z');
    addPath('M10 8v3.6M10 14.2h.01');
  } else if (kind === 'close') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'lock') {
    addPath('M6 9V6.8a4 4 0 0 1 8 0V9');
    addPath('M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'x') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'download') {
    addPath('M10 3.5v9M6.5 9.5L10 13l3.5-3.5M4 15.5h12');
  } else if (kind === 'sheet') {
    addPath('M4 4.5A1.5 1.5 0 0 1 5.5 3h9A1.5 1.5 0 0 1 16 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 15.5v-11z');
    addPath('M4 8h12M9 8v9');
  } else if (kind === 'more') {
    for (const cy of ['4.5', '10', '15.5']) {
      const dot = doc.createElementNS(ns, 'circle');
      dot.setAttribute('cx', '10');
      dot.setAttribute('cy', cy);
      dot.setAttribute('r', '1.4');
      dot.setAttribute('fill', 'currentColor');
      dot.setAttribute('stroke', 'none');
      svg.appendChild(dot);
    }
  }
  return svg;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function resolveScrollContainer(hostEl) {
  let cur = hostEl;
  while (cur && cur !== hostEl.ownerDocument?.body && cur !== hostEl.ownerDocument?.documentElement) {
    if (cur.id === 'tt-ops-root' || cur.classList?.contains('tt-ops-main') || cur.classList?.contains('tt-ops-body')) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return hostEl?.ownerDocument?.defaultView || null;
}

function readScrollPos(scroller) {
  if (!scroller) return 0;
  if (typeof scroller.scrollTop === 'number') return scroller.scrollTop;
  if (typeof scroller.scrollY === 'number') return scroller.scrollY;
  return 0;
}

function writeScrollPos(scroller, top) {
  if (!scroller || !Number.isFinite(top) || top < 0) return;
  if (typeof scroller.scrollTop === 'number') {
    scroller.scrollTop = top;
  } else if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo(0, top);
  }
}

function countActiveAdvancedFilters(state, roleFlags) {
  let n = 0;
  if (state.status) n += 1;
  if (state.bookedFrom) n += 1;
  if (state.bookedTo) n += 1;
  if (state.checkInFrom || state.dateFrom) n += 1;
  if (state.checkInTo || state.dateTo) n += 1;
  if (Array.isArray(state.accountGroups) && state.accountGroups.length > 0) n += 1;
  if (roleFlags.canFilterSales && state.salesEmail) n += 1;
  if (roleFlags.canFilterBranch && state.branch) n += 1;
  return n;
}

function filterOrdersLocally(orders, state, roleFlags = {}) {
  const qFold = normalizeFold(state.q);
  const checkInFrom = state.checkInFrom || state.dateFrom || '';
  const checkInTo = state.checkInTo || state.dateTo || '';
  const bookedFrom = state.bookedFrom || '';
  const bookedTo = state.bookedTo || '';
  const accountGroups = Array.isArray(state.accountGroups) ? state.accountGroups : [];
  const isFilteringCancelled = state.status === 'cancelled';
  const canSeePaid = roleFlags.canSeeActualPaid === true;

  let reqAccountMask = 0;
  for (const val of accountGroups) {
    const opt = ACCOUNT_GROUP_OPTIONS.find((x) => x.value === val);
    if (!opt) continue;
    reqAccountMask |= canSeePaid ? (opt.bit | (opt.bit << 3)) : opt.bit;
  }

  return orders.filter((ord) => {
    if (state.orderType && state.orderType !== 'ALL' && ord.orderType !== state.orderType) {
      return false;
    }
    if (state.status && ord.status !== state.status) {
      return false;
    }
    if (state.needFixOnly === true) {
      const ers = String(ord.editRequestState || '').toLowerCase();
      if (ers !== 'open' && ers !== 'submitted_recheck') return false;
    }
    if (state.salesEmail && ord.salesEmail !== state.salesEmail.toLowerCase()) {
      return false;
    }
    if (state.branch) {
      const targetBr = normalizeFold(state.branch).replace(/^vp\s+/, '');
      const ordBr = normalizeFold(ord.branch).replace(/^vp\s+/, '');
      if (ordBr !== targetBr) return false;
    }
    if (bookedFrom || bookedTo) {
      const refBooked = ord.bookedDate || '';
      if (bookedFrom && refBooked && refBooked < bookedFrom) return false;
      if (bookedTo && refBooked && refBooked > bookedTo) return false;
      if (!refBooked) return false;
    }
    if (checkInFrom || checkInTo) {
      if (ord.orderType === 'RETAIL_SERVICE') return false;
      let dates = [];
      if (ord.status === 'cancelled') {
        if (!isFilteringCancelled) return false;
        dates = Array.from(new Set([
          ...(Array.isArray(ord.cancelledHotelCheckIns) ? ord.cancelledHotelCheckIns : []),
          ...(ord.checkIn ? [ord.checkIn] : [])
        ]));
      } else {
        dates = Array.isArray(ord.activeHotelCheckIns) && ord.activeHotelCheckIns.length > 0
          ? ord.activeHotelCheckIns
          : (ord.checkIn ? [ord.checkIn] : []);
      }
      const matched = dates.some((d) => (!checkInFrom || d >= checkInFrom) && (!checkInTo || d <= checkInTo));
      if (!matched) return false;
    }
    if (reqAccountMask > 0) {
      const rawMask = Math.max(0, Math.min(63, Number(ord.confirmedAccountMask) || 0));
      const effMask = canSeePaid ? rawMask : (rawMask & 7);
      if ((effMask & reqAccountMask) === 0) return false;
    }
    if (qFold) {
      const hay = normalizeFold([
        ord.orderCode,
        ord.primarySupplierCodeRef,
        ord.primaryServiceName,
        ord.guestRepName,
        ord.guestPhone,
        ord.ctvName,
        ord.salesName,
        ord.branch
      ].join(' '));
      if (!hay.includes(qFold)) return false;
    }
    return true;
  });
}

function resolveRoleContext(actor = {}) {
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
  const isSuperAdmin = !isPersonaReadOnly && actor.isSuperAdmin === true;
  const isAccountant = isSuperAdmin || actor.isAccountant === true || actor.permissions?.ops_finance === true;
  const isManager = isSuperAdmin || actor.isManager === true;
  const isOperator = isSuperAdmin || actor.isOperator === true;
  const canViewAllBranches = isSuperAdmin || actor.canViewAllBranches === true || isAccountant;
  const hasFinanceRights = Boolean(
    actor.canViewFinancialColumns === true || isSuperAdmin || isAccountant || isManager
  );
  const canSeeActualPaid = actor.canSeeActualPaid === false
    ? false
    : Boolean(actor.canSeeActualPaid === true || isSuperAdmin || isAccountant || isManager);
  const isAccountantOnly = Boolean(actor.isAccountant === true && !isManager && !isSuperAdmin);
  const isSalesOnly = Boolean(!isManager && !isAccountant && !isOperator && !isSuperAdmin);
  const canShowActionMenu = Boolean(
    hasFinanceRights || isOperator || actor.permissions?.ops_finance === true || actor.permissions?.ops_vouchers === true
  );
  const canApproveCommission = !isPersonaReadOnly && Boolean(
    isSuperAdmin || actor.canApproveCommission === true || (isAccountant && !actor.pilotPersonaActive) || actor.permissions?.ops_commissions === true
  );
  const canDeleteOrder = !isPersonaReadOnly && Boolean(isSuperAdmin || actor.canDeleteOrder === true);
  const branchText = String(actor.branchCode || actor.branch || '').trim();
  const branchScopeLabel = canViewAllBranches
    ? 'Tất cả chi nhánh'
    : (branchText ? formatBranchLabel(branchText) : 'Chi nhánh phụ trách');

  let mobileTitle = 'Danh sách đơn';
  let mobileSubtitle = `Quản lý \u00b7 ${branchScopeLabel}`;
  if (isSalesOnly) {
    mobileTitle = 'Đơn của tôi';
    mobileSubtitle = 'Sales \u00b7 Đơn mình phụ trách';
  } else if (isAccountantOnly) {
    mobileTitle = 'Danh sách đơn';
    mobileSubtitle = 'Kế toán \u00b7 Đối soát và chứng từ';
  }

  const desktopTitle = 'Danh sách đơn \u00b7 Tài chính';
  const desktopSubtitle = canViewAllBranches
    ? 'Kế toán / Quản lý được cấp quyền tài chính'
    : `Quản lý có quyền tài chính \u00b7 ${branchScopeLabel}`;

  return {
    isPersonaReadOnly,
    isSuperAdmin,
    isAccountant,
    isManager,
    isOperator,
    isAccountantOnly,
    isSalesOnly,
    canViewAllBranches,
    hasFinanceRights,
    canSeeActualPaid,
    canShowActionMenu,
    canApproveCommission,
    canDeleteOrder,
    canFilterSales: !isSalesOnly,
    canFilterBranch: canViewAllBranches,
    branchScopeLabel,
    mobileTitle,
    mobileSubtitle,
    desktopTitle,
    desktopSubtitle
  };
}

function buildFallbackExportNames(actorObj = {}, targetYm = '') {
  const safeYm = String(targetYm || getCurrentVnYm());
  const yyyy = safeYm.slice(0, 4);
  const mm = safeYm.slice(5, 7);
  const rawName = String(actorObj?.name || actorObj?.displayName || '').trim();
  const displayName = (rawName && !rawName.includes('@')) ? rawName : String(actorObj?.staffId || 'NV').trim();
  const safeFile = displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'NV';
  return {
    sheetBaseName: `Booking _ ${displayName} _ ${yyyy}`,
    xlsxFileName: `Booking_${safeFile}_${yyyy}_T${mm}.xlsx`,
    tabName: `T${mm} EXPORT ${yyyy}`
  };
}

export async function renderOpsOrderListView(hostEl, ctx = {}, params = {}) {
  if (!hostEl) return { destroy() {} };

  if (typeof hostEl.__ttOrderListCleanup === 'function') {
    hostEl.__ttOrderListCleanup();
    hostEl.__ttOrderListCleanup = null;
  }

  const doc = ctx.doc || hostEl.ownerDocument || document;
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const client = ctx?.client || null;
  const roleFlags = resolveRoleContext(actor);

  const state = getSharedState(ctx);
  if (params && typeof params === 'object') {
    if (params.orderType && ORDER_TABS.some((t) => t.key === params.orderType)) {
      state.orderType = params.orderType;
    }
    if (typeof params.q === 'string') state.q = params.q;
    if (typeof params.status === 'string') state.status = params.status;
    if (typeof params.needFixOnly === 'boolean') state.needFixOnly = params.needFixOnly;
    syncSharedState(ctx, state);
  }

  let allOrders = [];
  let uncAlerts = [];
  let uncDismissed = false;
  let isLoading = true;
  let errorMsg = '';
  let searchTimer = null;
  let destroyed = false;
  let openMenuEl = null;
  let activeModalEl = null;
  const busyCommCodes = new Set();

  function closeActionMenu() {
    if (openMenuEl && openMenuEl.parentNode) {
      openMenuEl.parentNode.removeChild(openMenuEl);
    }
    openMenuEl = null;
  }

  function lockBackgroundScroll(locked) {
    try {
      const rootEl = doc.getElementById('tt-ops-root');
      if (doc.body && doc.body.classList) doc.body.classList.toggle('tt-ops-modal-open', Boolean(locked));
      if (rootEl && rootEl.classList) rootEl.classList.toggle('tt-ops-modal-open', Boolean(locked));
    } catch (_) {}
  }

  function closeInlineModal() {
    if (activeModalEl && activeModalEl.parentNode) {
      activeModalEl.parentNode.removeChild(activeModalEl);
    }
    activeModalEl = null;
    lockBackgroundScroll(false);
  }

  const handleGlobalDocClick = (ev) => {
    if (openMenuEl && !openMenuEl.contains(ev.target)) {
      closeActionMenu();
    }
  };
  const handleGlobalKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      closeActionMenu();
      closeInlineModal();
    }
  };
  doc.addEventListener('click', handleGlobalDocClick);
  doc.addEventListener('keydown', handleGlobalKeyDown);

  const scroller = resolveScrollContainer(hostEl);
  const handleScroll = () => {
    if (destroyed) return;
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
  };
  if (scroller && typeof scroller.addEventListener === 'function') {
    scroller.addEventListener('scroll', handleScroll, { passive: true });
  }

  const win = doc.defaultView || (typeof globalThis.window !== 'undefined' ? globalThis.window : null);
  const handleCommentsUpdatedEvent = (ev) => {
    if (destroyed) return;
    const d = ev?.detail || {};
    const code = String(d.orderCode || '').trim().toUpperCase();
    if (!code) return;
    const idx = allOrders.findIndex((o) => o.orderCode === code);
    if (idx >= 0 && typeof d.editRequestState === 'string') {
      allOrders[idx] = { ...allOrders[idx], editRequestState: d.editRequestState.toLowerCase() };
      renderResults();
    }
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, handleCommentsUpdatedEvent);
  }

  const cleanup = () => {
    destroyed = true;
    closeActionMenu();
    closeInlineModal();
    doc.removeEventListener('click', handleGlobalDocClick);
    doc.removeEventListener('keydown', handleGlobalKeyDown);
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, handleCommentsUpdatedEvent);
    }
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (scroller && typeof scroller.removeEventListener === 'function') {
      scroller.removeEventListener('scroll', handleScroll);
    }
  };
  hostEl.__ttOrderListCleanup = cleanup;

  const openOrderDetail = (orderCode) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenOrderDetail === 'function') {
      ctx.onOpenOrderDetail(orderCode);
    } else if (typeof ctx.navigate === 'function') {
      ctx.navigate('order-detail', { orderCode });
    }
  };

  const openVatForOrder = (orderCode) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.navigate === 'function') {
      ctx.navigate('invoices', { orderCode });
    } else if (typeof ctx.onToast === 'function') {
      ctx.onToast(`Yêu cầu xuất VAT cho đơn ${orderCode}`, 'info');
    }
  };

  const openFinanceDrawer = (order) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenFinanceDrawer === 'function') {
      ctx.onOpenFinanceDrawer(order);
    } else if (typeof ctx.onToast === 'function') {
      ctx.onToast(`Thu chi đơn ${order.orderCode}`, 'info');
    }
  };

  async function handleCommissionDecision(order, decision) {
    if (!order?.orderCode || !client || busyCommCodes.has(order.orderCode)) return;
    busyCommCodes.add(order.orderCode);
    renderResults();
    try {
      const res = await client.setCommissionDecision(order.orderCode, decision);
      if (destroyed) return;
      const updated = res?.order || {};
      const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
      if (idx >= 0) {
        allOrders[idx] = normalizeOrderRow({
          ...allOrders[idx],
          ...updated,
          isLocked: decision === 'approved',
          commissionStatus: decision
        });
      }
      ctx.onToast?.(
        decision === 'approved'
          ? `Đã duyệt hoa hồng & khóa đơn ${order.orderCode}.`
          : `Đã chuyển Không duyệt hoa hồng & mở khóa đơn ${order.orderCode}.`,
        'success'
      );
    } catch (err) {
      if (!destroyed) {
        ctx.onToast?.(err?.message || 'Không thể cập nhật quyết định hoa hồng.', 'error');
      }
    } finally {
      busyCommCodes.delete(order.orderCode);
      if (!destroyed) renderResults();
    }
  }

  function openDeleteActionModal(order, mode) {
    closeActionMenu();
    closeInlineModal();
    const isConfirm = mode === 'confirm';
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(
      doc,
      'h3',
      'tt-ol-modal-title',
      isConfirm ? `Xóa mềm đơn ${order.orderCode}` : `Yêu cầu xóa đơn ${order.orderCode}`
    ));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    body.appendChild(el(
      doc,
      'div',
      'tt-ol-note-box',
      isConfirm
        ? 'Xóa mềm sẽ ẩn đơn khỏi danh sách hoạt động, tự động hủy bản nháp VAT/HH chưa phát hành/chi trả và bị chặn nếu đơn đã có phát sinh thu/chi, hóa đơn đã xuất hoặc hoa hồng đã trả.'
        : 'Yêu cầu xóa sẽ gửi tới Kế toán Lan Anh xem xét và phê duyệt. Sales không thể tự xóa đơn trực tiếp.'
    ));

    const fReason = el(doc, 'label', 'tt-ol-field');
    fReason.appendChild(el(doc, 'span', 'tt-ol-label', isConfirm ? 'Lý do xóa mềm (tùy chọn)' : 'Lý do yêu cầu xóa *'));
    const ta = doc.createElement('textarea');
    ta.className = 'tt-ol-textarea';
    ta.placeholder = 'VD: Tạo nhầm đơn trùng, khách đổi kế hoạch trước khi đặt phòng...';
    fReason.appendChild(ta);
    body.appendChild(fReason);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);

    const okBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', isConfirm ? 'Xác nhận xóa mềm' : 'Gửi yêu cầu xóa');
    okBtn.type = 'button';
    okBtn.addEventListener('click', async () => {
      const reason = ta.value.trim();
      if (!isConfirm && !reason) {
        ctx.onToast?.('Vui lòng nhập lý do yêu cầu xóa đơn.', 'warn');
        ta.focus();
        return;
      }
      okBtn.disabled = true;
      try {
        if (isConfirm) {
          await client.confirmDeleteOrder(order.orderCode, reason);
          allOrders = allOrders.filter((o) => o.orderCode !== order.orderCode);
          ctx.onToast?.(`Đã xóa mềm đơn ${order.orderCode}.`, 'success');
        } else {
          await client.requestDeleteOrder(order.orderCode, reason);
          const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
          if (idx >= 0) allOrders[idx] = { ...allOrders[idx], deleteRequested: true };
          ctx.onToast?.(`Đã gửi yêu cầu xóa đơn ${order.orderCode} tới Kế toán.`, 'success');
        }
        closeInlineModal();
        renderResults();
      } catch (err) {
        ctx.onToast?.(err?.message || 'Thao tác xóa đơn không thành công.', 'error');
        okBtn.disabled = false;
      }
    });

    foot.append(cancelBtn, okBtn);
    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  // Root scaffold (kept stable while inner list/banners re-render cleanly)
  hostEl.innerHTML = '';
  const root = el(
    doc,
    'section',
    `tt-ops-ls-wrap tt-ol-root${roleFlags.hasFinanceRights ? ' has-finance-table' : ''}`
  );
  root.setAttribute('data-ops-view', 'orders');
  root.setAttribute('data-ops-contract', OPS_ORDER_LIST_CONTRACT_VER);
  hostEl.appendChild(root);

  // Header
  const head = el(doc, 'header', 'tt-ol-head');
  const headMain = el(doc, 'div', 'tt-ol-head-main');
  headMain.appendChild(el(doc, 'p', 'tt-ol-eyebrow', 'TIMES TRAVEL / KHU LÀM VIỆC'));

  const h1Mobile = el(doc, 'h1', 'tt-ol-title tt-ol-title-mobile', roleFlags.mobileTitle);
  const subMobile = el(doc, 'p', 'tt-ol-subtitle tt-ol-subtitle-mobile', roleFlags.mobileSubtitle);
  headMain.appendChild(h1Mobile);
  headMain.appendChild(subMobile);

  if (roleFlags.hasFinanceRights) {
    headMain.appendChild(el(doc, 'h1', 'tt-ol-title tt-ol-title-desktop', roleFlags.desktopTitle));
    headMain.appendChild(el(doc, 'p', 'tt-ol-subtitle tt-ol-subtitle-desktop', roleFlags.desktopSubtitle));
  }
  head.appendChild(headMain);

  const headActions = el(doc, 'div', 'tt-ol-head-actions');
  const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-ol-btn-reload');
  refreshBtn.type = 'button';
  refreshBtn.setAttribute('aria-label', 'Tải lại danh sách đơn');
  refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
  refreshBtn.appendChild(el(doc, 'span', 'tt-ol-btn-reload-lbl', 'Tải lại'));
  refreshBtn.addEventListener('click', () => {
    loadData({ keepScroll: true });
  });
  headActions.appendChild(refreshBtn);

  if (!roleFlags.isPersonaReadOnly && (typeof ctx.onOpenDetailedOrder === 'function' || typeof ctx.navigate === 'function')) {
    const addBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm tt-ol-btn-create');
    addBtn.type = 'button';
    addBtn.setAttribute('data-action', 'open-create-order');
    addBtn.appendChild(el(doc, 'span', 'tt-ol-btn-create-short', '+ Tạo đơn'));
    addBtn.appendChild(el(doc, 'span', 'tt-ol-btn-create-full', '+ Tạo đơn'));
    addBtn.addEventListener('click', () => {
      state.scrollTop = readScrollPos(scroller);
      syncSharedState(ctx, state);
      if (typeof ctx.onOpenDetailedOrder === 'function') {
        ctx.onOpenDetailedOrder({});
      } else {
        ctx.navigate('create-order', {});
      }
    });
    headActions.appendChild(addBtn);
  }
  head.appendChild(headActions);
  root.appendChild(head);

  // UNC Alerts slot
  const uncSlot = el(doc, 'div', 'tt-ol-unc-slot');
  root.appendChild(uncSlot);

  // Surface container
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // Tabs
  const tabsBar = el(doc, 'div', 'tt-ol-tabs');
  tabsBar.setAttribute('role', 'tablist');
  tabsBar.setAttribute('aria-label', 'Lọc theo loại đơn');
  const tabButtons = new Map();
  for (const tab of ORDER_TABS) {
    const btn = el(doc, 'button', `tt-ol-tab${state.orderType === tab.key ? ' is-active' : ''}`, tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', state.orderType === tab.key ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (state.orderType === tab.key) return;
      state.orderType = tab.key;
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      updateTabsUi();
      loadData({ keepScroll: false });
    });
    tabButtons.set(tab.key, btn);
    tabsBar.appendChild(btn);
  }
  surface.appendChild(tabsBar);

  function updateTabsUi() {
    for (const [key, btn] of tabButtons.entries()) {
      const active = state.orderType === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  // Search + Filter button toolbar
  const toolbar = el(doc, 'div', 'tt-ol-toolbar');
  const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
  const searchIcon = el(doc, 'span', 'tt-ol-search-icon');
  searchIcon.appendChild(createSvgIcon(doc, 'search'));
  searchWrap.appendChild(searchIcon);

  const searchInput = doc.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tt-ol-search-input';
  searchInput.placeholder = 'Mã, CODE, tên khách, số điện thoại...';
  searchInput.setAttribute('aria-label', 'Tìm kiếm đơn hàng theo mã nội bộ, CODE, khách sạn, tên hoặc số điện thoại khách');
  searchInput.value = state.q || '';
  searchWrap.appendChild(searchInput);

  const clearSearchBtn = el(doc, 'button', 'tt-ol-search-clear');
  clearSearchBtn.type = 'button';
  clearSearchBtn.setAttribute('aria-label', 'Xóa từ khóa tìm kiếm');
  clearSearchBtn.appendChild(createSvgIcon(doc, 'close'));
  clearSearchBtn.hidden = !state.q;
  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.q = '';
    clearSearchBtn.hidden = true;
    syncSharedState(ctx, state);
    renderResults();
    loadData({ keepScroll: false });
  });
  searchWrap.appendChild(clearSearchBtn);

  searchInput.addEventListener('input', () => {
    state.q = searchInput.value;
    clearSearchBtn.hidden = !state.q;
    syncSharedState(ctx, state);
    renderResults();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      loadData({ keepScroll: false, silent: true });
    }, 240);
  });
  toolbar.appendChild(searchWrap);

  const filterToggleBtn = el(doc, 'button', 'tt-ol-filter-btn');
  filterToggleBtn.type = 'button';
  filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
  toolbar.appendChild(filterToggleBtn);
  surface.appendChild(toolbar);

  // Filter Panel slot
  const filterPanelSlot = el(doc, 'div', 'tt-ol-filter-slot');
  surface.appendChild(filterPanelSlot);

  // Issue #7: Monthly "Xuất đơn của tôi" bar (Month YYYY-MM GMT+7 + Excel .xlsx + Google Sheets / Pilot Sheet Mirror)
  const exportBar = el(doc, 'div', 'tt-ol-export-bar');
  exportBar.setAttribute('data-ops-monthly-export', 'true');
  const exportMonthWrap = el(doc, 'label', 'tt-ol-export-month-wrap');
  exportMonthWrap.appendChild(el(doc, 'span', 'tt-ol-export-lbl', 'Xuất đơn theo tháng'));
  const exportMonthInput = doc.createElement('input');
  exportMonthInput.type = 'month';
  exportMonthInput.className = 'tt-ol-input tt-ol-export-month';
  exportMonthInput.setAttribute('aria-label', 'Chọn tháng tạo đơn (GMT+7) để xuất');
  exportMonthInput.value = state.exportMonth || getCurrentVnYm();
  exportMonthInput.addEventListener('change', () => {
    state.exportMonth = exportMonthInput.value || getCurrentVnYm();
    syncSharedState(ctx, state);
  });
  exportMonthWrap.appendChild(exportMonthInput);

  const exportActions = el(doc, 'div', 'tt-ol-export-actions');
  const exportXlsxBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm');
  exportXlsxBtn.type = 'button';
  exportXlsxBtn.setAttribute('data-action', 'export-my-orders-xlsx');
  exportXlsxBtn.appendChild(createSvgIcon(doc, 'download'));
  exportXlsxBtn.appendChild(el(doc, 'span', '', 'Xuất Excel (.xlsx)'));

  const exportSheetBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
  exportSheetBtn.type = 'button';
  exportSheetBtn.setAttribute('data-action', 'export-my-orders-gsheet');
  exportSheetBtn.appendChild(createSvgIcon(doc, 'sheet'));
  exportSheetBtn.appendChild(el(doc, 'span', '', 'Lưu Google Trang tính'));

  function openPilotSheetMirrorModal(resPayload, targetYm) {
    closeInlineModal();
    const spec = resPayload?.spec || {};
    const rows = Array.isArray(spec.rows) ? spec.rows : [];
    const summaryTop = spec.summaryTopRow || {};
    const fallbackNames = buildFallbackExportNames(actor, targetYm);
    const fileName = resPayload?.fileName || fallbackNames.sheetBaseName;
    const tabName = resPayload?.tabName || fallbackNames.tabName;
    const sheetUrl = resPayload?.spreadsheetUrl || resPayload?.url || '';
    const isLiveSheet = Boolean(
      resPayload?.driver === 'google_sheets_api'
      && sheetUrl
      && resPayload?.isPreviewOnly !== true
    );
    const isPreviewOnly = !isLiveSheet;

    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop is-mirror-sheet');
    backdrop.setAttribute('data-ops-export-modal', isPreviewOnly ? 'pilot_preview' : 'live_gsheet');
    const modal = el(doc, 'div', 'tt-ol-modal tt-ol-mirror-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const mHead = el(doc, 'div', 'tt-ol-modal-head');
    mHead.appendChild(el(
      doc,
      'h3',
      'tt-ol-modal-title',
      isPreviewOnly ? `Xem trước Google Trang tính (Pilot) · ${fileName}` : `Google Trang tính · ${fileName}`
    ));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    mHead.appendChild(closeBtn);

    const mBody = el(doc, 'div', 'tt-ol-modal-body');

    if (isPreviewOnly) {
      const previewNotice = el(
        doc,
        'div',
        'tt-ol-mirror-preview-banner',
        'Chế độ Xem trước Pilot: Dữ liệu chỉ lưu trong bản xem trước Pilot Mirror (chưa tạo hay ghi file thật trên Google Drive). Mọi ghi chú tay ở Cột 13 (Note) được bảo toàn khi xuất lại.'
      );
      previewNotice.setAttribute('data-pilot-preview-banner', 'true');
      mBody.appendChild(previewNotice);
    }

    const infoBox = el(doc, 'div', 'tt-ol-note-box');
    const noteParts = [
      `Tab: ${tabName}`,
      `${rows.length} đơn`,
      `Bảo toàn ${Number(resPayload?.preservedManualNotesCount) || 0} ghi chú riêng`,
      spec.canSeeActualPaid === false ? '22 cột Sales (đã bỏ Thực chi)' : 'Đủ 23 cột chuẩn'
    ];
    if (Number(spec.missingNetOrdersCount || 0) > 0) {
      noteParts.push(`Còn ${spec.missingNetOrdersCount} đơn Chờ NET`);
    }
    infoBox.textContent = noteParts.join(' · ');
    mBody.appendChild(infoBox);

    if (isLiveSheet) {
      const linkRow = el(doc, 'div', 'tt-ol-mirror-link-row');
      const a = doc.createElement('a');
      a.href = sheetUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm';
      a.setAttribute('data-action', 'open-live-gsheet');
      a.textContent = 'Mở Google Trang tính';
      linkRow.appendChild(a);
      mBody.appendChild(linkRow);
    }

    const sumRow = el(doc, 'div', 'tt-ol-mirror-summary');
    sumRow.textContent = `Dòng 1 Tổng tháng ${targetYm}: Tổng thu ${formatVnd(summaryTop.totalReceivable || 0)} · Thực thu ${formatVnd(summaryTop.actualReceived || 0)} · Lợi nhuận ${formatVnd(summaryTop.orderProfit || 0)} · Còn nợ ${formatVnd(summaryTop.remainingReceivable || 0)}`;
    mBody.appendChild(sumRow);

    const noteInputs = new Map();
    const tblWrap = el(doc, 'div', 'tt-ol-mirror-table-wrap');
    const tbl = el(doc, 'table', 'tt-ol-mirror-table');
    const thRow = doc.createElement('tr');
    for (const h of ['Mã Code', 'Khách / Dịch vụ', 'Tổng thu', 'Lợi nhuận', 'Note (Cột 13 · Nhập tay)']) {
      thRow.appendChild(el(doc, 'th', '', h));
    }
    const thead = doc.createElement('thead');
    thead.appendChild(thRow);
    tbl.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (rows.length === 0) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', '', `Không có đơn nào tạo trong tháng ${targetYm}.`);
      td.colSpan = 5;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of rows) {
        const tr = doc.createElement('tr');
        const combinedCodeText = r.combinedOrderCode
          || (r.supplierCodeRefs
            ? `Mã nội bộ: ${r.orderCode || ''}\nCODE NCC: ${r.supplierCodeRefs}`
            : `Mã nội bộ: ${r.orderCode || ''}`);
        tr.appendChild(el(doc, 'td', 'is-code is-multiline', combinedCodeText));
        tr.appendChild(el(doc, 'td', '', `${r.guestRepName || ''} · ${r.serviceNames || ''}`));
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(r.totalReceivable || 0)));
        tr.appendChild(el(doc, 'td', 'is-num', typeof r.orderProfit === 'number' ? formatVnd(r.orderProfit) : String(r.orderProfit || 'Chờ NET')));
        const tdNote = doc.createElement('td');
        const inp = doc.createElement('input');
        inp.type = 'text';
        inp.className = 'tt-ol-input tt-ol-mirror-note-input';
        inp.value = String(r.manualPrivateNote ?? r.note ?? '');
        inp.disabled = roleFlags.isPersonaReadOnly;
        inp.placeholder = 'Ghi chú riêng (xóa trắng để bỏ ghi chú)...';
        inp.setAttribute('data-mirror-note-order', r.orderCode || '');
        noteInputs.set(r.orderCode, inp);
        tdNote.appendChild(inp);
        tr.appendChild(tdNote);
        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    mBody.appendChild(tblWrap);

    const mFoot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);

    const saveNotesBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
      isPreviewOnly ? 'Lưu Note & Cập nhật xem trước' : 'Lưu Note & Xuất lại'
    );
    saveNotesBtn.type = 'button';
    saveNotesBtn.disabled = rows.length === 0 || roleFlags.isPersonaReadOnly;
    saveNotesBtn.addEventListener('click', async () => {
      const manualNotesPatch = {};
      for (const [code, inp] of noteInputs.entries()) {
        manualNotesPatch[code] = inp.value.trim();
      }
      saveNotesBtn.disabled = true;
      saveNotesBtn.textContent = 'Đang lưu & đồng bộ...';
      try {
        const res2 = await client.exportMyOrdersMonthly({
          mode: 'gsheet',
          ym: targetYm,
          manualNotesPatch
        });
        ctx.onToast?.(
          isPreviewOnly
            ? `Đã cập nhật Note trong bản Xem trước Pilot (${tabName}).`
            : `Đã lưu & bảo toàn Note cho Google Trang tính (${tabName}).`,
          'success'
        );
        openPilotSheetMirrorModal(res2, targetYm);
      } catch (err) {
        ctx.onToast?.(err?.message || 'Không thể lưu Note.', 'error');
        saveNotesBtn.disabled = false;
        saveNotesBtn.textContent = isPreviewOnly ? 'Lưu Note & Cập nhật xem trước' : 'Lưu Note & Xuất lại';
      }
    });

    mFoot.append(cancelBtn, saveNotesBtn);
    modal.append(mHead, mBody, mFoot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  exportXlsxBtn.addEventListener('click', async () => {
    if (!client || typeof client.exportMyOrdersMonthly !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tính năng xuất Excel.', 'warn');
      return;
    }
    const ym = exportMonthInput.value || state.exportMonth || getCurrentVnYm();
    state.exportMonth = ym;
    syncSharedState(ctx, state);
    exportXlsxBtn.disabled = true;
    try {
      const res = await client.exportMyOrdersMonthly({ mode: 'xlsx_data', ym });
      const spec = res?.spec || {};
      const fallbackNames = buildFallbackExportNames(actor, ym);
      const { buildOpsWorkbookXlsx, triggerXlsxDownload } = await import('../../utils/OpsXlsxBuilder.js');
      const tabName = res?.tabName || fallbackNames.tabName;
      const bytes = buildOpsWorkbookXlsx({
        sheets: [{
          name: tabName,
          columns: spec.columns || [],
          rows: spec.rows || [],
          summaryTopRow: spec.summaryTopRow || null
        }],
        canViewFinancialColumns: true,
        canViewNet: true,
        canViewCommission: true,
        canViewActualPaid: spec.canSeeActualPaid === true
      });
      const fileName = res?.xlsxFileName || res?.fileName || fallbackNames.xlsxFileName;
      triggerXlsxDownload(bytes, fileName);
      const count = Array.isArray(spec.rows) ? spec.rows.length : 0;
      const warnNet = Number(spec.missingNetOrdersCount || 0) > 0
        ? ` (${spec.missingNetOrdersCount} đơn Chờ NET)`
        : '';
      ctx.onToast?.(`Đã xuất ${count} đơn tháng ${ym} ra ${fileName}${warnNet}.`, 'success');
    } catch (err) {
      ctx.onToast?.(err?.message || 'Không thể xuất file Excel tháng này.', 'error');
    } finally {
      if (!destroyed) exportXlsxBtn.disabled = false;
    }
  });

  exportSheetBtn.addEventListener('click', async () => {
    if (!client || typeof client.exportMyOrdersMonthly !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tính năng Lưu Google Trang tính.', 'warn');
      return;
    }
    const ym = exportMonthInput.value || state.exportMonth || getCurrentVnYm();
    state.exportMonth = ym;
    syncSharedState(ctx, state);
    exportSheetBtn.disabled = true;
    try {
      const res = await client.exportMyOrdersMonthly({ mode: 'gsheet', ym });
      if (destroyed) return;
      const isLiveSheet = Boolean(
        res?.driver === 'google_sheets_api'
        && (res?.spreadsheetUrl || res?.url)
        && res?.isPreviewOnly !== true
      );
      if (isLiveSheet) {
        ctx.onToast?.(`Đã lưu Google Trang tính ${res.fileName || ''} (${res.tabName || ym}).`, 'success');
      } else {
        ctx.onToast?.(`Đã tạo bản Xem trước Pilot (${res?.fileName || ''} · ${res?.tabName || ym}) — chưa ghi file thật lên Google Drive.`, 'info');
      }
      openPilotSheetMirrorModal(res, ym);
    } catch (err) {
      ctx.onToast?.(err?.message || 'Không thể lưu sang Google Trang tính.', 'error');
    } finally {
      if (!destroyed) exportSheetBtn.disabled = false;
    }
  });

  exportActions.append(exportXlsxBtn, exportSheetBtn);
  exportBar.append(exportMonthWrap, exportActions);
  surface.appendChild(exportBar);

  function renderFilterButtonLabel() {
    const activeCount = countActiveAdvancedFilters(state, roleFlags);
    filterToggleBtn.innerHTML = '';
    filterToggleBtn.classList.toggle('has-active', activeCount > 0 || state.filterOpen);
    filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
    filterToggleBtn.appendChild(createSvgIcon(doc, 'filter'));
    filterToggleBtn.appendChild(doc.createTextNode('Bộ lọc'));
    if (activeCount > 0) {
      filterToggleBtn.appendChild(el(doc, 'span', 'tt-ol-filter-badge', String(activeCount)));
    }
  }

  filterToggleBtn.addEventListener('click', () => {
    state.filterOpen = !state.filterOpen;
    syncSharedState(ctx, state);
    renderFilterButtonLabel();
    renderFilterPanel();
  });

  function renderFilterPanel() {
    filterPanelSlot.innerHTML = '';
    if (!state.filterOpen) return;

    const panel = el(doc, 'div', 'tt-ol-filter-panel');
    const grid = el(doc, 'div', 'tt-ol-filter-grid');

    // Status
    const fStatus = el(doc, 'label', 'tt-ol-field');
    fStatus.appendChild(el(doc, 'span', 'tt-ol-label', 'Trạng thái'));
    const statusSel = doc.createElement('select');
    statusSel.className = 'tt-ol-select';
    statusSel.setAttribute('data-filter', 'status');
    for (const opt of STATUS_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.status === opt.value) o.selected = true;
      statusSel.appendChild(o);
    }
    fStatus.appendChild(statusSel);
    grid.appendChild(fStatus);

    // Filter 1 (Issue #3): Ngày đặt booking (GMT+7)
    const fBookedFrom = el(doc, 'label', 'tt-ol-field');
    fBookedFrom.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày đặt booking từ'));
    const bookedFromInput = doc.createElement('input');
    bookedFromInput.type = 'date';
    bookedFromInput.className = 'tt-ol-input';
    bookedFromInput.setAttribute('data-filter', 'bookedFrom');
    bookedFromInput.value = state.bookedFrom || '';
    fBookedFrom.appendChild(bookedFromInput);
    grid.appendChild(fBookedFrom);

    const fBookedTo = el(doc, 'label', 'tt-ol-field');
    fBookedTo.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày đặt booking đến'));
    const bookedToInput = doc.createElement('input');
    bookedToInput.type = 'date';
    bookedToInput.className = 'tt-ol-input';
    bookedToInput.setAttribute('data-filter', 'bookedTo');
    bookedToInput.value = state.bookedTo || '';
    fBookedTo.appendChild(bookedToInput);
    grid.appendChild(fBookedTo);

    // Filter 2 (Issue #3): Ngày lưu trú check-in (active hotels; cancelled only when status='cancelled')
    const fFrom = el(doc, 'label', 'tt-ol-field');
    fFrom.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày lưu trú (check-in) từ'));
    const fromInput = doc.createElement('input');
    fromInput.type = 'date';
    fromInput.className = 'tt-ol-input';
    fromInput.setAttribute('data-filter', 'checkInFrom');
    fromInput.value = state.checkInFrom || state.dateFrom || '';
    fFrom.appendChild(fromInput);
    grid.appendChild(fFrom);

    const fTo = el(doc, 'label', 'tt-ol-field');
    fTo.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày lưu trú (check-in) đến'));
    const toInput = doc.createElement('input');
    toInput.type = 'date';
    toInput.className = 'tt-ol-input';
    toInput.setAttribute('data-filter', 'checkInTo');
    toInput.value = state.checkInTo || state.dateTo || '';
    fTo.appendChild(toInput);
    grid.appendChild(fTo);

    // Sales filter (Manager / Accountant / SuperAdmin)
    let salesSel = null;
    if (roleFlags.canFilterSales) {
      const fSales = el(doc, 'label', 'tt-ol-field');
      fSales.appendChild(el(doc, 'span', 'tt-ol-label', 'Nhân viên Sales'));
      salesSel = doc.createElement('select');
      salesSel.className = 'tt-ol-select';
      salesSel.setAttribute('data-filter', 'salesEmail');
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tất cả Sales';
      salesSel.appendChild(allOpt);

      const salesMap = new Map();
      for (const ord of allOrders) {
        if (ord.salesEmail) {
          salesMap.set(ord.salesEmail, ord.salesName || ord.salesEmail);
        }
      }
      if (state.salesEmail && !salesMap.has(state.salesEmail)) {
        salesMap.set(state.salesEmail, state.salesEmail);
      }
      for (const [email, name] of salesMap.entries()) {
        const o = doc.createElement('option');
        o.value = email;
        o.textContent = name === email ? email : `${name} (${email})`;
        if (state.salesEmail === email) o.selected = true;
        salesSel.appendChild(o);
      }
      fSales.appendChild(salesSel);
      grid.appendChild(fSales);
    }

    // Branch filter (All-branches scope)
    let branchSel = null;
    if (roleFlags.canFilterBranch) {
      const fBr = el(doc, 'label', 'tt-ol-field');
      fBr.appendChild(el(doc, 'span', 'tt-ol-label', 'Chi nhánh'));
      branchSel = doc.createElement('select');
      branchSel.className = 'tt-ol-select';
      branchSel.setAttribute('data-filter', 'branch');
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tất cả chi nhánh';
      branchSel.appendChild(allOpt);

      const branchSet = new Set(DEFAULT_BRANCHES);
      for (const ord of allOrders) {
        if (ord.branch) branchSet.add(ord.branch.replace(/^VP\s+/i, '').trim());
      }
      if (state.branch) branchSet.add(state.branch.replace(/^VP\s+/i, '').trim());
      for (const br of branchSet) {
        if (!br) continue;
        const o = doc.createElement('option');
        o.value = br;
        o.textContent = formatBranchLabel(br);
        if (normalizeFold(state.branch).replace(/^vp\s+/, '') === normalizeFold(br)) {
          o.selected = true;
        }
        branchSel.appendChild(o);
      }
      fBr.appendChild(branchSel);
      grid.appendChild(fBr);
    }

    panel.appendChild(grid);

    // Filter 3 (Issue #3): Tài khoản (chỉ đối chiếu giao dịch đã xác nhận; Sales chỉ xét Thực thu)
    const accSection = el(doc, 'div', 'tt-ol-account-filter');
    const accHead = el(doc, 'div', 'tt-ol-account-head');
    accHead.appendChild(el(doc, 'span', 'tt-ol-label', 'Tài khoản (giao dịch đã xác nhận)'));
    accHead.appendChild(el(
      doc,
      'span',
      'tt-ol-account-hint',
      roleFlags.canSeeActualPaid
        ? 'Chọn 1 hoặc nhiều nhóm tài khoản'
        : 'Chỉ lọc theo Thực thu đã xác nhận'
    ));
    accSection.appendChild(accHead);

    const draftAccSet = new Set(Array.isArray(state.accountGroups) ? state.accountGroups : []);
    const accChips = el(doc, 'div', 'tt-ol-account-chips');
    for (const opt of ACCOUNT_GROUP_OPTIONS) {
      const chip = el(doc, 'label', `tt-ol-account-chip${draftAccSet.has(opt.value) ? ' is-selected' : ''}`);
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.value = opt.value;
      cb.checked = draftAccSet.has(opt.value);
      cb.setAttribute('data-filter-account', opt.value);
      cb.addEventListener('change', () => {
        if (cb.checked) draftAccSet.add(opt.value);
        else draftAccSet.delete(opt.value);
        chip.classList.toggle('is-selected', cb.checked);
      });
      chip.append(cb, el(doc, 'span', '', opt.label));
      accChips.appendChild(chip);
    }
    accSection.appendChild(accChips);
    panel.appendChild(accSection);

    const actions = el(doc, 'div', 'tt-ol-filter-actions');
    const resetBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Xóa bộ lọc');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      state.status = '';
      state.bookedFrom = '';
      state.bookedTo = '';
      state.checkInFrom = '';
      state.checkInTo = '';
      state.dateFrom = '';
      state.dateTo = '';
      state.accountGroups = [];
      state.salesEmail = '';
      state.branch = '';
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderFilterPanel();
      loadData({ keepScroll: false });
    });

    const applyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Áp dụng bộ lọc');
    applyBtn.type = 'button';
    applyBtn.addEventListener('click', () => {
      state.status = statusSel.value;
      state.bookedFrom = bookedFromInput.value;
      state.bookedTo = bookedToInput.value;
      state.checkInFrom = fromInput.value;
      state.checkInTo = toInput.value;
      state.dateFrom = fromInput.value;
      state.dateTo = toInput.value;
      state.accountGroups = Array.from(draftAccSet);
      if (salesSel) state.salesEmail = salesSel.value;
      if (branchSel) state.branch = branchSel.value;
      state.filterOpen = false;
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderFilterPanel();
      loadData({ keepScroll: false });
    });

    actions.appendChild(resetBtn);
    actions.appendChild(applyBtn);
    panel.appendChild(actions);
    filterPanelSlot.appendChild(panel);
  }

  // Meta hint & count row
  const metaRow = el(doc, 'div', 'tt-ol-meta-row');
  surface.appendChild(metaRow);

  // Content container (Cards + Desktop Finance Table)
  const resultsSlot = el(doc, 'div', 'tt-ol-results-slot');
  surface.appendChild(resultsSlot);

  // Footer instructions matching Images 05, 06, 08
  const footMobile = el(doc, 'p', 'tt-ol-foot-note tt-ol-foot-note-mobile', 'Bấm mã nội bộ màu xanh để mở Chi tiết đơn.');
  surface.appendChild(footMobile);
  if (roleFlags.hasFinanceRights) {
    const footDesktop = el(
      doc,
      'p',
      'tt-ol-foot-note tt-ol-foot-note-desktop',
      'Bấm mã nội bộ để mở đơn. Dấu \u22ef dành cho chứng từ và thao tác theo quyền.'
    );
    surface.appendChild(footDesktop);
  }

  function renderUncBanner() {
    uncSlot.innerHTML = '';
    if (uncDismissed || !Array.isArray(uncAlerts) || uncAlerts.length === 0) return;

    const hasUrgent = uncAlerts.some((a) => a.tier === '2h_urgent');
    const banner = el(doc, 'div', `tt-ol-unc-banner${hasUrgent ? ' is-urgent' : ''}`);
    banner.setAttribute('role', 'status');

    const headRow = el(doc, 'div', 'tt-ol-unc-head');
    const title = el(doc, 'div', 'tt-ol-unc-title');
    title.appendChild(createSvgIcon(doc, 'alert'));
    const urgentCount = uncAlerts.filter((a) => a.tier === '2h_urgent').length;
    const summaryText = urgentCount > 0
      ? `Nhắc thiếu UNC: ${uncAlerts.length} đơn cần bổ sung (${urgentCount} đơn sát hạn dưới 2 giờ)`
      : `Nhắc thiếu UNC trước hạn 24 giờ: ${uncAlerts.length} đơn chưa có chứng từ`;
    title.appendChild(doc.createTextNode(summaryText));
    headRow.appendChild(title);

    const hideBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Ẩn nhắc');
    hideBtn.type = 'button';
    hideBtn.addEventListener('click', () => {
      uncDismissed = true;
      renderUncBanner();
    });
    headRow.appendChild(hideBtn);
    banner.appendChild(headRow);

    const list = el(doc, 'div', 'tt-ol-unc-list');
    const visibleAlerts = uncAlerts.slice(0, 6);
    for (const al of visibleAlerts) {
      const chip = el(doc, 'button', 'tt-ol-unc-chip');
      chip.type = 'button';
      chip.appendChild(el(doc, 'span', 'tt-ol-unc-chip-code', String(al.orderCode || '')));
      if (al.supplierName) {
        chip.appendChild(el(doc, 'span', '', al.supplierName));
      }
      const tierLabel = al.tier === '2h_urgent'
        ? `Còn ${al.hoursLeft ?? '<2'}h (2h)`
        : `Còn ${al.hoursLeft ?? '<24'}h (24h)`;
      chip.appendChild(el(doc, 'span', `tt-ol-unc-chip-tier${al.tier === '2h_urgent' ? ' is-urgent' : ''}`, tierLabel));
      chip.addEventListener('click', () => openOrderDetail(al.orderCode));
      list.appendChild(chip);
    }
    if (uncAlerts.length > visibleAlerts.length) {
      list.appendChild(el(doc, 'span', 'tt-ol-meta-hint', `+${uncAlerts.length - visibleAlerts.length} đơn khác`));
    }
    banner.appendChild(list);
    uncSlot.appendChild(banner);
  }

  function buildOrderCodeButton(order) {
    const btn = el(doc, 'button', 'tt-ol-code-link', order.orderCode);
    btn.type = 'button';
    btn.setAttribute('aria-label', `Mở chi tiết đơn ${order.orderCode}`);
    btn.addEventListener('click', () => openOrderDetail(order.orderCode));
    return btn;
  }

  function buildCommissionControlBar(order, compact = false) {
    if (order.status === 'cancelled' || order.isDeleted) return null;
    const bar = el(doc, 'div', `tt-ol-comm-bar${compact ? ' is-compact' : ''}`);
    const commSt = resolveCommissionStatus(order);
    const meta = COMMISSION_STATUS_META[commSt] || COMMISSION_STATUS_META.pending;

    const badge = el(doc, 'span', `tt-ol-comm-badge ${meta.cls}`, meta.label);
    badge.setAttribute('data-comm-status', commSt);
    bar.appendChild(badge);

    if (order.netMissingCount > 0) {
      const warnChip = el(doc, 'span', 'tt-ol-net-warn-chip', 'Thiếu NET');
      warnChip.title = 'Đơn còn thiếu chi phí NET (vẫn có thể duyệt hoa hồng)';
      bar.appendChild(warnChip);
    }

    if (roleFlags.canApproveCommission) {
      const busy = busyCommCodes.has(order.orderCode);
      const actions = el(doc, 'div', 'tt-ol-comm-actions');

      const approveBtn = el(doc, 'button', `tt-ol-comm-btn is-approve${commSt === 'approved' ? ' is-active' : ''}`);
      approveBtn.type = 'button';
      approveBtn.disabled = busy;
      approveBtn.setAttribute('aria-label', 'Duyệt hoa hồng');
      approveBtn.setAttribute('data-comm-action', 'approved');
      approveBtn.appendChild(createSvgIcon(doc, 'check'));
      approveBtn.appendChild(el(doc, 'span', '', 'Duyệt'));
      approveBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        handleCommissionDecision(order, 'approved');
      });

      const rejectBtn = el(doc, 'button', `tt-ol-comm-btn is-reject${commSt === 'rejected' ? ' is-active' : ''}`);
      rejectBtn.type = 'button';
      rejectBtn.disabled = busy;
      rejectBtn.setAttribute('aria-label', 'Không duyệt');
      rejectBtn.setAttribute('data-comm-action', 'rejected');
      rejectBtn.appendChild(createSvgIcon(doc, 'x'));
      rejectBtn.appendChild(el(doc, 'span', '', 'K.duyệt'));
      rejectBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        handleCommissionDecision(order, 'rejected');
      });

      actions.append(approveBtn, rejectBtn);
      bar.appendChild(actions);
    }

    return bar;
  }

  function openMorePopover(order, anchorBtn) {
    const alreadySame = openMenuEl && openMenuEl.getAttribute('data-menu-order') === order.orderCode;
    closeActionMenu();
    if (alreadySame) return;

    const menu = el(doc, 'div', 'tt-ol-action-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-menu-order', order.orderCode);

    // IMPORTANT: Never repeat "Mở chi tiết đơn" inside '...' menu (clicking orderCode already opens Detail)
    if (order.status !== 'cancelled' && !order.isDeleted) {
      const vatLabel = order.invoiceStatus === 'issued' ? 'Xem hóa đơn VAT' : 'Yêu cầu xuất VAT';
      const vatBtn = el(doc, 'button', 'tt-ol-action-item', vatLabel);
      vatBtn.type = 'button';
      vatBtn.setAttribute('role', 'menuitem');
      vatBtn.setAttribute('data-menu-action', 'request-vat');
      vatBtn.addEventListener('click', () => openVatForOrder(order.orderCode));
      menu.appendChild(vatBtn);
    }

    if (roleFlags.canShowActionMenu) {
      const finBtn = el(doc, 'button', 'tt-ol-action-item', 'Thu chi & Phiếu');
      finBtn.type = 'button';
      finBtn.setAttribute('role', 'menuitem');
      finBtn.setAttribute('data-menu-action', 'finance-drawer');
      finBtn.addEventListener('click', () => openFinanceDrawer(order));
      menu.appendChild(finBtn);
    }

    const isOwner = String(order.salesEmail || '').toLowerCase() === String(actor.email || '').toLowerCase();
    if (roleFlags.canDeleteOrder) {
      const delBtn = el(doc, 'button', 'tt-ol-action-item is-danger', 'Xóa mềm đơn hàng');
      delBtn.type = 'button';
      delBtn.setAttribute('role', 'menuitem');
      delBtn.setAttribute('data-menu-action', 'confirm-delete');
      delBtn.addEventListener('click', () => openDeleteActionModal(order, 'confirm'));
      menu.appendChild(delBtn);

      if (order.deleteRequested) {
        const rejDelBtn = el(doc, 'button', 'tt-ol-action-item', 'Từ chối yêu cầu xóa');
        rejDelBtn.type = 'button';
        rejDelBtn.setAttribute('role', 'menuitem');
        rejDelBtn.setAttribute('data-menu-action', 'reject-delete');
        rejDelBtn.addEventListener('click', async () => {
          closeActionMenu();
          try {
            await client.rejectDeleteOrder(order.orderCode, '');
            const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
            if (idx >= 0) allOrders[idx] = { ...allOrders[idx], deleteRequested: false };
            ctx.onToast?.(`Đã từ chối yêu cầu xóa đơn ${order.orderCode}.`, 'info');
            renderResults();
          } catch (err) {
            ctx.onToast?.(err?.message || 'Không thể từ chối yêu cầu xóa.', 'error');
          }
        });
        menu.appendChild(rejDelBtn);
      }
    } else if (!roleFlags.isPersonaReadOnly && !order.isLocked && (isOwner || roleFlags.isManager)) {
      const reqDelBtn = el(
        doc,
        'button',
        'tt-ol-action-item is-danger',
        order.deleteRequested ? 'Đã gửi yêu cầu xóa' : 'Yêu cầu xóa đơn'
      );
      reqDelBtn.type = 'button';
      reqDelBtn.disabled = order.deleteRequested === true;
      reqDelBtn.setAttribute('role', 'menuitem');
      reqDelBtn.setAttribute('data-menu-action', 'request-delete');
      reqDelBtn.addEventListener('click', () => openDeleteActionModal(order, 'request'));
      menu.appendChild(reqDelBtn);
    }

    const wrap = anchorBtn.parentElement;
    if (wrap) {
      wrap.appendChild(menu);
      openMenuEl = menu;
    }
  }

  function buildMoreButton(order) {
    const wrap = el(doc, 'div', 'tt-ol-more-wrap');
    const btn = el(doc, 'button', 'tt-ol-more-btn');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Thao tác đơn ${order.orderCode}`);
    btn.setAttribute('title', 'VAT, Thu chi và thao tác theo quyền');
    btn.appendChild(createSvgIcon(doc, 'more'));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openMorePopover(order, btn);
    });
    wrap.appendChild(btn);
    return wrap;
  }

  function buildStatusBadge(status) {
    const meta = STATUS_META[status] || STATUS_META.draft_unsent;
    return el(doc, 'span', `tt-ol-badge ${meta.cls}`, meta.label);
  }

  function buildEditRequestBadge(order) {
    const st = String(order?.editRequestState || '').toLowerCase();
    if (st === 'open') {
      const b = el(doc, 'span', 'tt-ol-tag-edit-req is-open', 'Cần sửa');
      b.setAttribute('data-edit-req', 'open');
      return b;
    }
    if (st === 'submitted_recheck') {
      const b = el(doc, 'span', 'tt-ol-tag-edit-req is-recheck', 'Chờ kiểm lại');
      b.setAttribute('data-edit-req', 'submitted_recheck');
      return b;
    }
    return null;
  }

  function buildMobileCard(order, idx) {
    const meta = STATUS_META[order.status] || STATUS_META.draft_unsent;
    const card = el(doc, 'article', `tt-ol-card ${meta.cls}`);
    card.setAttribute('data-order-code', order.orderCode);

    // Top bar: #idx + Blue Code + optional Cần sửa / Quỹ ôm / Locked + ... button
    const top = el(doc, 'div', 'tt-ol-card-top');
    const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
    topLeft.appendChild(el(doc, 'span', 'tt-ol-idx', `#${idx + 1}`));
    topLeft.appendChild(buildOrderCodeButton(order));
    const editReqBadge = buildEditRequestBadge(order);
    if (editReqBadge) topLeft.appendChild(editReqBadge);
    if (order.allotmentTag) {
      topLeft.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
    }
    if (order.isLocked) {
      const lockBadge = el(doc, 'span', 'tt-ol-tag-locked');
      lockBadge.appendChild(createSvgIcon(doc, 'lock'));
      lockBadge.appendChild(doc.createTextNode('Đã khóa'));
      topLeft.appendChild(lockBadge);
    }
    top.appendChild(topLeft);
    top.appendChild(buildMoreButton(order));
    card.appendChild(top);

    // Service title
    card.appendChild(el(doc, 'h2', 'tt-ol-service-name', order.primaryServiceName || 'Dịch vụ chưa cập nhật'));

    // Role-specific NVPT / OrderType line immediately below service title:
    // Manager/Admin/Accountant: NVPT: [Họ tên] · [VPĐN/VPPT/VPHN/ONLINE] (or NVPT: Chưa xác định nhân viên)
    // Sales viewing own order: NEVER repeats own name; shows OrderType (+ extra services if >1)
    const extraSvc = order.itemCount > 1 ? ` \u00b7 +${order.itemCount - 1} dịch vụ` : '';
    if (roleFlags.isSalesOnly) {
      card.appendChild(el(doc, 'p', 'tt-ol-service-sub', `${ORDER_TYPE_LABELS[order.orderType] || 'Booking'}${extraSvc}`));
    } else {
      const nvptLine = el(doc, 'p', 'tt-ol-service-sub tt-ol-nvpt-line', `${resolveNvptDisplay(order)}${extraSvc}`);
      nvptLine.setAttribute('data-nvpt', 'true');
      card.appendChild(nvptLine);
    }

    // Info rows: Guest Rep, Dates, Rooms + CODE
    const info = el(doc, 'div', 'tt-ol-info-grid');

    const rGuest = el(doc, 'div', 'tt-ol-info-row');
    rGuest.appendChild(el(doc, 'span', 'tt-ol-info-k', 'Đại diện khách'));
    rGuest.appendChild(el(doc, 'span', 'tt-ol-info-v', order.guestRepName || 'Chưa cập nhật'));
    info.appendChild(rGuest);

    const rDate = el(doc, 'div', 'tt-ol-info-row');
    rDate.appendChild(el(doc, 'span', 'tt-ol-info-k', 'Nhận \u2013 Trả'));
    rDate.appendChild(el(doc, 'span', 'tt-ol-info-v is-date', formatDateArrowRange(order.checkIn, order.checkOut)));
    info.appendChild(rDate);

    const roomCodeParts = [];
    if (order.totalRooms > 0) roomCodeParts.push(`${order.totalRooms} phòng`);
    roomCodeParts.push(order.primarySupplierCodeRef ? `CODE ${order.primarySupplierCodeRef}` : 'Chưa có CODE');
    info.appendChild(el(doc, 'div', 'tt-ol-room-code', roomCodeParts.join(' \u00b7 ')));
    card.appendChild(info);

    // Financial summary footer + Commission status & Lan Anh 1-click inline SVG buttons
    const fin = el(doc, 'div', 'tt-ol-card-fin');
    const finLine = el(doc, 'div', 'tt-ol-fin-line');
    finLine.appendChild(el(doc, 'span', 'tt-ol-fin-label', 'Đã thu / Phải thu'));
    finLine.appendChild(el(doc, 'span', 'tt-ol-fin-val', formatPaidOverTotal(order.actualReceived, order.totalReceivable)));
    fin.appendChild(finLine);

    const foot = el(doc, 'div', 'tt-ol-card-foot');
    if (order.remainingReceivable > 0) {
      foot.appendChild(el(doc, 'span', 'tt-ol-remaining', `Còn phải thu: ${formatVnd(order.remainingReceivable)}`));
    } else {
      foot.appendChild(el(doc, 'span', 'tt-ol-remaining-empty'));
    }
    foot.appendChild(buildStatusBadge(order.status));
    fin.appendChild(foot);

    const commBar = buildCommissionControlBar(order, false);
    if (commBar) fin.appendChild(commBar);

    card.appendChild(fin);

    return card;
  }

  function buildDesktopFinanceTable(orders) {
    const wrap = el(doc, 'div', 'tt-ol-table-wrap');
    const table = el(doc, 'table', 'tt-ol-table');
    table.setAttribute('aria-label', 'Bảng danh sách đơn tài chính');

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const cols = [
      { label: 'Mã đơn / Dịch vụ', cls: '' },
      { label: 'Nhân viên / CN', cls: '' },
      { label: 'Tổng phải thu', cls: 'is-num' },
      { label: 'Thực thu', cls: 'is-num' },
      { label: 'Còn phải thu', cls: 'is-num' },
      { label: 'Tổng phải chi', cls: 'is-num' },
      ...(roleFlags.canSeeActualPaid ? [{ label: 'Thực chi', cls: 'is-num' }] : []),
      { label: '', cls: 'is-act' }
    ];
    for (const c of cols) {
      const th = el(doc, 'th', c.cls, c.label);
      th.scope = 'col';
      if (c.cls === 'is-act') th.setAttribute('aria-label', 'Thao tác');
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const order of orders) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-order-code', order.orderCode);

      // Col 1: Mã đơn / Dịch vụ + Quỹ ôm (if any) + Status badge
      const tdOrder = doc.createElement('td');
      const box = el(doc, 'div', 'tt-ol-td-order');
      const codeRow = el(doc, 'div', 'tt-ol-td-code-row');
      codeRow.appendChild(buildOrderCodeButton(order));
      const editReqBadge = buildEditRequestBadge(order);
      if (editReqBadge) codeRow.appendChild(editReqBadge);
      if (order.allotmentTag) {
        codeRow.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
      }
      if (order.isLocked) {
        const lockBadge = el(doc, 'span', 'tt-ol-tag-locked');
        lockBadge.appendChild(createSvgIcon(doc, 'lock'));
        lockBadge.appendChild(doc.createTextNode('Đã khóa'));
        codeRow.appendChild(lockBadge);
      }
      box.appendChild(codeRow);
      const svcLabel = order.itemCount > 1
        ? `${order.primaryServiceName || 'Dịch vụ'} (+${order.itemCount - 1})`
        : (order.primaryServiceName || 'Dịch vụ');
      box.appendChild(el(doc, 'div', 'tt-ol-td-svc', svcLabel));
      const badgeLine = el(doc, 'div', 'tt-ol-td-badge-row');
      badgeLine.appendChild(buildStatusBadge(order.status));
      box.appendChild(badgeLine);
      const commBar = buildCommissionControlBar(order, true);
      if (commBar) box.appendChild(commBar);
      tdOrder.appendChild(box);
      tr.appendChild(tdOrder);

      // Col 2: NVPT / CN
      const tdStaff = doc.createElement('td');
      const nvptText = resolveNvptDisplay(order);
      const nvptEl = el(doc, 'div', 'tt-ol-td-staff-name', nvptText);
      nvptEl.setAttribute('data-nvpt', 'true');
      tdStaff.appendChild(nvptEl);
      tr.appendChild(tdStaff);

      // Col 3: Tổng phải thu
      const tdTr = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.totalReceivable));
      tr.appendChild(tdTr);

      // Col 4: Thực thu
      const tdAr = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.actualReceived));
      tr.appendChild(tdAr);

      // Col 5: Còn phải thu
      const tdRem = el(
        doc,
        'td',
        `is-num ${order.remainingReceivable > 0 ? 'tt-ol-num-due' : 'tt-ol-num-strong'}`,
        formatVnd(order.remainingReceivable)
      );
      tr.appendChild(tdRem);

      // Col 6: Tổng phải chi
      const tdTp = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.totalPayable));
      tr.appendChild(tdTp);

      // Col 7: Thực chi (strictly hidden for roles without canSeeActualPaid)
      if (roleFlags.canSeeActualPaid) {
        const tdAp = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.actualPaid || 0));
        tr.appendChild(tdAp);
      }

      // Col 8: ... action
      const tdAct = el(doc, 'td', 'is-act');
      tdAct.appendChild(buildMoreButton(order));
      tr.appendChild(tdAct);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function renderResults() {
    const filtered = filterOrdersLocally(allOrders, state, roleFlags);

    // Update meta row (single scope pill — never duplicated)
    metaRow.innerHTML = '';
    const leftMeta = el(doc, 'div', 'tt-ol-meta-left');
    leftMeta.appendChild(el(doc, 'span', 'tt-ol-meta-count', `${filtered.length} đơn`));
    if (!roleFlags.isSalesOnly && roleFlags.branchScopeLabel) {
      leftMeta.appendChild(el(doc, 'span', 'tt-ol-scope-pill', roleFlags.branchScopeLabel));
    }
    if (state.needFixOnly === true) {
      const nfPill = el(doc, 'button', 'tt-ol-scope-pill', 'Đang lọc: Cần sửa / Chờ kiểm lại (Bỏ lọc)');
      nfPill.type = 'button';
      nfPill.addEventListener('click', () => {
        state.needFixOnly = false;
        syncSharedState(ctx, state);
        renderResults();
      });
      leftMeta.appendChild(nfPill);
    }
    metaRow.appendChild(leftMeta);

    resultsSlot.innerHTML = '';

    if (isLoading && allOrders.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh sách đơn...'));
      box.appendChild(el(doc, 'div', '', 'Vui lòng chờ trong giây lát.'));
      resultsSlot.appendChild(box);
      return;
    }

    if (errorMsg) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải danh sách đơn'));
      box.appendChild(el(doc, 'div', '', errorMsg));
      const retry = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Thử tải lại');
      retry.type = 'button';
      retry.style.marginTop = '10px';
      retry.addEventListener('click', () => loadData({ keepScroll: false }));
      box.appendChild(retry);
      resultsSlot.appendChild(box);
      return;
    }

    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa có đơn hàng phù hợp'));
      box.appendChild(el(doc, 'div', '', 'Thử thay đổi bộ lọc hoặc tạo đơn mới ngay.'));
      resultsSlot.appendChild(box);
      return;
    }

    // Mobile / Sales cards
    const cardsWrap = el(doc, 'div', 'tt-ol-cards');
    filtered.forEach((order, idx) => {
      cardsWrap.appendChild(buildMobileCard(order, idx));
    });
    resultsSlot.appendChild(cardsWrap);

    // Desktop Finance Table (CSS shows at >= 960px when .has-finance-table)
    if (roleFlags.hasFinanceRights) {
      resultsSlot.appendChild(buildDesktopFinanceTable(filtered));
    }
  }

  async function loadData({ keepScroll = true, silent = false } = {}) {
    if (!silent) {
      isLoading = true;
      errorMsg = '';
      renderResults();
    }
    refreshBtn.disabled = true;

    try {
      if (!client || typeof client.listOrders !== 'function') {
        throw new Error('OpsClient chưa được khởi tạo.');
      }

      const queryFilter = {
        orderType: state.orderType === 'ALL' ? '' : state.orderType,
        status: state.status,
        q: state.q.trim(),
        bookedFrom: state.bookedFrom || '',
        bookedTo: state.bookedTo || '',
        checkInFrom: state.checkInFrom || state.dateFrom || '',
        checkInTo: state.checkInTo || state.dateTo || '',
        dateFrom: state.checkInFrom || state.dateFrom || '',
        dateTo: state.checkInTo || state.dateTo || '',
        ...(Array.isArray(state.accountGroups) && state.accountGroups.length > 0 ? { accountGroup: state.accountGroups } : {}),
        salesEmail: roleFlags.canFilterSales ? state.salesEmail : '',
        branch: roleFlags.canFilterBranch ? state.branch : ''
      };

      const ordersPromise = client.listOrders(queryFilter);
      const uncPromise = typeof client.getUncAlerts === 'function'
        ? client.getUncAlerts().catch(() => null)
        : Promise.resolve(null);

      const [ordersRes, uncRes] = await Promise.all([ordersPromise, uncPromise]);
      if (destroyed) return;

      const rawList = ordersRes?.orders || ordersRes?.items || ordersRes?.rows || [];
      allOrders = Array.isArray(rawList) ? rawList.map(normalizeOrderRow) : [];
      allOrders.sort((a, b) => (b.updatedAtEpoch || 0) - (a.updatedAtEpoch || 0));

      if (uncRes) {
        const rawAlerts = uncRes?.alerts || uncRes?.items || [];
        uncAlerts = Array.isArray(rawAlerts) ? rawAlerts : [];
      }

      isLoading = false;
      errorMsg = '';
      renderUncBanner();
      if (state.filterOpen) renderFilterPanel();
      renderResults();

      if (keepScroll && state.scrollTop > 0) {
        const targetScroll = state.scrollTop;
        requestAnimationFrame(() => {
          if (!destroyed) writeScrollPos(scroller, targetScroll);
        });
      }
    } catch (err) {
      if (destroyed) return;
      isLoading = false;
      errorMsg = err?.message || 'Lỗi kết nối máy chủ.';
      renderResults();
    } finally {
      if (!destroyed) refreshBtn.disabled = false;
    }
  }

  renderFilterButtonLabel();
  renderFilterPanel();
  await loadData({ keepScroll: true });

  return { destroy: cleanup };
}
