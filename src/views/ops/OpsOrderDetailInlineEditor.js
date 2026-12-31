/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — M01 / M03 / M04.2 / M07)
 * Shared 60-FPS Inline Order Detail & CTV Booking Editor (src/views/ops/OpsOrderDetailInlineEditor.js)
 *
 * Implements OPS_INLINE_EDITOR_CONTRACT from src/utils/OpsClient.js:
 *  - Export: mountOpsOrderDetailInlineEditor(hostEl, props)
 *  - Modes: 'edit_existing' (alias 'detail') | 'create_from_ctv_request'
 *  - 60 FPS local DOM mutation for CODE, Giá bán/đêm, NET/đêm (zero full re-render on keystroke)
 *  - Inline edit toggle on Customer block and Service blocks (no popup/page navigation)
 *  - M01 [1.2]: Missing NET on ANY active service -> 'Chờ NET' for Tổng NET, Tổng phải chi & Lợi nhuận
 *  - M01 [1.3]: 6 financial rows (Sales / Quản lý Sales / CEO) vs 8 rows (Founder / KTTH / KTTT)
 *  - M01 [1.4]: Ghi chú cho kế toán (Nội bộ · Toàn đơn) read-only for accountants & locked orders
 *  - M03: Inline VAT request form under Hóa đơn VAT (BX gated, 4-state lock, 409 preservation)
 *  - M04.2: Disables 4 order-code actions before Save; unlocks immediately after saveBookingFromCtvRequest without auto-sending email
 *  - 409 Conflict Preservation: sets inputs readOnly = true without clearing typed text + Copy & Reload buttons
 *  - M07: 100% flag-driven RBAC + isOwnOrderForActorClient (ZERO hardcoded NV007)
 *  - Hygiene: Zero Unicode Emoji, Zero external CDN URLs.
 */

import {
  isTaxAccountantActorUi,
  VAT_BUYER_TYPES,
  normalizeVatBuyerType,
  getVatBuyerFieldLabels,
  performVatMstLookup,
  renderVatBuyerTypeToggle,
  validateVietnamTaxCodeStrictClient
} from '../../utils/OpsVatShared.js';

export const OPS_CUSTOMER_SOURCES_6 = Object.freeze([
  Object.freeze({ key: 'company', label: 'Nguồn công ty' }),
  Object.freeze({ key: 'personal', label: 'Nguồn cá nhân' }),
  Object.freeze({ key: 'online_web', label: 'Nguồn online (từ Web)' }),
  Object.freeze({ key: 'tiktok', label: 'Nguồn TikTok' }),
  Object.freeze({ key: 'fanpage', label: 'Nguồn Fanpage' }),
  Object.freeze({ key: 'zalo_oa', label: 'Nguồn Zalo OA' })
]);

export const OPS_CUSTOMER_SOURCE_LABELS = Object.freeze({
  company: 'Nguồn công ty',
  personal: 'Nguồn cá nhân',
  online_web: 'Nguồn online (từ Web)',
  tiktok: 'Nguồn TikTok',
  fanpage: 'Nguồn Fanpage',
  zalo_oa: 'Nguồn Zalo OA'
});

const OPS_CUSTOMER_SOURCE_KEY_SET = new Set(OPS_CUSTOMER_SOURCES_6.map((s) => s.key));

/**
 * M35.15 / M35.17: Strict Order Customer Source key normalizer.
 * NEVER auto-assigns 'personal' or 'company' to empty/null/undefined/'all'/'outside_web' legacy orders!
 */
export function normalizeOrderCustomerSourceKey(raw) {
  const f = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!f || f === 'all' || f === 'tat ca' || f === 'outside web' || f === 'ngoai web') return '';
  if (f === 'company' || f === 'nguon cong ty' || f === 'cong ty') return 'company';
  if (f === 'personal' || f === 'nguon ca nhan' || f === 'ca nhan' || f === 'tu khai thac') return 'personal';
  if (f === 'online web' || f === 'nguon online tu web' || f === 'nguon online' || f === 'web' || f === 'website' || f === 'ctv web') return 'online_web';
  if (f === 'tiktok' || f === 'nguon tiktok' || f === 'tik tok') return 'tiktok';
  if (f === 'fanpage' || f === 'nguon fanpage' || f === 'facebook' || f === 'fb') return 'fanpage';
  if (f === 'zalo oa' || f === 'nguon zalo oa' || f === 'zalooa') return 'zalo_oa';
  return OPS_CUSTOMER_SOURCE_KEY_SET.has(f) ? f : '';
}

export const MISSING_CUSTOMER_SOURCE_REMINDER = 'Hồ sơ khách chưa có Nguồn khách — vui lòng chọn bổ sung (*)';

export function getOrderCustomerSourceLabel(raw) {
  const key = normalizeOrderCustomerSourceKey(raw);
  return key ? (OPS_CUSTOMER_SOURCE_LABELS[key] || '') : '';
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const INLINE_STYLE_ID = 'tt-ops-inline-editor-v61134-style';

export const VAT_STATUS_LABELS_VI = Object.freeze({
  pending: 'Chờ tiếp nhận',
  requested: 'Chờ tiếp nhận',
  processing: 'Đang xử lý',
  returned: 'Trả lại yêu cầu',
  verified: 'Đã xác minh',
  issued: 'Đã xuất VAT',
  rejected: 'Từ chối',
  withdrawn: 'Đã rút yêu cầu'
});

const ORDER_STATUS_LABELS_VI = Object.freeze({
  draft_unsent: 'Chưa thanh toán',
  waiting_supplier: 'Chờ NCC xác nhận',
  confirmed: 'Đã xác nhận',
  completed: 'Hoàn tất',
  cancelled: 'Đã hủy',
  partially_cancelled: 'Hủy một phần',
  unpaid: 'Chưa thanh toán',
  partial_paid: 'Thanh toán một phần',
  paid: 'Đã thanh toán'
});

const CONFLICT_CODES = new Set([
  'ORDER_LOCKED',
  'VAT_LOCKED_PROCESSING',
  'VAT_STALE_VERSION'
]);

export function isCheckboxRbacSourceClient(rbacSource) {
  const s = String(rbacSource || '').trim().toLowerCase();
  return s === 'phan_quyen_75col_a_bw' || s === 'phan_quyen_76col_a_bx' || s === 'phan_quyen_78col_a_bz';
}

export function isOwnOrderForActorClient(actor = {}, order = {}) {
  if (!actor || typeof actor !== 'object' || !order || typeof order !== 'object') return false;
  const actorUid = String(actor.uid || '').trim();
  const orderUid = String(order.salesUid || order.createdByUid || '').trim();
  if (actorUid && orderUid && actorUid === orderUid) return true;

  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const orderSalesEmail = String(order.salesEmail || '').trim().toLowerCase();
  const orderCreatedBy = String(order.createdBy || order.createdByEmail || '').trim().toLowerCase();
  if (actorEmail && ((orderSalesEmail && actorEmail === orderSalesEmail) || (orderCreatedBy && actorEmail === orderCreatedBy))) {
    return true;
  }

  const actorStaffId = String(actor.staffId || '').trim().toUpperCase();
  const orderStaffId = String(order.salesStaffId || '').trim().toUpperCase();
  if (actorStaffId && orderStaffId && actorStaffId === orderStaffId) return true;

  return false;
}

export function isPaymentAccountantRoleClient(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return false;
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.isGeneralAccountant === true || sub === 'accountant_general') return false;
  if (actor.isTaxAccountant === true || sub === 'accountant_tax') return false;
  return Boolean(
    actor.isPaymentAccountant === true
    || sub === 'accountant_payment'
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || persona === 'accountant_payment'
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || (
      (actor.canManagePaymentUnc === true || perms.canManagePaymentUnc === true)
      && actor.canCreatePaymentVoucher !== true
      && actor.canCreateReceiptVoucher !== true
      && actor.canReconcileBank !== true
    )
  );
}

export function isGeneralAccountantRoleClient(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return false;
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (isPaymentAccountantRoleClient(actor)) return false;
  if (actor.isTaxAccountant === true || sub === 'accountant_tax' || role === 'accountant_tax') return false;
  return Boolean(
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || sub === 'accountant_general'
    || role === 'accountant_general'
    || role === 'accountant'
    || role === 'ops_accountant'
    || persona === 'accountant'
    || persona === 'accountant_general'
    || actor.canCreatePaymentVoucher === true
    || actor.canApproveDisbursement === true
    || perms.canCreatePaymentVoucher === true
    || perms.canApproveDisbursement === true
  );
}

export function isCeoRoleClient(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const title = String(actor.title || '').trim().toLowerCase();
  return Boolean(actor.isCeo === true || role === 'ceo' || persona === 'ceo' || title === 'ceo');
}

export function isTaxAccountantRoleClient(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isTaxAccountantActorUi(actor)) return true;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(perms.col_BK === true && !isGeneralAccountantRoleClient(actor));
}

const TICKET_SERVICE_TYPE_SET = new Set(['ticket', 'tickets', 've', 'vé', 'amusement_ticket', 'attraction_ticket']);

export function isTicketServiceItem(item = {}, order = {}) {
  const svc = String(item?.serviceType || order?.serviceType || '').trim().toLowerCase();
  if (TICKET_SERVICE_TYPE_SET.has(svc)) return true;
  if (Array.isArray(item?.ticketLines) && item.ticketLines.length > 0) return true;
  const ordType = String(order?.orderType || '').trim().toUpperCase();
  if (ordType === 'RETAIL_SERVICE' && (Number(item?.ticketCount) > 0 || Number(item?.ticketQuantity) > 0)) {
    return true;
  }
  return false;
}

export function resolveTicketItemQty(item = {}) {
  if (!item || typeof item !== 'object') return 1;
  const direct = [item.ticketCount, item.ticketQuantity, item.quantity, item.qty]
    .map((v) => Number(v))
    .find((n) => Number.isFinite(n) && n > 0);
  if (direct) return Math.round(direct);
  const tLines = Array.isArray(item.ticketLines) && item.ticketLines.length > 0
    ? item.ticketLines
    : (Array.isArray(item.roomLines) ? item.roomLines : []);
  if (tLines.length > 0) {
    const sum = tLines.reduce((acc, ln) => {
      const q = Number(ln?.qty ?? ln?.quantity ?? 0);
      return acc + (Number.isFinite(q) && q > 0 ? Math.round(q) : 0);
    }, 0);
    if (sum > 0) return sum;
  }
  const paxSum = (Number(item.adults) || 0) + (Number(item.children) || 0);
  if (paxSum > 0) return Math.round(paxSum);
  return Math.max(1, Math.round(Number(item.roomsCount ?? item.rooms ?? 1) || 1));
}

/**
 * Thẻ 34 M34.05:
 * - Regular Sales & CTV => FALSE (strictly hide "Nhân viên phụ trách" / "Sales phụ trách" in Order Edit UI)
 * - SuperAdmin / Founder / Manager / Accountant / CEO / Operator => TRUE
 */
export function canActorViewSalesAssignee(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (role === 'ctv' || persona === 'ctv' || actor.isCtv === true) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return true;
  if (isCeoRoleClient(actor)) return true;
  if (isGeneralAccountantRoleClient(actor) || isPaymentAccountantRoleClient(actor) || isTaxAccountantRoleClient(actor)) return true;
  if (actor.isAccountant === true || actor.isManager === true || actor.isOperator === true) return true;
  if (['manager', 'ops_manager', 'agm', 'director', 'founder', 'team_lead', 'operator', 'ops_operator', 'admin'].includes(role)) return true;
  const scope = String(actor.dataScope || '').trim().toLowerCase();
  if (scope === 'all' || scope === 'branch' || actor.canViewAllBranches === true) return true;
  return false;
}

/**
 * Thẻ 31 M01 [1.3]:
 * - Sales, Quản lý Sales (isManager) and CEO => FALSE (6 financial rows)
 * - Founder, Kế toán tổng hợp (AO/BT) and Kế toán thanh toán (BL) => TRUE (8 financial rows)
 */
export function canActorSeeActualPaid(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.canSeeActualPaid === false) return false;
  if (isCeoRoleClient(actor) || isTaxAccountantRoleClient(actor)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.canSeeActualPaid === true
    || actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || isGeneralAccountantRoleClient(actor)
    || isPaymentAccountantRoleClient(actor)
    || actor.canCreatePaymentVoucher === true
    || actor.canManagePaymentUnc === true
    || actor.canApproveDisbursement === true
    || perms.canCreatePaymentVoucher === true
    || perms.canManagePaymentUnc === true
    || perms.canApproveDisbursement === true
  );
}

/**
 * Thẻ 31 M07:
 * Payment accountant (e.g. NV007) has full order edit + NET + Profit + VAT request rights
 * on HER OWN orders when G+AL=TRUE (canCreateEditOrder), while on OTHER Sales' orders
 * she is restricted to supplier payment (BL) with NET/Profit hidden and service edit blocked.
 */
export function canPaymentAccountantEditOwnOrder(actor = {}, order = {}) {
  if (!isPaymentAccountantRoleClient(actor)) return false;
  if (!isOwnOrderForActorClient(actor, order)) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.canCreateEditOrder === true
    || perms.canCreateEditOrder === true
    || actor.canViewNetCost === true
    || perms.canViewNetCost === true
  );
}

export function isPaymentAccountantRestrictedOnOrder(actor = {}, order = {}) {
  return isPaymentAccountantRoleClient(actor) && !canPaymentAccountantEditOwnOrder(actor, order);
}

export function canActorViewNetAndProfit(actor = {}, order = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isTaxAccountantRoleClient(actor)) return false;
  if (String(actor.staffRole || actor.role || '').trim().toLowerCase() === 'ctv') return false;
  if (isPaymentAccountantRoleClient(actor)) {
    return canPaymentAccountantEditOwnOrder(actor, order);
  }
  if (actor.canViewNet === false || actor.hideNet === true || actor.permissions?.canViewNet === false) {
    return false;
  }
  return true;
}

export function canActorRequestVat(actor = {}, order = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (role === 'ctv' || persona === 'ctv' || actor.isCtv === true) return false;
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return true;
  if (actor.canManageVatInvoice === true || perms.canManageVatInvoice === true || perms.col_BK === true) return true;
  if (actor.canRequestVatInvoice === false || perms.canRequestVatInvoice === false || perms.col_BX === false) return false;
  if (actor.canRequestVatInvoice === true || perms.canRequestVatInvoice === true || perms.col_BX === true) return true;
  if (isCheckboxRbacSourceClient(actor.rbacSource) && !actor.pilotPersonaActive) {
    return false;
  }
  if (isPaymentAccountantRoleClient(actor) && !isOwnOrderForActorClient(actor, order)) return false;
  return !isPaymentAccountantRestrictedOnOrder(actor, order);
}

export function canActorEditAccountingNote(actor = {}, order = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (order?.isLocked === true) return false;
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return false;
  if (actor.isSuperAdmin === true) return true;
  // M01 [1.4]: General Accountant (KTTH) & Payment Accountant (KTTT on other orders) are strictly READ-ONLY
  if (isGeneralAccountantRoleClient(actor)) return false;
  if (isTaxAccountantRoleClient(actor)) return false;
  if (isPaymentAccountantRoleClient(actor)) {
    return canPaymentAccountantEditOwnOrder(actor, order);
  }
  return true;
}

export function formatVndDots(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}${String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

export function formatNumberInputDots(val) {
  if (val === null || val === undefined || val === '') return '';
  const n = Number(val);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function parseNullableNonNegativeInt(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const digits = s.replace(/[.,\sđ₫]/gi, '');
  if (!/^\d+$/.test(digits)) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function formatDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

export function extractVietnamTimeHhMmM01(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(s)) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) {
      const vn = new Date(ms + 7 * 3600_000);
      const hh = String(vn.getUTCHours()).padStart(2, '0');
      const mi = String(vn.getUTCMinutes()).padStart(2, '0');
      return `${hh}:${mi}`;
    }
  }
  const hmMatch = /(?:^|[\s,·T])([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?(?:$|[\s,·(])/.exec(s);
  if (hmMatch) return `${hmMatch[1]}:${hmMatch[2]}`;
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) {
    const vn = new Date(ms + 7 * 3600_000);
    const hh = String(vn.getUTCHours()).padStart(2, '0');
    const mi = String(vn.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mi}`;
  }
  return '';
}

export function formatVietnamOrderDateTimeM01(raw) {
  const s = String(raw || '').trim();
  if (!s) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return formatDateVi(s);
  const dmyMatch = /(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (dmyMatch) {
    const hm = extractVietnamTimeHhMmM01(s);
    const dmy = `${dmyMatch[1]}/${dmyMatch[2]}/${dmyMatch[3]}`;
    return hm ? `${dmy} · ${hm}` : dmy;
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return s;
  const vn = new Date(ms + 7 * 3600_000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(vn.getUTCFullYear());
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} · ${hh}:${mi}`;
}

export function formatOrderBookingDateTimeDisplayM01(order = {}) {
  if (!order || typeof order !== 'object') return '—';
  // Thẻ 32 M04/M14: Prefer immutable first-creation timestamp (createdAt || bookedAt) in Vietnam time (DD/MM/YYYY · HH:mm), fallback to bookingDate/bookedDate
  const createdRaw = String(order.createdAt || '').trim();
  if (createdRaw && extractVietnamTimeHhMmM01(createdRaw)) {
    const fmtCreated = formatVietnamOrderDateTimeM01(createdRaw);
    if (fmtCreated && fmtCreated !== '—') return fmtCreated;
  }
  const bookedAtRaw = String(order.bookedAt || '').trim();
  if (bookedAtRaw && extractVietnamTimeHhMmM01(bookedAtRaw)) {
    const fmtBooked = formatVietnamOrderDateTimeM01(bookedAtRaw);
    if (fmtBooked && fmtBooked !== '—') return fmtBooked;
  }
  const rawPrimary = String(order.bookingDate || order.bookedDate || '').trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawPrimary);
  if (isoMatch) {
    const dmy = `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
    const hhMm = extractVietnamTimeHhMmM01(bookedAtRaw)
      || extractVietnamTimeHhMmM01(rawPrimary)
      || extractVietnamTimeHhMmM01(createdRaw);
    return hhMm ? `${dmy} · ${hhMm}` : dmy;
  }
  const tsRaw = String(createdRaw || bookedAtRaw || rawPrimary || '').trim();
  if (!tsRaw) return '—';
  return formatVietnamOrderDateTimeM01(tsRaw);
}

export function sanitizeCustomerDisplayTextM02(raw, fallback = '') {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  if (/^retail$/i.test(s)) return fallback;
  return s.replace(/\bRETAIL\b/g, 'Khách lẻ');
}

function foldViM02(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

export function normalizeCustomerModeM02(rawType, hasPartnerFallback = false) {
  const u = foldViM02(rawType).toUpperCase();
  if (
    u === 'CTV_AGENCY'
    || u === 'CTV/AGENCY'
    || u === 'CONG TAC VIEN/DAI LY'
    || u === 'CONG TAC VIEN / DAI LY'
    || u === 'CTV'
    || u === 'CONG TAC VIEN'
    || u === 'AGENCY'
    || u === 'DAI_LY'
    || u === 'DAILY'
    || u === 'DAI LY'
    || u === 'AGENT'
    || u === 'C'
    || u === 'D'
  ) {
    return 'CTV_AGENCY';
  }
  if (!u && hasPartnerFallback) return 'CTV_AGENCY';
  return 'RETAIL';
}

export function normalizeCustomerSubtypeM02(rawType) {
  const u = foldViM02(rawType).toUpperCase();
  if (u === 'AGENCY' || u === 'DAI_LY' || u === 'DAILY' || u === 'DAI LY' || u === 'AGENT' || u === 'D') {
    return 'AGENCY';
  }
  if (
    u === 'CTV'
    || u === 'CTV_AGENCY'
    || u === 'CTV/AGENCY'
    || u === 'CONG TAC VIEN'
    || u === 'CONG TAC VIEN/DAI LY'
    || u === 'CONG TAC VIEN / DAI LY'
    || u === 'C'
  ) {
    return 'CTV';
  }
  return 'RETAIL';
}

export function formatCustomerTypeLabelM02(rawType, hasPartnerFallback = false) {
  const mode = normalizeCustomerModeM02(rawType, hasPartnerFallback);
  return mode === 'CTV_AGENCY' ? 'Cộng tác viên / Đại lý' : 'Khách lẻ';
}

export function filterScopedCustomersM02(rows, mode, qText = '') {
  const list = Array.isArray(rows) ? rows : [];
  const normMode = mode === 'CTV_AGENCY' ? 'CTV_AGENCY' : 'RETAIL';
  const qFold = foldViM02(qText);
  const qDigits = String(qText || '').replace(/\D+/g, '');
  const qCode = String(qText || '').replace(/\s+/g, '').toUpperCase();
  const seen = new Set();
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const cType = normalizeCustomerSubtypeM02(c.customerType || c.type);
    if (normMode === 'RETAIL' && cType !== 'RETAIL') continue;
    if (normMode === 'CTV_AGENCY' && cType === 'RETAIL') continue;
    if (qFold) {
      const hay = foldViM02([
        c.aliasName,
        c.displayName,
        c.officialName,
        c.defaultGuestRepName,
        c.name,
        c.ctvName,
        c.companyName,
        c.email,
        c.customerId,
        c.ctvId,
        c.id,
        c.profileCode,
        c.customerCode,
        c.ctvUid,
        ...(Array.isArray(c.legacyCustomerCodes) ? c.legacyCustomerCodes : [])
      ].filter(Boolean).join(' '));
      const phoneList = [
        String(c.phone || ''),
        ...(Array.isArray(c.phones) ? c.phones.map((p) => (typeof p === 'string' ? p : `${p?.raw || ''} ${p?.digits || ''}`)) : [])
      ].join(' ').replace(/\D+/g, '');
      const codeStr = [
        c.profileCode,
        c.customerCode,
        ...(Array.isArray(c.legacyCustomerCodes) ? c.legacyCustomerCodes : [])
      ].filter(Boolean).join(' ').toUpperCase();
      const textHit = hay.includes(qFold);
      const phoneHit = qDigits.length >= 3 && phoneList.includes(qDigits);
      const codeHit = qCode.length >= 2 && codeStr.includes(qCode);
      if (!textHit && !phoneHit && !codeHit) continue;
    }
    const key = String(c.customerId || c.id || c.ctvId || c.profileCode || c.customerCode || `${c.name || c.ctvName || ''}_${c.phone || ''}`);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(c);
  }
  return out;
}

export async function fetchScopedCustomersM02(client, mode, qText = '') {
  if (!client || typeof client !== 'object') return [];
  const normMode = mode === 'CTV_AGENCY' ? 'CTV_AGENCY' : 'RETAIL';
  let res = null;
  if (typeof client.listCustomers === 'function') {
    res = await client.listCustomers({
      customerType: normMode === 'RETAIL' ? 'RETAIL' : 'CTV_AGENCY',
      customerMode: normMode,
      q: String(qText || '').trim(),
      limit: 100
    });
  } else if (typeof client.searchCustomers === 'function') {
    res = await client.searchCustomers(String(qText || '').trim(), {
      customerType: normMode === 'RETAIL' ? 'RETAIL' : 'ALL',
      customerMode: normMode,
      limit: 100
    });
  } else if (typeof client.listCrmCustomers === 'function') {
    res = await client.listCrmCustomers({
      customerType: normMode === 'RETAIL' ? 'RETAIL' : 'CTV_AGENCY',
      q: String(qText || '').trim(),
      limit: 100
    });
  } else {
    return [];
  }
  const rawRows = Array.isArray(res)
    ? res
    : (Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []));
  return filterScopedCustomersM02(rawRows, normMode, qText);
}

export function initCustomerDraftFromOrderM02(ord = {}) {
  const hasPartner = Boolean(
    String(ord.ctvId || '').trim()
    || String(ord.ctvUid || '').trim()
    || String(ord.ctvName || '').trim()
    || String(ord.partnerCustomerId || '').trim()
    || String(ord.agencyId || '').trim()
  );
  const mode = normalizeCustomerModeM02(ord.customerType, hasPartner);
  const subType = mode === 'CTV_AGENCY'
    ? (normalizeCustomerSubtypeM02(ord.customerType) === 'AGENCY' ? 'AGENCY' : 'CTV')
    : 'RETAIL';
  const retailId = mode === 'RETAIL'
    ? String(ord.retailCustomerId || ord.customerId || '').trim()
    : '';
  const partnerId = mode === 'CTV_AGENCY'
    ? String(ord.partnerCustomerId || ord.ctvId || ord.agencyId || ord.customerId || '').trim()
    : '';
  const rawSrc = ord.customerSource ?? ord.customerSourceLabel ?? '';
  let resolvedSource = normalizeOrderCustomerSourceKey(rawSrc);
  if (!resolvedSource) {
    const srcCh = String(ord.sourceChannel || '').trim().toLowerCase();
    if (ord.sourceCtvRequestId || ord.isWebOrder === true || srcCh === 'web' || srcCh === 'online_web') {
      resolvedSource = 'online_web';
    }
  }
  return {
    orderName: sanitizeCustomerDisplayTextM02(ord.orderName, ''),
    orderNameLocked: ord.orderNameLocked === true,
    internalNote: String(ord.internalNote || '').trim(),
    customerMode: mode,
    customerType: subType,
    customerId: mode === 'RETAIL' ? retailId : partnerId,
    retailCustomerId: retailId,
    retailCustomerName: mode === 'RETAIL'
      ? sanitizeCustomerDisplayTextM02(ord.retailCustomerName || ord.customerName || '', '')
      : '',
    retailProfileCode: mode === 'RETAIL'
      ? String(ord.retailProfileCode || ord.customerProfileCode || '').trim()
      : '',
    partnerCustomerId: partnerId,
    agencyId: mode === 'CTV_AGENCY' && subType === 'AGENCY' ? String(ord.agencyId || partnerId).trim() : '',
    ctvId: mode === 'CTV_AGENCY' ? String(ord.ctvId || partnerId).trim() : '',
    ctvUid: mode === 'CTV_AGENCY' ? String(ord.ctvUid || '').trim() : '',
    ctvName: mode === 'CTV_AGENCY' ? sanitizeCustomerDisplayTextM02(ord.ctvName || ord.payerName || '', '') : '',
    ctvProfileCode: mode === 'CTV_AGENCY' ? String(ord.ctvProfileCode || '').trim() : '',
    guestRepName: sanitizeCustomerDisplayTextM02(ord.guestRepName || '', ''),
    guestPhone: String(ord.guestPhone || ord.ctvPhone || '').trim(),
    customerSource: resolvedSource,
    customerSourceTouched: false,
    customerSourceMissing: false,
    branch: String(ord.branch || '').trim()
  };
}

export function buildCustomerHeaderPatchM02(draft = {}) {
  const isPartner = draft.customerMode === 'CTV_AGENCY' || normalizeCustomerModeM02(draft.customerType) === 'CTV_AGENCY';
  const nextType = isPartner
    ? (normalizeCustomerSubtypeM02(draft.customerType) === 'AGENCY' ? 'AGENCY' : 'CTV')
    : 'RETAIL';
  const retailId = isPartner ? '' : String(draft.retailCustomerId || draft.customerId || '').trim();
  const partnerId = isPartner ? String(draft.partnerCustomerId || draft.ctvId || draft.customerId || '').trim() : '';
  const nextCtvId = isPartner ? String(draft.ctvId || partnerId).trim() : '';
  const nextCtvUid = isPartner ? String(draft.ctvUid || '').trim() : '';
  const nextCtvName = isPartner ? sanitizeCustomerDisplayTextM02(draft.ctvName || '', '') : '';
  const nextCtvCode = isPartner ? String(draft.ctvProfileCode || '').trim() : '';
  const nextAgencyId = isPartner && nextType === 'AGENCY' ? String(draft.agencyId || partnerId).trim() : '';
  const patch = {
    customerType: nextType,
    customerId: isPartner ? partnerId : retailId,
    retailCustomerId: retailId,
    retailCustomerName: isPartner ? '' : sanitizeCustomerDisplayTextM02(draft.retailCustomerName || '', ''),
    retailProfileCode: isPartner ? '' : String(draft.retailProfileCode || '').trim(),
    partnerCustomerId: partnerId,
    agencyId: nextAgencyId,
    ctvId: nextCtvId,
    ctvUid: nextCtvUid,
    ctvName: nextCtvName,
    ctvProfileCode: nextCtvCode,
    payerName: nextCtvName,
    guestRepName: sanitizeCustomerDisplayTextM02(draft.guestRepName || '', ''),
    guestPhone: String(draft.guestPhone || '').trim()
  };
  const normSource = normalizeOrderCustomerSourceKey(draft.customerSource || '');
  if (draft.customerSourceTouched === true || normSource) {
    patch.customerSource = normSource;
    patch.customerSourceLabel = normSource ? (OPS_CUSTOMER_SOURCE_LABELS[normSource] || '') : '';
    patch.strictCustomerSource = true;
  }
  if (draft.orderName !== undefined) {
    patch.orderName = sanitizeCustomerDisplayTextM02(draft.orderName, '');
  }
  if (draft.orderNameLocked !== undefined) {
    patch.orderNameLocked = draft.orderNameLocked === true;
  }
  return patch;
}

export function mountScopedCustomerPickerM02(doc, client, draft, opts = {}) {
  const readOnly = opts.readOnly === true;
  const fieldAttr = opts.fieldAttr || 'data-field';
  const inputClass = opts.inputClass || 'ops-input';
  const selectClass = opts.selectClass || 'ops-select';
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : () => {};
  const isDestroyed = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => false;

  const wrap = doc.createElement('div');
  wrap.className = 'tt-m02-cust-picker-grid';
  wrap.setAttribute('data-m02-customer-picker', 'true');

  // 1. Loại khách (strictly 2 choices: Khách lẻ | Cộng tác viên / Đại lý — ZERO raw RETAIL visible!)
  const typeBox = doc.createElement('div');
  typeBox.className = 'tt-m02-field';
  const typeLbl = doc.createElement('label');
  typeLbl.className = 'tt-m02-lbl';
  typeLbl.textContent = 'Loại khách';
  const typeSel = doc.createElement('select');
  typeSel.className = selectClass;
  typeSel.setAttribute('data-field', 'customerType');
  if (fieldAttr !== 'data-field') typeSel.setAttribute(fieldAttr, 'customerType');
  typeSel.disabled = readOnly;

  const optRetail = doc.createElement('option');
  optRetail.value = 'RETAIL';
  optRetail.textContent = 'Khách lẻ';
  const optCtv = doc.createElement('option');
  optCtv.value = 'CTV';
  optCtv.textContent = 'Cộng tác viên / Đại lý';
  typeSel.append(optRetail, optCtv);
  typeSel.value = draft.customerMode === 'CTV_AGENCY' ? 'CTV' : 'RETAIL';
  typeBox.append(typeLbl, typeSel);

  // 2A. Scoped Khách lẻ combobox
  const retailBox = doc.createElement('div');
  retailBox.className = 'tt-m02-field tt-m02-combo-wrap';
  retailBox.setAttribute('data-customer-picker', 'retail');
  const retailLbl = doc.createElement('label');
  retailLbl.className = 'tt-m02-lbl';
  retailLbl.textContent = 'Khách lẻ';
  const retailInput = doc.createElement('input');
  retailInput.type = 'text';
  retailInput.className = inputClass;
  retailInput.setAttribute('data-field', 'retailCustomerName');
  if (fieldAttr !== 'data-field') retailInput.setAttribute(fieldAttr, 'retailCustomerName');
  retailInput.autocomplete = 'off';
  retailInput.placeholder = 'Chọn hoặc tìm khách lẻ (tên, SĐT, mã K...)';
  retailInput.value = draft.customerMode === 'RETAIL' && draft.retailCustomerName
    ? (draft.retailProfileCode ? `${draft.retailCustomerName} (${draft.retailProfileCode})` : draft.retailCustomerName)
    : '';
  retailInput.title = retailInput.value;
  const retailDropdown = doc.createElement('div');
  retailDropdown.className = 'tt-m02-combo-dd';
  retailDropdown.setAttribute('data-retail-crm-dropdown', 'true');
  retailDropdown.hidden = true;
  const retailChip = doc.createElement('span');
  retailChip.className = 'tt-m02-chip';
  retailChip.setAttribute('data-retail-chip', 'true');
  retailBox.append(retailLbl, retailInput, retailDropdown, retailChip);

  // 2B. Scoped Cộng tác viên / Đại lý combobox
  const partnerBox = doc.createElement('div');
  partnerBox.className = 'tt-m02-field tt-m02-combo-wrap';
  partnerBox.setAttribute('data-customer-picker', 'partner');
  const partnerLbl = doc.createElement('label');
  partnerLbl.className = 'tt-m02-lbl';
  partnerLbl.textContent = 'Cộng tác viên / Đại lý';
  const partnerInput = doc.createElement('input');
  partnerInput.type = 'text';
  partnerInput.className = inputClass;
  partnerInput.setAttribute('data-field', 'ctvName');
  if (fieldAttr !== 'data-field') partnerInput.setAttribute(fieldAttr, 'ctvName');
  partnerInput.autocomplete = 'off';
  partnerInput.placeholder = 'Chọn hoặc tìm CTV / Đại lý (tên, SĐT, mã C/D...)';
  partnerInput.value = draft.customerMode === 'CTV_AGENCY' && draft.ctvName
    ? (draft.ctvProfileCode ? `${draft.ctvName} (${draft.ctvProfileCode})` : draft.ctvName)
    : '';
  partnerInput.title = partnerInput.value;
  const partnerDropdown = doc.createElement('div');
  partnerDropdown.className = 'tt-m02-combo-dd';
  partnerDropdown.setAttribute('data-partner-crm-dropdown', 'true');
  partnerDropdown.hidden = true;
  const partnerChip = doc.createElement('span');
  partnerChip.className = 'tt-m02-chip';
  partnerChip.setAttribute('data-partner-chip', 'true');
  partnerBox.append(partnerLbl, partnerInput, partnerDropdown, partnerChip);

  // 3. Khách nhận phòng (tách riêng — KHÔNG tự đổi loại khách!)
  const guestNameBox = doc.createElement('div');
  guestNameBox.className = 'tt-m02-field';
  const guestNameLbl = doc.createElement('label');
  guestNameLbl.className = 'tt-m02-lbl';
  guestNameLbl.textContent = 'Khách nhận phòng *';
  const guestNameInput = doc.createElement('input');
  guestNameInput.type = 'text';
  guestNameInput.className = inputClass;
  guestNameInput.setAttribute('data-field', 'guestRepName');
  if (fieldAttr !== 'data-field') guestNameInput.setAttribute(fieldAttr, 'guestRepName');
  guestNameInput.placeholder = 'Nhập tên khách nhận phòng';
  guestNameInput.value = String(draft.guestRepName || '');
  guestNameInput.readOnly = readOnly;
  guestNameInput.addEventListener('input', () => {
    draft.guestRepName = guestNameInput.value;
    onChange('guestRepName');
  });
  guestNameBox.append(guestNameLbl, guestNameInput);

  // 4. SĐT khách nhận phòng (tách riêng — KHÔNG tự đổi loại khách!)
  const guestPhoneBox = doc.createElement('div');
  guestPhoneBox.className = 'tt-m02-field';
  const guestPhoneLbl = doc.createElement('label');
  guestPhoneLbl.className = 'tt-m02-lbl';
  guestPhoneLbl.textContent = 'SĐT khách nhận phòng';
  const guestPhoneInput = doc.createElement('input');
  guestPhoneInput.type = 'tel';
  guestPhoneInput.className = inputClass;
  guestPhoneInput.setAttribute('data-field', 'guestPhone');
  if (fieldAttr !== 'data-field') guestPhoneInput.setAttribute(fieldAttr, 'guestPhone');
  guestPhoneInput.placeholder = 'Số điện thoại khách nhận phòng';
  guestPhoneInput.value = String(draft.guestPhone || '');
  guestPhoneInput.readOnly = readOnly;
  guestPhoneInput.addEventListener('input', () => {
    draft.guestPhone = guestPhoneInput.value;
    onChange('guestPhone');
  });
  guestPhoneBox.append(guestPhoneLbl, guestPhoneInput);

  wrap.append(typeBox, retailBox, partnerBox, guestNameBox, guestPhoneBox);

  let retailSeq = 0;
  let partnerSeq = 0;
  let retailTimer = null;
  let partnerTimer = null;

  function syncModeUi() {
    const isRetail = draft.customerMode !== 'CTV_AGENCY';
    typeSel.value = isRetail ? 'RETAIL' : 'CTV';
    if (isRetail) {
      retailBox.hidden = false;
      retailBox.style.display = '';
      retailInput.disabled = readOnly;
      partnerBox.hidden = true;
      partnerBox.style.display = 'none';
      partnerInput.disabled = true;
      partnerDropdown.hidden = true;
      partnerChip.textContent = '';
      partnerChip.removeAttribute('data-selected-customer-id');
      if (draft.retailCustomerId || draft.retailCustomerName) {
        const displayName = draft.retailCustomerName || draft.retailCustomerId;
        retailChip.textContent = `Khách lẻ${draft.retailProfileCode ? ` · ${draft.retailProfileCode}` : ''}${displayName ? ` · ${displayName}` : ''}`;
        if (draft.retailCustomerId) retailChip.setAttribute('data-selected-customer-id', draft.retailCustomerId);
      } else {
        retailChip.textContent = '';
        retailChip.removeAttribute('data-selected-customer-id');
      }
    } else {
      retailBox.hidden = true;
      retailBox.style.display = 'none';
      retailInput.disabled = true;
      retailDropdown.hidden = true;
      retailChip.textContent = '';
      retailChip.removeAttribute('data-selected-customer-id');
      partnerBox.hidden = false;
      partnerBox.style.display = '';
      partnerInput.disabled = readOnly;
      const pSubLbl = draft.customerType === 'AGENCY' ? 'Đại lý' : 'Cộng tác viên';
      if (draft.partnerCustomerId || draft.ctvId || draft.ctvName) {
        const displayName = draft.ctvName || draft.partnerCustomerId || draft.ctvId;
        partnerChip.textContent = `${pSubLbl}${draft.ctvProfileCode ? ` · ${draft.ctvProfileCode}` : ''}${displayName ? ` · ${displayName}` : ''}`;
        const selId = draft.partnerCustomerId || draft.ctvId || '';
        if (selId) partnerChip.setAttribute('data-selected-customer-id', selId);
      } else {
        partnerChip.textContent = '';
        partnerChip.removeAttribute('data-selected-customer-id');
      }
    }
    retailInput.title = retailInput.value || '';
    partnerInput.title = partnerInput.value || '';
  }

  function syncDraftCustomerSourceFromProfile(c) {
    const pickedSrc = normalizeOrderCustomerSourceKey(
      c?.customerSource || c?.sourceChannel || c?.customerSourceLabel || c?.sourceLabel || ''
    );
    draft.customerSource = pickedSrc;
    draft.customerSourceTouched = true;
    draft.customerSourceMissing = !pickedSrc;
    return pickedSrc;
  }

  function applyRetailChoice(c) {
    const cId = String(c.customerId || c.id || '').trim();
    const cName = String(c.aliasName || c.displayName || c.defaultGuestRepName || c.officialName || c.name || '').trim();
    const cCode = String(c.profileCode || c.customerCode || '').trim();
    draft.customerMode = 'RETAIL';
    draft.customerType = 'RETAIL';
    draft.partnerCustomerId = '';
    draft.agencyId = '';
    draft.ctvId = '';
    draft.ctvUid = '';
    draft.ctvName = '';
    draft.ctvProfileCode = '';
    draft.retailCustomerId = cId;
    draft.customerId = cId;
    draft.retailCustomerName = cName;
    draft.retailProfileCode = cCode;
    syncDraftCustomerSourceFromProfile(c);
    retailInput.value = cCode ? `${cName} (${cCode})` : cName;
    retailInput.title = retailInput.value;
    retailDropdown.hidden = true;
    syncModeUi();
    onChange('retailCustomer', c);
  }

  function applyPartnerChoice(c) {
    const sub = normalizeCustomerSubtypeM02(c.customerType || c.type || 'CTV') === 'AGENCY' ? 'AGENCY' : 'CTV';
    const cId = String(c.customerId || c.id || c.ctvId || '').trim();
    const cName = String(c.aliasName || c.displayName || c.ctvName || c.officialName || c.name || c.defaultGuestRepName || '').trim();
    const cCode = String(c.profileCode || c.customerCode || '').trim();
    draft.customerMode = 'CTV_AGENCY';
    draft.customerType = sub;
    draft.retailCustomerId = '';
    draft.retailCustomerName = '';
    draft.retailProfileCode = '';
    draft.partnerCustomerId = cId;
    draft.customerId = cId;
    draft.ctvId = String(c.ctvId || cId).trim();
    draft.ctvUid = String(c.ctvUid || '').trim();
    draft.agencyId = sub === 'AGENCY' ? cId : '';
    draft.ctvName = cName;
    draft.ctvProfileCode = cCode;
    syncDraftCustomerSourceFromProfile(c);
    partnerInput.value = cCode ? `${cName} (${cCode})` : cName;
    partnerInput.title = partnerInput.value;
    partnerDropdown.hidden = true;
    syncModeUi();
    onChange('partnerCustomer', c);
  }

  async function runRetailSearch(q, { openDropdown = true } = {}) {
    if (draft.customerMode !== 'RETAIL' || readOnly) {
      retailDropdown.hidden = true;
      return;
    }
    const seq = ++retailSeq;
    try {
      const rows = await fetchScopedCustomersM02(client, 'RETAIL', q);
      if (isDestroyed() || seq !== retailSeq || draft.customerMode !== 'RETAIL') return;
      retailDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = doc.createElement('div');
        empty.className = 'tt-m02-combo-empty';
        empty.textContent = q ? 'Không tìm thấy khách lẻ phù hợp.' : 'Chưa có khách lẻ trong danh sách.';
        retailDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 15)) {
          const cId = String(c.customerId || c.id || '').trim();
          const cName = String(c.aliasName || c.displayName || c.defaultGuestRepName || c.officialName || c.name || 'Chưa rõ tên').trim();
          const cCode = String(c.profileCode || c.customerCode || '').trim();
          const isMatched = Boolean(draft.retailCustomerId && cId && draft.retailCustomerId === cId);
          if (isMatched && !draft.retailCustomerName) {
            draft.retailCustomerName = cName;
            draft.retailProfileCode = cCode;
            retailInput.value = cCode ? `${cName} (${cCode})` : cName;
            syncModeUi();
          }
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = `tt-m02-combo-item${isMatched ? ' is-selected' : ''}`;
          btn.setAttribute('data-customer-option-id', cId);
          btn.setAttribute('data-customer-option-type', 'RETAIL');
          if (isMatched) btn.setAttribute('data-selected', 'true');
          const t = doc.createElement('span');
          t.className = 'tt-m02-combo-title';
          t.textContent = cCode ? `${cName} · Khách lẻ · ${cCode}` : `${cName} · Khách lẻ`;
          const m = doc.createElement('span');
          m.className = 'tt-m02-combo-meta';
          m.textContent = [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · ');
          btn.append(t, m);
          let picked = false;
          const handlePick = (ev) => {
            ev.preventDefault();
            if (picked) return;
            picked = true;
            applyRetailChoice(c);
          };
          btn.addEventListener('mousedown', handlePick);
          btn.addEventListener('click', handlePick);
          retailDropdown.appendChild(btn);
        }
      }
      if (openDropdown) retailDropdown.hidden = false;
    } catch (_) {
      retailDropdown.hidden = true;
    }
  }

  async function runPartnerSearch(q, { openDropdown = true } = {}) {
    if (draft.customerMode !== 'CTV_AGENCY' || readOnly) {
      partnerDropdown.hidden = true;
      return;
    }
    const seq = ++partnerSeq;
    try {
      const rows = await fetchScopedCustomersM02(client, 'CTV_AGENCY', q);
      if (isDestroyed() || seq !== partnerSeq || draft.customerMode !== 'CTV_AGENCY') return;
      partnerDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = doc.createElement('div');
        empty.className = 'tt-m02-combo-empty';
        empty.textContent = q ? 'Không tìm thấy CTV / Đại lý phù hợp.' : 'Chưa có CTV / Đại lý trong danh sách.';
        partnerDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 15)) {
          const cId = String(c.customerId || c.id || c.ctvId || '').trim();
          const cSub = normalizeCustomerSubtypeM02(c.customerType || c.type || 'CTV');
          const pLbl = cSub === 'AGENCY' ? 'Đại lý' : 'Cộng tác viên';
          const pName = String(c.aliasName || c.displayName || c.ctvName || c.officialName || c.name || c.defaultGuestRepName || 'Chưa rõ tên').trim();
          const pCode = String(c.profileCode || c.customerCode || '').trim();
          const activePartnerId = draft.partnerCustomerId || draft.ctvId || draft.customerId || '';
          const isMatched = Boolean(
            (activePartnerId && cId && activePartnerId === cId)
            || (draft.ctvUid && c.ctvUid && draft.ctvUid === c.ctvUid)
          );
          if (isMatched && !draft.ctvName) {
            draft.ctvName = pName;
            draft.ctvProfileCode = pCode;
            partnerInput.value = pCode ? `${pName} (${pCode})` : pName;
            syncModeUi();
          }
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = `tt-m02-combo-item${isMatched ? ' is-selected' : ''}`;
          btn.setAttribute('data-customer-option-id', cId);
          btn.setAttribute('data-customer-option-type', cSub);
          if (isMatched) btn.setAttribute('data-selected', 'true');
          const t = doc.createElement('span');
          t.className = 'tt-m02-combo-title';
          t.textContent = pCode ? `${pName} · ${pLbl} · ${pCode}` : `${pName} · ${pLbl}`;
          const m = doc.createElement('span');
          m.className = 'tt-m02-combo-meta';
          m.textContent = [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · ');
          btn.append(t, m);
          let picked = false;
          const handlePick = (ev) => {
            ev.preventDefault();
            if (picked) return;
            picked = true;
            applyPartnerChoice(c);
          };
          btn.addEventListener('mousedown', handlePick);
          btn.addEventListener('click', handlePick);
          partnerDropdown.appendChild(btn);
        }
      }
      if (openDropdown) partnerDropdown.hidden = false;
    } catch (_) {
      partnerDropdown.hidden = true;
    }
  }

  typeSel.addEventListener('change', () => {
    const nextVal = String(typeSel.value || '').toUpperCase();
    if (nextVal === 'CTV' || nextVal === 'CTV_AGENCY') {
      draft.customerMode = 'CTV_AGENCY';
      draft.customerType = draft.customerType === 'AGENCY' ? 'AGENCY' : 'CTV';
      draft.retailCustomerId = '';
      draft.retailCustomerName = '';
      draft.retailProfileCode = '';
      draft.customerId = draft.partnerCustomerId || draft.ctvId || '';
      retailInput.value = '';
    } else {
      draft.customerMode = 'RETAIL';
      draft.customerType = 'RETAIL';
      draft.partnerCustomerId = '';
      draft.agencyId = '';
      draft.ctvId = '';
      draft.ctvUid = '';
      draft.ctvName = '';
      draft.ctvProfileCode = '';
      draft.customerId = draft.retailCustomerId || '';
      partnerInput.value = '';
    }
    syncModeUi();
    onChange('customerType');
    if (draft.customerMode === 'RETAIL') runRetailSearch(retailInput.value.trim(), { openDropdown: true });
    else runPartnerSearch(partnerInput.value.trim(), { openDropdown: true });
  });

  retailInput.addEventListener('input', () => {
    if (draft.customerMode !== 'RETAIL') return;
    draft.retailCustomerName = retailInput.value;
    draft.retailProfileCode = '';
    draft.retailCustomerId = '';
    draft.customerId = '';
    syncModeUi();
    clearTimeout(retailTimer);
    retailTimer = setTimeout(() => runRetailSearch(retailInput.value.trim(), { openDropdown: true }), 120);
    onChange('retailCustomerName');
  });
  retailInput.addEventListener('focus', () => {
    if (draft.customerMode === 'RETAIL') {
      const q = draft.retailCustomerId ? '' : retailInput.value.trim();
      runRetailSearch(q, { openDropdown: true });
    }
  });
  retailInput.addEventListener('click', () => {
    if (draft.customerMode === 'RETAIL') {
      const q = draft.retailCustomerId ? '' : retailInput.value.trim();
      runRetailSearch(q, { openDropdown: true });
    }
  });
  retailInput.addEventListener('blur', () => setTimeout(() => { retailDropdown.hidden = true; }, 160));

  partnerInput.addEventListener('input', () => {
    if (draft.customerMode !== 'CTV_AGENCY') return;
    draft.ctvName = partnerInput.value;
    draft.ctvProfileCode = '';
    draft.partnerCustomerId = '';
    draft.ctvId = '';
    draft.ctvUid = '';
    draft.agencyId = '';
    draft.customerId = '';
    syncModeUi();
    clearTimeout(partnerTimer);
    partnerTimer = setTimeout(() => runPartnerSearch(partnerInput.value.trim(), { openDropdown: true }), 120);
    onChange('ctvName');
  });
  partnerInput.addEventListener('focus', () => {
    if (draft.customerMode === 'CTV_AGENCY') {
      const q = (draft.partnerCustomerId || draft.ctvId) ? '' : partnerInput.value.trim();
      runPartnerSearch(q, { openDropdown: true });
    }
  });
  partnerInput.addEventListener('click', () => {
    if (draft.customerMode === 'CTV_AGENCY') {
      const q = (draft.partnerCustomerId || draft.ctvId) ? '' : partnerInput.value.trim();
      runPartnerSearch(q, { openDropdown: true });
    }
  });
  partnerInput.addEventListener('blur', () => setTimeout(() => { partnerDropdown.hidden = true; }, 160));

  syncModeUi();
  if (!readOnly && draft.customerId) {
    if (draft.customerMode === 'RETAIL') runRetailSearch('', { openDropdown: false });
    else runPartnerSearch('', { openDropdown: false });
  }

  function applyCreatedCustomer(createdCust) {
    if (!createdCust || typeof createdCust !== 'object') return;
    const mode = normalizeCustomerModeM02(createdCust.customerType || createdCust.type);
    const createdName = String(
      createdCust.aliasName || createdCust.displayName || createdCust.officialName || createdCust.name || createdCust.ctvName || ''
    ).trim();
    const createdPhone = String(createdCust.phone || '').trim();
    if (mode === 'CTV_AGENCY') {
      applyPartnerChoice(createdCust);
    } else {
      applyRetailChoice(createdCust);
      if (createdName && !String(draft.guestRepName || '').trim()) {
        draft.guestRepName = createdName;
        guestNameInput.value = createdName;
      }
    }
    if (createdPhone) {
      draft.guestPhone = createdPhone;
      guestPhoneInput.value = createdPhone;
    }
    syncModeUi();
    onChange('createdCustomer', createdCust);
  }

  return {
    el: wrap,
    typeSel,
    retailInput,
    partnerInput,
    guestNameInput,
    guestPhoneInput,
    syncModeUi,
    applyCreatedCustomer,
    destroy() {
      clearTimeout(retailTimer);
      clearTimeout(partnerTimer);
    }
  };
}

function diffNights(checkIn, checkOut) {
  const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(checkIn || '').trim());
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(checkOut || '').trim());
  if (!m1 || !m2) return 1;
  const t1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const t2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  const d = Math.round((t2 - t1) / 86400000);
  return d > 0 ? d : 1;
}

function isMissingNetValue(raw, netStatus = '') {
  if (String(netStatus || '').trim().toLowerCase() === 'missing') return true;
  if (raw === null || raw === undefined || raw === '') return true;
  if (typeof raw === 'string' && raw.trim() === '') return true;
  const n = Number(raw);
  return !Number.isFinite(n) || n < 0;
}

/**
 * Pure finance calculator implementing Thẻ 31 M01 [1.2]:
 * If ANY active service or room/surcharge line has missing NET (null/undefined/''),
 * totalNet, totalPayable, and orderProfit ALL resolve to null -> display "Chờ NET".
 */
export function computeInlineOrderFinance(order = {}, items = []) {
  const activeItems = (Array.isArray(items) ? items : []).filter(
    (it) => it && String(it.itemStatus || '').trim().toLowerCase() !== 'cancelled'
  );

  let computedSellTotal = 0;
  let hasComputedSell = false;
  let totalNetSum = 0;
  let missingNetCount = 0;
  const itemMetrics = [];

  for (const it of activeItems) {
    const isTicket = isTicketServiceItem(it, order);
    const nights = isTicket ? 1 : Math.max(1, Number(it.nights) || diffNights(it.checkIn, it.checkOut) || 1);
    const rooms = isTicket
      ? resolveTicketItemQty(it)
      : Math.max(1, Number(it.roomsCount ?? it.rooms ?? 1) || 1);
    const roomLines = Array.isArray(it.roomLines) ? it.roomLines : [];
    const surcharges = Array.isArray(it.surcharges) ? it.surcharges : [];

    let itemSell = 0;
    let itemNet = 0;
    let itemMissingNet = false;

    if (roomLines.length > 0 || surcharges.length > 0) {
      for (const ln of roomLines) {
        const q = Math.max(1, Number(ln.qty ?? 1) || 1);
        const n = Math.max(1, Number(ln.nights ?? nights) || nights);
        const unitSell = parseNullableNonNegativeInt(ln.unitSell ?? ln.sellPricePerNight ?? ln.unitPrice);
        if (unitSell !== null) {
          itemSell += Math.round(unitSell * q * n);
          hasComputedSell = true;
        }
        if (isMissingNetValue(ln.unitNet, ln.netStatus)) {
          itemMissingNet = true;
          missingNetCount += 1;
        } else {
          itemNet += Math.round(Number(ln.unitNet) * q * n);
        }
      }
      for (const sc of surcharges) {
        const q = Math.max(1, Number(sc.qty ?? 1) || 1);
        const n = Math.max(1, Number(sc.nights ?? 1) || 1);
        const unitSell = parseNullableNonNegativeInt(sc.unitSell ?? sc.sellAmount ?? sc.unitPrice);
        if (unitSell !== null) {
          itemSell += Math.round(unitSell * q * n);
          hasComputedSell = true;
        }
        if (isMissingNetValue(sc.unitNet, sc.netStatus)) {
          itemMissingNet = true;
          missingNetCount += 1;
        } else {
          itemNet += Math.round(Number(sc.unitNet) * q * n);
        }
      }
    } else {
      const unitSell = parseNullableNonNegativeInt(it.sellPricePerNight ?? it.unitSell);
      const flatSell = parseNullableNonNegativeInt(it.sellAmount ?? it.totalSell ?? it.amountVnd);
      if (unitSell !== null) {
        itemSell = Math.round(unitSell * rooms * nights);
        hasComputedSell = true;
      } else if (flatSell !== null) {
        itemSell = flatSell;
        hasComputedSell = true;
      }

      const rawNetPerNight = it.netPricePerNight ?? it.unitNet;
      const rawNetTotal = it.netAmount;
      if (rawNetPerNight !== undefined) {
        if (isMissingNetValue(rawNetPerNight, it.netStatus)) {
          itemMissingNet = true;
          missingNetCount += 1;
        } else {
          itemNet = Math.round(Number(rawNetPerNight) * rooms * nights);
        }
      } else if (isMissingNetValue(rawNetTotal, it.netStatus)) {
        itemMissingNet = true;
        missingNetCount += 1;
      } else {
        itemNet = Math.round(Number(rawNetTotal));
      }
    }

    computedSellTotal += itemSell;
    totalNetSum += itemNet;
    itemMetrics.push({
      itemId: it.itemId || '',
      isTicket,
      quantity: rooms,
      nights,
      rooms,
      itemSell,
      itemNet: itemMissingNet ? null : itemNet,
      hasCompleteNet: !itemMissingNet
    });
  }

  const orderSellFallback = parseNullableNonNegativeInt(order.totalReceivable);
  const totalReceivable = hasComputedSell
    ? computedSellTotal
    : (orderSellFallback !== null ? orderSellFallback : 0);
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const remainingReceivable = Math.max(0, totalReceivable - actualReceived);
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));

  const hasCompleteNet = activeItems.length > 0 && missingNetCount === 0;
  const totalNet = hasCompleteNet ? totalNetSum : null;
  const totalPayable = hasCompleteNet ? totalNetSum : null;
  const orderProfit = hasCompleteNet ? (totalReceivable - totalNetSum) : null;
  const remainingPayable = hasCompleteNet ? Math.max(0, totalPayable - actualPaid) : null;

  return {
    totalReceivable,
    actualReceived,
    remainingReceivable,
    totalNet,
    totalPayable,
    actualPaid,
    remainingPayable,
    orderProfit,
    hasCompleteNet,
    missingNetCount,
    itemMetrics
  };
}

function createIconSvg(doc, kind, size = 15) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = (d) => {
    const node = doc.createElementNS(SVG_NS, 'path');
    node.setAttribute('d', d);
    svg.appendChild(node);
  };
  if (kind === 'back') {
    p('M12.5 5L7.5 10l5 5');
  } else if (kind === 'copy') {
    p('M7 7h8v10H7z');
    p('M5 13H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v1');
  } else if (kind === 'user') {
    p('M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z');
    p('M3.5 17a6.5 6.5 0 0 1 13 0');
  } else if (kind === 'edit') {
    p('M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z');
  } else if (kind === 'wallet') {
    p('M3 6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z');
    p('M13 10h4');
  } else if (kind === 'qr') {
    p('M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM12 12h1.5v1.5H12zM15 12h1.5v4.5H12V15');
  } else if (kind === 'mail') {
    p('M3 5.5h14v9H3z');
    p('M3 6l7 5 7-5');
  } else if (kind === 'send') {
    p('M17 3L9.5 10.5');
    p('M17 3l-5 14-2.5-6.5L3 8l14-5z');
  } else if (kind === 'save') {
    p('M4 4h9l3 3v9H4V4z');
    p('M7 4v4h6V4M7 16v-4h6v4');
  } else if (kind === 'chevron') {
    p('M6 8l4 4 4-4');
  } else if (kind === 'note') {
    p('M5 3.5h10a1.5 1.5 0 0 1 1.5 1.5v10L12.5 17H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5z');
    p('M7 8h6M7 11.5h4');
  }
  return svg;
}

function ensureInlineEditorStyles(doc) {
  if (!doc || !doc.head || doc.getElementById(INLINE_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = INLINE_STYLE_ID;
  st.textContent = `
    .tt-m01-ed { font-family: inherit; color: #111827; display: flex; flex-direction: column; gap: 14px; }
    .tt-m01-subhead { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; }
    .tt-m01-subhead-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .tt-m01-code { font-size: 21px; font-weight: 800; color: #14532D; letter-spacing: 0.02em; }
    .tt-m02-cust-picker-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .tt-m02-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; position: relative; }
    .tt-m02-lbl { font-size: 12px; font-weight: 600; color: #6B7280; }
    .tt-m02-chip { font-size: 11.5px; font-weight: 700; color: #065F46; min-height: 16px; }
    .tt-m02-combo-wrap { position: relative; }
    .tt-m02-combo-dd { position: absolute; left: 0; right: 0; top: 100%; z-index: 60; margin-top: 4px; background: #FFFFFF; border: 1px solid #D1D5DB; border-radius: 10px; box-shadow: 0 10px 24px rgba(15, 23, 42, 0.14); max-height: 240px; overflow-y: auto; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
    .tt-m02-combo-dd[hidden] { display: none; }
    .tt-m02-combo-item { width: 100%; text-align: left; border: 0; background: transparent; border-radius: 7px; padding: 7px 9px; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
    .tt-m02-combo-item:hover, .tt-m02-combo-item.is-selected { background: #ECFDF5; }
    .tt-m02-combo-title { font-size: 13px; font-weight: 700; color: #111827; }
    .tt-m02-combo-meta { font-size: 11.5px; color: #6B7280; }
    .tt-m02-combo-empty { padding: 8px 10px; font-size: 12.5px; color: #6B7280; }
    .tt-m01-status-pill { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #FEF3C7; color: #92400E; }
    .tt-m01-date { font-size: 12.5px; color: #6B7280; font-weight: 600; }
    .tt-m01-grid { display: grid; grid-template-columns: minmax(0, 68%) minmax(0, 32%); gap: 16px; align-items: start; }
    .tt-m01-ed.is-mobile .tt-m01-grid { grid-template-columns: 1fr; padding-bottom: 84px; }
    .tt-m01-col-left, .tt-m01-col-right { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    .tt-m01-card { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 12px; overflow: hidden; }
    .tt-m01-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 11px 14px; border-bottom: 1px solid #F1F5F9; }
    .tt-m01-card-head.is-mint { background: #ECFDF5; border-bottom-color: #D1FAE5; }
    .tt-m01-card-title { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 800; color: #064E3B; margin: 0; }
    .tt-m01-edit-btn { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: #881337; font-size: 12.5px; font-weight: 700; cursor: pointer; padding: 4px 6px; border-radius: 6px; }
    .tt-m01-edit-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .tt-m01-card-body { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
    .tt-m01-cust-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
    .tt-m01-ed.is-mobile .tt-m01-cust-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .tt-m01-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .tt-m01-lbl { font-size: 11.5px; color: #6B7280; font-weight: 600; }
    .tt-m01-val { font-size: 13.5px; font-weight: 700; color: #111827; word-break: break-word; }
    .tt-m01-input { width: 100%; box-sizing: border-box; border: 1px solid #D1D5DB; border-radius: 8px; padding: 7px 9px; font-size: 13.5px; background: #FFFFFF; color: #111827; }
    .tt-m01-input.is-warm { background: #FFFBEB; border-color: #FDE68A; color: #92400E; font-weight: 600; }
    .tt-m01-input[readonly] { background: #F3F4F6; color: #4B5563; border-color: #D1D5DB; }
    .tt-m01-svc-name { font-size: 15px; font-weight: 800; color: #111827; margin-top: 2px; }
    .tt-m01-svc-r1 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; align-items: end; }
    .tt-m01-svc-r2 { display: grid; grid-template-columns: 1.5fr 0.6fr 0.8fr 1fr 1fr; gap: 10px; align-items: end; }
    .tt-m01-ed.is-mobile .tt-m01-svc-r1, .tt-m01-ed.is-mobile .tt-m01-svc-r2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .tt-m01-subtotal { display: flex; align-items: center; justify-content: space-between; background: #F8FAFC; border-radius: 8px; padding: 8px 12px; font-size: 13px; color: #475569; }
    .tt-m01-subtotal strong { color: #111827; font-size: 14px; }
    .tt-m01-svc-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding-top: 4px; }
    .tt-m01-svc-foot-left, .tt-m01-svc-foot-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .tt-m01-link-btn { border: 0; background: transparent; color: #881337; font-size: 12.5px; font-weight: 700; cursor: pointer; padding: 4px 2px; }
    .tt-m01-outline-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #D1D5DB; background: #FFFFFF; color: #064E3B; font-size: 12.5px; font-weight: 700; padding: 6px 11px; border-radius: 8px; cursor: pointer; }
    .tt-m01-outline-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .tt-m01-add-svc { width: 100%; border: 1.5px dashed #86EFAC; background: #F0FDF4; color: #065F46; border-radius: 10px; padding: 10px 14px; font-size: 13.5px; font-weight: 700; cursor: pointer; }
    .tt-m01-fin-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13.5px; padding: 4px 0; }
    .tt-m01-fin-row .is-val { font-weight: 700; font-variant-numeric: tabular-nums; }
    .tt-m01-fin-row .is-wait { color: #6B7280; font-weight: 700; }
    .tt-m01-fin-row .is-brand { color: #065F46; font-weight: 800; }
    .tt-m01-rem-box { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #ECFDF5; border-radius: 10px; padding: 10px 12px; margin: 4px 0; }
    .tt-m01-rem-val { font-size: 17px; font-weight: 800; color: #065F46; font-variant-numeric: tabular-nums; }
    .tt-m01-divider { height: 1px; background: #E5E7EB; margin: 6px 0; }
    .tt-m01-vat-form, .tt-m01-pay-panel { margin-top: 8px; padding: 10px; background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; display: flex; flex-direction: column; gap: 8px; }
    .tt-m01-save-btn { width: 100%; display: inline-flex; align-items: center; justify-content: center; gap: 7px; border: 0; background: #14532D; color: #FFFFFF; border-radius: 10px; padding: 11px 16px; font-size: 14px; font-weight: 800; cursor: pointer; }
    .tt-m01-save-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .tt-m01-sticky-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 45; background: #FFFFFF; border-top: 1px solid #E5E7EB; box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.08); padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .tt-m01-conflict-banner { background: #FEF2F2; border: 1px solid #FECACA; color: #991B1B; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
    .tt-m01-conflict-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    @media (max-width: 767px) {
      .tt-m01-grid { grid-template-columns: 1fr; }
      .tt-m01-cust-grid, .tt-m01-svc-r1, .tt-m01-svc-r2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `;
  doc.head.appendChild(st);
}

export function extractConflictErrorCode(err) {
  if (!err) return '';
  const code = String(err.code || err.payload?.error || err.payload?.code || '').trim().toUpperCase();
  if (CONFLICT_CODES.has(code)) return code;
  const status = Number(err.status || err.payload?.status || 0);
  if (status === 409) {
    const msg = String(err.message || err.payload?.message || '').toUpperCase();
    if (msg.includes('VAT_STALE_VERSION')) return 'VAT_STALE_VERSION';
    if (msg.includes('VAT_LOCKED') || msg.includes('VAT')) return 'VAT_LOCKED_PROCESSING';
    return 'ORDER_LOCKED';
  }
  return '';
}

function buildCopyableDraftText(state, vatDraft) {
  const lines = [];
  if (state.order?.orderCode) lines.push(`Mã đơn: ${state.order.orderCode}`);
  if (state.order?.guestRepName) lines.push(`Khách hàng: ${state.order.guestRepName} (${state.order.guestPhone || ''})`);
  if (String(state.order?.accountingNote || '').trim()) {
    lines.push(`Ghi chú cho kế toán: ${state.order.accountingNote}`);
  }
  (state.items || []).forEach((it, i) => {
    lines.push(
      `DV ${i + 1}: ${it.supplierName || it.title || 'Dịch vụ'} | CODE: ${it.supplierCodeRef || ''} | Giá bán/đêm: ${it.sellPricePerNight ?? ''} | NET/đêm: ${it.netPricePerNight ?? it.netAmount ?? ''}`
    );
  });
  if (vatDraft && (vatDraft.taxCode || vatDraft.companyName || vatDraft.note)) {
    lines.push(
      `VAT: MST=${vatDraft.taxCode || ''} | Đơn vị=${vatDraft.companyName || ''} | Địa chỉ=${vatDraft.companyAddress || ''} | Email=${vatDraft.buyerEmail || ''} | Ghi chú=${vatDraft.note || ''}`
    );
  }
  return lines.join('\n');
}

async function copyTextSafe(doc, text) {
  const nav = doc?.defaultView?.navigator || globalThis.navigator;
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  try {
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select();
    const ok = Boolean(doc.execCommand && doc.execCommand('copy'));
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

function normalizeInitialItems(order = {}, rawItems = [], ctvRequest = null) {
  if (Array.isArray(rawItems) && rawItems.length > 0) {
    return rawItems.map((it, idx) => {
      const isTicket = isTicketServiceItem(it, order);
      const ticketQty = isTicket ? resolveTicketItemQty(it) : null;
      return {
        ...it,
        itemId: it.itemId || it.id || `item_${String(idx + 1).padStart(2, '0')}`,
        serviceType: String(it.serviceType || 'hotel').toLowerCase(),
        supplierName: String(it.supplierName || it.hotelName || it.title || (isTicket ? 'Vé vui chơi' : 'Khách sạn')).trim(),
        serviceDate: String(it.serviceDate || it.useDate || it.checkIn || '').slice(0, 10),
        checkIn: String(it.checkIn || '').slice(0, 10),
        checkOut: String(it.checkOut || '').slice(0, 10),
        nights: isTicket ? 1 : Math.max(1, Number(it.nights) || diffNights(it.checkIn, it.checkOut) || 1),
        roomsCount: isTicket ? ticketQty : Math.max(1, Number(it.roomsCount ?? it.rooms ?? 1) || 1),
        ...(isTicket ? { quantity: ticketQty, ticketCount: ticketQty } : {}),
        roomTypeName: String(it.roomTypeName || it.ticketName || it.productName || it.roomSummary || it.roomLines?.[0]?.roomName || '').trim(),
        bedType: String(it.bedType || it.roomLines?.[0]?.bedType || (isTicket ? '' : 'Double')).trim(),
        paxSummary: String(it.paxSummary || (isTicket ? `${ticketQty} vé` : `${Math.max(1, Number(it.adults) || 2)} người lớn`)).trim(),
        supplierCodeRef: String(it.supplierCodeRef || (Array.isArray(it.supplierCodes) ? it.supplierCodes.join(', ') : '') || '').trim(),
        sellPricePerNight: it.sellPricePerNight !== undefined ? it.sellPricePerNight : (it.unitSell ?? it.roomLines?.[0]?.unitSell ?? null),
        netPricePerNight: it.netPricePerNight !== undefined ? it.netPricePerNight : (it.unitNet !== undefined ? it.unitNet : (it.roomLines?.[0]?.unitNet !== undefined ? it.roomLines[0].unitNet : undefined)),
        netAmount: it.netAmount !== undefined ? it.netAmount : undefined
      };
    });
  }
  if (ctvRequest && typeof ctvRequest === 'object') {
    const checkIn = String(ctvRequest.checkIn || order.checkIn || '').slice(0, 10);
    const checkOut = String(ctvRequest.checkOut || order.checkOut || '').slice(0, 10);
    return [{
      itemId: 'draft_item_01',
      serviceType: String(ctvRequest.serviceType || 'hotel').toLowerCase(),
      supplierName: String(ctvRequest.hotelName || ctvRequest.serviceName || ctvRequest.title || order.orderName || 'Dịch vụ').trim(),
      checkIn,
      checkOut,
      nights: Math.max(1, Number(ctvRequest.nights) || diffNights(checkIn, checkOut) || 1),
      roomsCount: Math.max(1, Number(ctvRequest.roomsCount ?? ctvRequest.rooms ?? 1) || 1),
      roomTypeName: String(ctvRequest.roomTypeName || ctvRequest.roomName || '').trim(),
      bedType: String(ctvRequest.bedType || 'Double').trim(),
      paxSummary: String(ctvRequest.paxSummary || ctvRequest.guestsText || '2 người lớn').trim(),
      supplierCodeRef: '',
      sellPricePerNight: parseNullableNonNegativeInt(ctvRequest.sellPricePerNight ?? ctvRequest.estimatedPricePerNight),
      netPricePerNight: null,
      netAmount: null
    }];
  }
  return [];
}

/**
 * Mount the shared M01/M03/M04.2 Inline Order Detail Editor.
 * Follows OPS_INLINE_EDITOR_CONTRACT (OpsClient.js).
 */
export function mountOpsOrderDetailInlineEditor(hostEl, props = {}) {
  const doc = props.doc || hostEl?.ownerDocument || globalThis.document;
  const client = props.client || props.opsClient || {};
  const actor = props.actor || {};
  const onSaved = typeof props.onSaved === 'function' ? props.onSaved : () => {};
  const onCancel = typeof props.onCancel === 'function'
    ? props.onCancel
    : (typeof props.onClose === 'function' ? props.onClose : () => {});
  const onToast = typeof props.onToast === 'function' ? props.onToast : () => {};
  const onActionNavigate = typeof props.onActionNavigate === 'function' ? props.onActionNavigate : null;
  const onSendSupplier = typeof props.onSendSupplier === 'function' ? props.onSendSupplier : null;
  const onSendCustomer = typeof props.onSendCustomer === 'function' ? props.onSendCustomer : null;
  const onCreateQr = typeof props.onCreateQr === 'function' ? props.onCreateQr : null;

  const rawMode = String(props.mode || 'edit_existing').trim().toLowerCase();
  let mode = rawMode === 'create_from_ctv_request' ? 'create_from_ctv_request' : 'edit_existing';
  const ctvRequest = props.ctvRequest && typeof props.ctvRequest === 'object' ? { ...props.ctvRequest } : null;

  const win = doc?.defaultView || globalThis.window || null;
  const isMobile = typeof props.isMobile === 'boolean'
    ? props.isMobile
    : Boolean(Number(win?.innerWidth || 0) > 0 && Number(win?.innerWidth || 0) <= 767);

  let destroyed = false;
  let dirty = false;
  let saving = false;
  const dirtyServiceIds = new Set();
  let vatOpen = false;
  let payPanelOpen = false;
  let conflictState = null; // { code, message, scope: 'order' | 'vat' }

  const state = {
    order: { ...(props.order || {}) },
    items: normalizeInitialItems(props.order || {}, props.items || props.order?.items || [], ctvRequest)
  };

  if (mode === 'create_from_ctv_request' && !state.order.orderCode && ctvRequest) {
    state.order.guestRepName = state.order.guestRepName || ctvRequest.guestRepName || ctvRequest.ctvName || '';
    state.order.guestPhone = state.order.guestPhone || ctvRequest.guestPhone || ctvRequest.ctvPhone || '';
    state.order.customerType = state.order.customerType || 'CTV';
    state.order.ctvName = state.order.ctvName || ctvRequest.ctvName || '';
    state.order.branch = state.order.branch || actor.branch || 'Đà Nẵng';
    state.order.salesName = state.order.salesName || actor.name || '';
    state.order.salesEmail = state.order.salesEmail || actor.email || '';
    state.order.salesUid = state.order.salesUid || actor.uid || '';
    state.order.salesStaffId = state.order.salesStaffId || actor.staffId || '';
    state.order.bookingDate = state.order.bookingDate || new Date().toISOString().slice(0, 10);
  }

  const initialVat = props.vatRequest || state.order.vatRequest || state.order.invoiceRequest || {};
  const vatDraft = {
    requestId: String(initialVat.requestId || initialVat.reqId || '').trim(),
    status: String(initialVat.status || state.order.invoiceStatus || state.order.vatStatus || '').trim().toLowerCase(),
    lockVersion: Math.max(0, Math.floor(Number(initialVat.lockVersion) || 0)),
    buyerType: normalizeVatBuyerType(initialVat.buyerType || state.order.invoiceBuyerType),
    taxCode: String(initialVat.taxCode || '').trim(),
    companyName: String(initialVat.companyName || initialVat.buyerName || '').trim(),
    companyAddress: String(initialVat.companyAddress || '').trim(),
    buyerEmail: String(initialVat.buyerEmail || '').trim(),
    note: String(initialVat.note || '').trim(),
    mstLookupBusy: false,
    mstLookupState: '',
    mstLookupMessage: '',
    lastLookedUpMst: ''
  };

  const payProposalDraft = {
    dueDate: String(state.order.proposedPaymentDueDate || '').slice(0, 10),
    note: String(state.order.proposedPaymentDueNote || '').trim()
  };

  // Direct DOM references updated in O(1) for 60 FPS keystroke smoothness (NO full re-render on typing!)
  const liveRefs = {
    totalReceivableEl: null,
    actualReceivedEl: null,
    remainingReceivableEl: null,
    stickyRemainingEl: null,
    totalNetEl: null,
    totalPayableEl: null,
    actualPaidEl: null,
    remainingPayableEl: null,
    profitEl: null,
    itemSubtotalById: new Map(),
    itemFormulaById: new Map(),
    allOrderInputs: [],
    allVatInputs: [],
    conflictSlot: null,
    saveButtons: []
  };

  function hasOrderCode() {
    return Boolean(String(state.order?.orderCode || '').trim());
  }

  function isLockedConflict() {
    return Boolean(conflictState && conflictState.scope === 'order');
  }

  function isVatLockedByStatus() {
    const st = String(vatDraft.status || '').toLowerCase();
    return st === 'processing' || st === 'issued' || Boolean(conflictState && conflictState.scope === 'vat');
  }

  function updateLiveFinanceDom() {
    const fin = computeInlineOrderFinance(state.order, state.items);
    if (liveRefs.totalReceivableEl) {
      liveRefs.totalReceivableEl.textContent = formatVndDots(fin.totalReceivable);
    }
    if (liveRefs.actualReceivedEl) {
      liveRefs.actualReceivedEl.textContent = formatVndDots(fin.actualReceived);
    }
    if (liveRefs.remainingReceivableEl) {
      liveRefs.remainingReceivableEl.textContent = formatVndDots(fin.remainingReceivable);
    }
    if (liveRefs.stickyRemainingEl) {
      liveRefs.stickyRemainingEl.textContent = formatVndDots(fin.remainingReceivable);
    }
    if (liveRefs.totalNetEl) {
      liveRefs.totalNetEl.textContent = fin.hasCompleteNet ? formatVndDots(fin.totalNet) : 'Chờ NET';
      liveRefs.totalNetEl.className = fin.hasCompleteNet ? 'is-val' : 'is-wait';
    }
    if (liveRefs.totalPayableEl) {
      liveRefs.totalPayableEl.textContent = fin.hasCompleteNet ? formatVndDots(fin.totalPayable) : 'Chờ NET';
      liveRefs.totalPayableEl.className = fin.hasCompleteNet ? 'is-brand' : 'is-wait';
    }
    if (liveRefs.actualPaidEl) {
      liveRefs.actualPaidEl.textContent = formatVndDots(fin.actualPaid);
    }
    if (liveRefs.remainingPayableEl) {
      liveRefs.remainingPayableEl.textContent = fin.hasCompleteNet ? formatVndDots(fin.remainingPayable) : 'Chờ NET';
    }
    if (liveRefs.profitEl) {
      liveRefs.profitEl.textContent = fin.hasCompleteNet ? formatVndDots(fin.orderProfit) : 'Chờ NET';
      liveRefs.profitEl.className = fin.hasCompleteNet ? 'is-brand' : 'is-wait';
    }
    for (const m of fin.itemMetrics) {
      const subEl = liveRefs.itemSubtotalById.get(m.itemId);
      if (subEl) subEl.textContent = formatVndDots(m.itemSell);
      const it = state.items.find((x) => x.itemId === m.itemId);
      const fmEl = liveRefs.itemFormulaById.get(m.itemId);
      if (fmEl && it) {
        const pUnit = parseNullableNonNegativeInt(it.sellPricePerNight ?? it.unitSell);
        if (m.isTicket || isTicketServiceItem(it, state.order)) {
          const qty = resolveTicketItemQty(it);
          fmEl.textContent = pUnit !== null
            ? `${formatNumberInputDots(pUnit)} \u00d7 ${qty} vé`
            : `${qty} vé`;
        } else {
          fmEl.textContent = pUnit !== null
            ? `${formatNumberInputDots(pUnit)} \u00d7 ${m.rooms} phòng \u00d7 ${m.nights} đêm`
            : `${m.rooms} phòng \u00d7 ${m.nights} đêm`;
        }
      }
    }
    return fin;
  }

  function renderConflictBannerOnly() {
    const slot = liveRefs.conflictSlot;
    if (!slot) return;
    slot.innerHTML = '';
    if (!conflictState) return;
    const banner = doc.createElement('div');
    banner.className = 'tt-m01-conflict-banner';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('data-conflict-banner', conflictState.code);

    const msgEl = doc.createElement('div');
    msgEl.textContent = conflictState.message;
    banner.appendChild(msgEl);

    const actRow = doc.createElement('div');
    actRow.className = 'tt-m01-conflict-actions';

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'tt-m01-outline-btn';
    copyBtn.setAttribute('data-action', 'copy-unsaved-draft');
    copyBtn.textContent = 'Sao chép nội dung vừa nhập';
    copyBtn.addEventListener('click', async () => {
      const ok = await copyTextSafe(doc, buildCopyableDraftText(state, vatDraft));
      onToast(ok ? 'Đã sao chép toàn bộ nội dung vừa nhập.' : 'Không thể tự sao chép — vui lòng bôi đen và copy trực tiếp.', ok ? 'success' : 'warn');
    });

    const reloadBtn = doc.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'tt-m01-outline-btn';
    reloadBtn.setAttribute('data-action', 'reload-latest');
    reloadBtn.textContent = 'Tải lại bản mới nhất';
    reloadBtn.addEventListener('click', async () => {
      if (hasOrderCode() && typeof client.getOrderDetail === 'function') {
        try {
          const res = await client.getOrderDetail(state.order.orderCode);
          if (destroyed) return;
          conflictState = null;
          state.order = { ...(res?.order || res?.data?.order || state.order) };
          if (Array.isArray(res?.items)) {
            state.items = normalizeInitialItems(state.order, res.items, ctvRequest);
          }
          if (res?.vatRequest || res?.order?.vatRequest) {
            const vr = res.vatRequest || res.order.vatRequest;
            vatDraft.status = String(vr.status || '').toLowerCase();
            vatDraft.lockVersion = Math.max(0, Math.floor(Number(vr.lockVersion) || 0));
          }
          dirty = false;
          render();
          onToast('Đã tải lại bản mới nhất của đơn hàng.', 'info');
        } catch (e) {
          onToast(e?.message || 'Không thể tải lại bản mới nhất.', 'error');
        }
      } else {
        conflictState = null;
        render();
      }
    });

    actRow.append(copyBtn, reloadBtn);
    banner.appendChild(actRow);
    slot.appendChild(banner);
  }

  function applyConflictState(err) {
    const code = extractConflictErrorCode(err);
    if (!code) return false;
    const isVatConflict = code === 'VAT_LOCKED_PROCESSING' || code === 'VAT_STALE_VERSION';
    conflictState = {
      code,
      scope: isVatConflict ? 'vat' : 'order',
      message: err?.message || (
        code === 'ORDER_LOCKED'
          ? 'Đơn hàng vừa bị khóa sổ (409 ORDER_LOCKED). Nội dung bạn nhập vẫn được giữ nguyên ở chế độ chỉ đọc.'
          : (code === 'VAT_STALE_VERSION'
            ? 'Yêu cầu VAT vừa được người khác cập nhật (409 VAT_STALE_VERSION). Nội dung bạn nhập vẫn được giữ nguyên ở chế độ chỉ đọc.'
            : 'Kế toán thuế đã tiếp nhận xử lý VAT (409 VAT_LOCKED_PROCESSING). Nội dung bạn nhập vẫn được giữ nguyên ở chế độ chỉ đọc.')
      )
    };
    // Lock inputs in place WITHOUT clearing values or resetting the form!
    const targets = isVatConflict ? liveRefs.allVatInputs : liveRefs.allOrderInputs;
    for (const inp of targets) {
      if (inp) inp.readOnly = true;
    }
    if (!isVatConflict) {
      state.order.isLocked = true;
      for (const sb of liveRefs.saveButtons) {
        if (sb) sb.disabled = true;
      }
    } else if (code === 'VAT_LOCKED_PROCESSING') {
      vatDraft.status = 'processing';
    }
    renderConflictBannerOnly();
    onToast(conflictState.message, 'warn');
    return true;
  }

  async function handleSaveOrder() {
    if (saving || isLockedConflict()) return;
    if (state.order.isLocked === true && mode !== 'create_from_ctv_request') {
      applyConflictState({ status: 409, code: 'ORDER_LOCKED' });
      return;
    }
    saving = true;
    for (const sb of liveRefs.saveButtons) {
      if (sb) sb.disabled = true;
    }

    const fin = computeInlineOrderFinance(state.order, state.items);
    const orderDraftPayload = {
      ...state.order,
      totalReceivable: fin.totalReceivable,
      accountingNote: String(state.order.accountingNote || ''),
      items: state.items.map((it) => ({
        ...it,
        nights: Math.max(1, Number(it.nights) || diffNights(it.checkIn, it.checkOut) || 1),
        roomsCount: Math.max(1, Number(it.roomsCount) || 1)
      }))
    };

    try {
      if (mode === 'create_from_ctv_request' && !hasOrderCode()) {
        const reqId = String(ctvRequest?.requestId || ctvRequest?.id || ctvRequest?.shortCode || ctvRequest?.requestCode || '').trim();
        const saveFn = typeof client.saveBookingFromCtvRequest === 'function'
          ? () => client.saveBookingFromCtvRequest(reqId, orderDraftPayload)
          : (typeof client.convertCtvRequest === 'function'
            ? () => client.convertCtvRequest(reqId, { orderDraft: orderDraftPayload })
            : null);
        if (!saveFn) throw new Error('OpsClient chưa hỗ trợ saveBookingFromCtvRequest.');
        const res = await saveFn();
        if (destroyed) return;
        const createdCode = String(res?.orderCode || res?.linkedOrderCode || res?.order?.orderCode || '').trim().toUpperCase();
        if (createdCode) {
          state.order = { ...state.order, ...(res?.order || {}), orderCode: createdCode };
          if (Array.isArray(res?.items) && res.items.length > 0) {
            state.items = normalizeInitialItems(state.order, res.items, ctvRequest);
          }
          mode = 'edit_existing';
          dirty = false;
          dirtyServiceIds.clear();
          onToast(`Đã lưu đơn thành công và cấp mã ${createdCode}. Bạn có thể bấm Gửi NCC hoặc Gửi khách.`, 'success');
          render();
          onSaved({ ...res, orderCode: createdCode, order: state.order, items: state.items });
        }
      } else {
        const code = state.order.orderCode;
        const custDraft = initCustomerDraftFromOrderM02(state.order);
        const headerPatch = {
          ...buildCustomerHeaderPatchM02(custDraft),
          totalReceivable: fin.totalReceivable
        };
        const canEditBranchOrSales = Boolean(actor.isSuperAdmin || (actor.isManager && !isCeoRoleClient(actor)));
        if (canEditBranchOrSales && state.order.branch !== undefined) {
          headerPatch.branch = state.order.branch || '';
        }
        if (canActorEditAccountingNote(actor, state.order)) {
          headerPatch.accountingNote = String(state.order.accountingNote || '');
        }
        if (typeof client.updateOrderHeader === 'function') {
          await client.updateOrderHeader(code, headerPatch);
        }
        const saveItemFn = typeof client.upsertOrderItem === 'function'
          ? (oc, it) => client.upsertOrderItem(oc, it)
          : (typeof client.updateOrderItem === 'function' ? (oc, it) => client.updateOrderItem(oc, it) : null);
        if (saveItemFn) {
          const itemsToSave = dirtyServiceIds.size > 0
            ? orderDraftPayload.items.filter((it) => dirtyServiceIds.has(it.itemId))
            : orderDraftPayload.items;
          for (const it of itemsToSave) {
            await saveItemFn(code, it);
          }
        }
        if (destroyed) return;
        dirty = false;
        dirtyServiceIds.clear();
        onToast(`Đã lưu thay đổi đơn ${code}.`, 'success');
        render();
        onSaved({ ok: true, orderCode: code, order: state.order, items: state.items });
      }
    } catch (err) {
      if (destroyed) return;
      if (!applyConflictState(err)) {
        onToast(err?.message || 'Không thể lưu thay đổi đơn hàng.', 'error');
      }
    } finally {
      saving = false;
      if (!destroyed && !isLockedConflict()) {
        for (const sb of liveRefs.saveButtons) {
          if (sb) sb.disabled = false;
        }
      }
    }
  }

  async function runInlineEditorMstLookup({ silentEmpty = false } = {}) {
    if (isVatLockedByStatus() || vatDraft.mstLookupBusy) return;
    const rawMst = String(vatDraft.taxCode || '').trim();
    if (!rawMst) {
      if (!silentEmpty) {
        vatDraft.mstLookupState = 'failed';
        vatDraft.mstLookupMessage = 'Vui lòng nhập Mã số thuế trước khi tra cứu.';
        render();
      }
      return;
    }
    vatDraft.mstLookupBusy = true;
    vatDraft.mstLookupState = 'loading';
    vatDraft.mstLookupMessage = 'Đang tra cứu thông tin doanh nghiệp từ MST...';
    render();
    const res = await performVatMstLookup({ client, taxCode: rawMst });
    if (destroyed) return;
    vatDraft.mstLookupBusy = false;
    vatDraft.mstLookupState = res.state || (res.found ? 'found' : 'not_found');
    vatDraft.mstLookupMessage = res.message || '';
    if (res.taxCode) vatDraft.taxCode = res.taxCode;
    vatDraft.lastLookedUpMst = res.taxCode || rawMst;
    if (res.found) {
      if (res.companyName) vatDraft.companyName = res.companyName;
      if (res.companyAddress) vatDraft.companyAddress = res.companyAddress;
    }
    render();
  }

  async function handleSubmitInlineVat() {
    if (!hasOrderCode() || isVatLockedByStatus()) return;
    const buyerType = normalizeVatBuyerType(vatDraft.buyerType);
    const cleanName = String(vatDraft.companyName || '').trim();
    const cleanTax = String(vatDraft.taxCode || '').trim();
    if (buyerType === VAT_BUYER_TYPES.INDIVIDUAL) {
      if (!cleanName) {
        onToast('Vui lòng nhập Tên người mua trước khi gửi yêu cầu VAT.', 'warn');
        return;
      }
    } else if (!cleanTax || !cleanName) {
      onToast('Vui lòng nhập đầy đủ MST và Tên đơn vị trước khi gửi yêu cầu VAT.', 'warn');
      return;
    }
    const reqFn = typeof client.requestVatInvoice === 'function'
      ? (p) => client.requestVatInvoice(p)
      : (typeof client.upsertVatRequest === 'function'
        ? (p) => client.upsertVatRequest(p)
        : (typeof client.requestInvoice === 'function' ? (p) => client.requestInvoice(p) : null));
    if (!reqFn) {
      onToast('OpsClient chưa hỗ trợ gửi yêu cầu VAT.', 'warn');
      return;
    }
    try {
      const existingReqId = String(vatDraft.requestId || state.order.invoiceRequestId || '').trim();
      const res = await reqFn({
        orderCode: state.order.orderCode,
        ...(existingReqId ? { requestId: existingReqId, reqId: existingReqId } : {}),
        buyerType,
        taxCode: cleanTax,
        buyerName: cleanName,
        companyName: cleanName,
        companyAddress: vatDraft.companyAddress.trim(),
        buyerEmail: vatDraft.buyerEmail.trim(),
        note: vatDraft.note.trim(),
        expectedLockVersion: vatDraft.lockVersion
      });
      if (destroyed) return;
      const savedReq = res?.request || res?.invoiceRequest || {};
      const resolvedReqId = String(savedReq.requestId || savedReq.reqId || existingReqId).trim();
      if (resolvedReqId) {
        vatDraft.requestId = resolvedReqId;
        state.order.invoiceRequestId = resolvedReqId;
      }
      vatDraft.status = String(savedReq.status || 'pending').toLowerCase();
      vatDraft.lockVersion = Math.max(0, Math.floor(Number(savedReq.lockVersion ?? (vatDraft.lockVersion + 1)) || 0));
      state.order.invoiceStatus = vatDraft.status;
      state.order.vatStatus = vatDraft.status;
      conflictState = null;
      onToast('Đã gửi yêu cầu xuất hóa đơn VAT.', 'success');
      render();
    } catch (err) {
      if (destroyed) return;
      if (!applyConflictState(err)) {
        onToast(err?.message || 'Không thể gửi yêu cầu VAT.', 'error');
      }
    }
  }

  async function handleProposeDueDate() {
    if (!hasOrderCode() || !payProposalDraft.dueDate) {
      onToast('Vui lòng chọn ngày đề xuất hạn thanh toán NCC.', 'warn');
      return;
    }
    try {
      if (typeof client.proposePaymentDueDate === 'function') {
        await client.proposePaymentDueDate(state.order.orderCode, {
          proposedPaymentDueDate: payProposalDraft.dueDate,
          note: payProposalDraft.note
        });
      } else if (typeof client._request === 'function') {
        await client._request('/api/ops-orders', {
          method: 'POST',
          body: {
            action: 'propose_payment_due_date',
            orderCode: state.order.orderCode,
            proposedPaymentDueDate: payProposalDraft.dueDate,
            note: payProposalDraft.note
          }
        });
      }
      if (destroyed) return;
      state.order.proposedPaymentDueDate = payProposalDraft.dueDate;
      state.order.proposedPaymentDueNote = payProposalDraft.note;
      onToast(`Đã gửi đề xuất hạn thanh toán NCC (${formatDateVi(payProposalDraft.dueDate)}).`, 'success');
      render();
    } catch (err) {
      if (destroyed) return;
      if (!applyConflictState(err)) {
        onToast(err?.message || 'Không thể gửi đề xuất hạn thanh toán.', 'error');
      }
    }
  }

  function render() {
    if (destroyed || !hostEl) return;
    ensureInlineEditorStyles(doc);
    hostEl.innerHTML = '';
    liveRefs.itemSubtotalById.clear();
    liveRefs.itemFormulaById.clear();
    liveRefs.allOrderInputs = [];
    liveRefs.allVatInputs = [];
    liveRefs.saveButtons = [];

    const orderHasCode = hasOrderCode();
    const isPreSaveCreate = mode === 'create_from_ctv_request' && !orderHasCode;
    const isTaxAcc = isTaxAccountantRoleClient(actor);
    const isOrderReadOnly = Boolean(
      isTaxAcc
      || state.order.isLocked === true
      || isLockedConflict()
      || actor.isPersonaReadOnly === true
      || isPaymentAccountantRestrictedOnOrder(actor, state.order)
    );
    const showNet = !isTaxAcc && canActorViewNetAndProfit(actor, state.order);
    const showActualPaid = !isTaxAcc && canActorSeeActualPaid(actor);
    const canRequestVat = canActorRequestVat(actor, state.order);
    const canEditNote = !isTaxAcc && canActorEditAccountingNote(actor, state.order) && !isLockedConflict();
    const fin = computeInlineOrderFinance(state.order, state.items);

    const root = doc.createElement('div');
    root.className = `tt-m01-ed${isMobile ? ' is-mobile' : ' is-desktop'}`;
    root.setAttribute('data-ops-inline-editor', mode);
    root.setAttribute('data-editor-layout', isMobile ? 'mobile' : 'desktop');
    root.setAttribute('data-order-code', state.order.orderCode || '');

    // Conflict banner slot
    const conflictSlot = doc.createElement('div');
    conflictSlot.setAttribute('data-conflict-slot', 'true');
    liveRefs.conflictSlot = conflictSlot;
    root.appendChild(conflictSlot);
    renderConflictBannerOnly();

    // Sub-header: Back + OrderCode (never replaced by hotel name) + Copy + Status pill (Desktop only) + Booking Date
    const subhead = doc.createElement('div');
    subhead.className = 'tt-m01-subhead';
    const shLeft = doc.createElement('div');
    shLeft.className = 'tt-m01-subhead-left';

    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'tt-m01-outline-btn';
    backBtn.setAttribute('data-action', 'inline-back');
    backBtn.setAttribute('aria-label', 'Quay lại');
    backBtn.appendChild(createIconSvg(doc, 'back', 14));
    backBtn.addEventListener('click', () => onCancel());
    shLeft.appendChild(backBtn);

    const codeEl = doc.createElement('span');
    codeEl.className = 'tt-m01-code';
    codeEl.setAttribute('data-m01-order-code', state.order.orderCode || 'PENDING_SAVE');
    codeEl.textContent = orderHasCode ? state.order.orderCode : 'Đơn nháp (Chờ bấm Lưu cấp TIMESBK)';
    shLeft.appendChild(codeEl);

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'tt-m01-edit-btn';
    copyBtn.setAttribute('data-action', 'copy-order-code');
    copyBtn.setAttribute('aria-label', 'Sao chép mã đơn');
    copyBtn.disabled = !orderHasCode;
    copyBtn.appendChild(createIconSvg(doc, 'copy', 14));
    copyBtn.addEventListener('click', async () => {
      if (!orderHasCode) return;
      await copyTextSafe(doc, state.order.orderCode);
      onToast(`Đã sao chép mã đơn ${state.order.orderCode}.`, 'success');
    });
    shLeft.appendChild(copyBtn);

    const statusText = ORDER_STATUS_LABELS_VI[String(state.order.status || 'unpaid').toLowerCase()] || 'Chưa thanh toán';
    if (!isMobile) {
      const pill = doc.createElement('span');
      pill.className = 'tt-m01-status-pill';
      pill.setAttribute('data-m01-status-pill', 'desktop');
      pill.textContent = statusText;
      shLeft.appendChild(pill);
    }

    const shRight = doc.createElement('span');
    shRight.className = 'tt-m01-date';
    shRight.setAttribute('data-m01-order-datetime', 'true');
    shRight.setAttribute('data-booking-date-immutable', 'true');
    shRight.textContent = `Ngày đặt: ${formatOrderBookingDateTimeDisplayM01(state.order)}`;
    subhead.append(shLeft, shRight);
    root.appendChild(subhead);

    if (isPreSaveCreate) {
      const preSaveHint = doc.createElement('div');
      preSaveHint.className = 'ops-alert ops-alert-blue';
      preSaveHint.setAttribute('data-ctv-presave-hint', 'true');
      preSaveHint.textContent = 'Chưa cấp mã đơn TIMESBK: các nút Gửi NCC, Gửi khách, Tạo QR và Yêu cầu VAT sẽ tự động mở khóa ngay sau khi bấm Lưu đơn (hệ thống không tự gửi email).';
      root.appendChild(preSaveHint);
    }

    // 2-Column Main Grid (Desktop 68/32, Mobile 1 column)
    const grid = doc.createElement('div');
    grid.className = 'tt-m01-grid';
    const colLeft = doc.createElement('div');
    colLeft.className = 'tt-m01-col-left';
    const colRight = doc.createElement('div');
    colRight.className = 'tt-m01-col-right';

    // === BLOCK 1: KHÁCH HÀNG ===
    const custCard = doc.createElement('section');
    custCard.className = 'tt-m01-card';
    custCard.setAttribute('data-m01-block', 'customer');

    const custHead = doc.createElement('div');
    custHead.className = 'tt-m01-card-head';
    const custTitle = doc.createElement('h3');
    custTitle.className = 'tt-m01-card-title';
    custTitle.append(createIconSvg(doc, 'user', 15), doc.createTextNode('Khách hàng'));
    custHead.appendChild(custTitle);
    custCard.appendChild(custHead);

    const custBody = doc.createElement('div');
    custBody.className = 'tt-m01-card-body';

    if (!isOrderReadOnly) {
      const edCustDraft = initCustomerDraftFromOrderM02(state.order);

      // 1/5: Tên đơn hàng + nút xóa nhanh
      const orderNameRow = doc.createElement('div');
      orderNameRow.className = 'tt-m01-field';
      const orderNameLbl = doc.createElement('span');
      orderNameLbl.className = 'tt-m01-lbl';
      orderNameLbl.textContent = 'Tên đơn hàng';
      const orderNameInpWrap = doc.createElement('div');
      orderNameInpWrap.style.cssText = 'display:flex;gap:6px;align-items:center';
      const orderNameInp = doc.createElement('input');
      orderNameInp.type = 'text';
      orderNameInp.className = 'tt-m01-input';
      orderNameInp.setAttribute('data-field', 'orderName');
      orderNameInp.setAttribute('data-customer-field', 'orderName');
      orderNameInp.setAttribute('data-customer-inline-field', 'orderName');
      orderNameInp.placeholder = 'Nhập tên đơn hàng (tùy chọn)';
      orderNameInp.value = String(edCustDraft.orderName || '');
      orderNameInp.readOnly = isOrderReadOnly;
      orderNameInp.addEventListener('input', () => {
        edCustDraft.orderName = orderNameInp.value;
        edCustDraft.orderNameLocked = true;
        state.order.orderName = orderNameInp.value;
        state.order.orderNameLocked = true;
        dirty = true;
      });
      const clearNameBtn = doc.createElement('button');
      clearNameBtn.type = 'button';
      clearNameBtn.className = 'tt-m01-outline-btn';
      clearNameBtn.setAttribute('data-action', 'clear-order-name');
      clearNameBtn.setAttribute('aria-label', 'Xóa tên đơn hàng');
      clearNameBtn.textContent = '\u00d7';
      clearNameBtn.addEventListener('click', () => {
        orderNameInp.value = '';
        edCustDraft.orderName = '';
        edCustDraft.orderNameLocked = true;
        state.order.orderName = '';
        state.order.orderNameLocked = true;
        dirty = true;
        orderNameInp.focus();
      });
      orderNameInpWrap.append(orderNameInp, clearNameBtn);
      orderNameRow.append(orderNameLbl, orderNameInpWrap);
      liveRefs.allOrderInputs.push(orderNameInp);
      custBody.appendChild(orderNameRow);

      const pickerHandle = mountScopedCustomerPickerM02(doc, client, edCustDraft, {
        readOnly: isOrderReadOnly,
        fieldAttr: 'data-customer-field',
        inputClass: 'tt-m01-input',
        selectClass: 'tt-m01-input',
        isDestroyed: () => destroyed,
        onChange: () => {
          const patchNow = buildCustomerHeaderPatchM02(edCustDraft);
          Object.assign(state.order, patchNow);
          dirty = true;
        }
      });
      liveRefs.allOrderInputs.push(
        pickerHandle.retailInput,
        pickerHandle.partnerInput,
        pickerHandle.guestNameInput,
        pickerHandle.guestPhoneInput
      );
      custBody.appendChild(pickerHandle.el);

      const canEditBranchOrSales = Boolean(actor.isSuperAdmin || (actor.isManager && !isCeoRoleClient(actor)));
      if (canEditBranchOrSales) {
        const branchRow = doc.createElement('div');
        branchRow.className = 'tt-m01-field';
        const branchLbl = doc.createElement('span');
        branchLbl.className = 'tt-m01-lbl';
        branchLbl.textContent = 'Văn phòng';
        const branchInp = doc.createElement('input');
        branchInp.type = 'text';
        branchInp.className = 'tt-m01-input';
        branchInp.setAttribute('data-customer-field', 'branch');
        branchInp.value = String(state.order.branch || '');
        branchInp.readOnly = isOrderReadOnly;
        branchInp.addEventListener('input', () => {
          state.order.branch = branchInp.value;
          dirty = true;
        });
        liveRefs.allOrderInputs.push(branchInp);
        branchRow.append(branchLbl, branchInp);
        custBody.appendChild(branchRow);
      }
    } else {
      const custGrid = doc.createElement('div');
      custGrid.className = 'tt-m01-cust-grid';
      const custTypeDisp = formatCustomerTypeLabelM02(
        state.order.customerType,
        Boolean(state.order.ctvName || state.order.ctvId || state.order.ctvUid || state.order.partnerCustomerId)
      );
      const cleanCtvName = sanitizeCustomerDisplayTextM02(state.order.ctvName, '');
      const custTypeFull = (normalizeCustomerModeM02(state.order.customerType, Boolean(cleanCtvName)) === 'CTV_AGENCY' && cleanCtvName)
        ? `${custTypeDisp} · ${cleanCtvName}`
        : custTypeDisp;
      const custFields = [
        { key: 'guestRepName', label: 'Tên khách', value: sanitizeCustomerDisplayTextM02(state.order.guestRepName, '—') },
        { key: 'guestPhone', label: 'Điện thoại', value: state.order.guestPhone || state.order.ctvPhone || '—' },
        { key: 'customerType', label: 'Loại khách', value: custTypeFull },
        { key: 'branch', label: 'Văn phòng', value: state.order.branch || '—' }
      ];
      if (canActorViewSalesAssignee(actor)) {
        custFields.push({ key: 'salesName', label: 'Nhân viên phụ trách', value: state.order.salesName || state.order.salesEmail || '—' });
      }
      for (const cf of custFields) {
        const f = doc.createElement('div');
        f.className = 'tt-m01-field';
        const l = doc.createElement('span');
        l.className = 'tt-m01-lbl';
        l.textContent = cf.label;
        const v = doc.createElement('span');
        v.className = 'tt-m01-val';
        v.textContent = cf.value;
        f.append(l, v);
        custGrid.appendChild(f);
      }
      custBody.appendChild(custGrid);
    }
    custCard.appendChild(custBody);
    colLeft.appendChild(custCard);

    // === BLOCK 2..N: SERVICE CARDS ===
    state.items.forEach((it, idx) => {
      const isTicket = isTicketServiceItem(it, state.order);
      const ticketQty = isTicket ? resolveTicketItemQty(it) : 0;
      const isDirectEdit = !isOrderReadOnly;
      const svcCard = doc.createElement('section');
      svcCard.className = 'tt-m01-card';
      svcCard.setAttribute('data-m01-service-card', it.itemId);
      svcCard.setAttribute('data-service-type', isTicket ? 'ticket' : String(it.serviceType || 'hotel'));
      svcCard.setAttribute('data-inline-editing', isDirectEdit ? 'true' : 'false');

      const sHead = doc.createElement('div');
      sHead.className = 'tt-m01-card-head is-mint';
      const sHeadLeft = doc.createElement('div');
      const eyebrow = doc.createElement('div');
      eyebrow.className = 'tt-m01-lbl';
      eyebrow.textContent = `${String(idx + 1).padStart(2, '0')} / ${isTicket ? 'VÉ VUI CHƠI' : (String(it.serviceType || 'hotel').toUpperCase() === 'HOTEL' ? 'KHÁCH SẠN' : 'DỊCH VỤ')}`;
      sHeadLeft.appendChild(eyebrow);

      if (isDirectEdit) {
        const nameInp = doc.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'tt-m01-input';
        nameInp.setAttribute('data-service-field', 'supplierName');
        nameInp.setAttribute('data-item-id', it.itemId);
        nameInp.setAttribute('data-service-hotel-name', it.itemId);
        nameInp.value = it.supplierName || '';
        nameInp.addEventListener('input', () => {
          it.supplierName = nameInp.value;
          dirty = true;
          dirtyServiceIds.add(it.itemId);
        });
        liveRefs.allOrderInputs.push(nameInp);
        sHeadLeft.appendChild(nameInp);
      } else {
        const svcName = doc.createElement('div');
        svcName.className = 'tt-m01-svc-name';
        svcName.setAttribute('data-service-hotel-name', it.itemId);
        svcName.textContent = it.supplierName || 'Dịch vụ';
        sHeadLeft.appendChild(svcName);
      }
      sHead.appendChild(sHeadLeft);
      svcCard.appendChild(sHead);

      const sBody = doc.createElement('div');
      sBody.className = 'tt-m01-card-body';

      // Row 1: Nhận phòng | Trả phòng · N đêm | Số khách | CODE (always directly editable when unlocked)
      const r1 = doc.createElement('div');
      r1.className = 'tt-m01-svc-r1';

      const mkSvcCell = (labelText, valueText, fieldKey, inputType = 'text', unitSuffix = '') => {
        const box = doc.createElement('div');
        box.className = 'tt-m01-field';
        const l = doc.createElement('span');
        l.className = 'tt-m01-lbl';
        l.textContent = labelText;
        box.appendChild(l);
        if (isDirectEdit && fieldKey) {
          const inp = doc.createElement('input');
          inp.type = inputType;
          inp.className = 'tt-m01-input';
          inp.setAttribute('data-service-field', fieldKey);
          inp.setAttribute('data-item-id', it.itemId);
          inp.value = String(it[fieldKey] ?? '');
          inp.addEventListener('input', () => {
            it[fieldKey] = inputType === 'number' ? Math.max(1, Number(inp.value) || 1) : inp.value;
            if (isTicket && (fieldKey === 'quantity' || fieldKey === 'ticketCount' || fieldKey === 'roomsCount')) {
              const qVal = Math.max(1, Number(inp.value) || 1);
              it.quantity = qVal;
              it.ticketCount = qVal;
              it.roomsCount = qVal;
            }
            if (fieldKey === 'checkIn' || fieldKey === 'checkOut') {
              it.nights = diffNights(it.checkIn, it.checkOut);
            }
            dirty = true;
            dirtyServiceIds.add(it.itemId);
            updateLiveFinanceDom();
          });
          liveRefs.allOrderInputs.push(inp);
          if (unitSuffix) {
            const rowWrap = doc.createElement('div');
            rowWrap.style.cssText = 'display:flex;align-items:center;gap:6px';
            const uEl = doc.createElement('span');
            uEl.className = 'tt-m01-lbl';
            uEl.textContent = unitSuffix;
            rowWrap.append(inp, uEl);
            box.appendChild(rowWrap);
          } else {
            box.appendChild(inp);
          }
        } else {
          const v = doc.createElement('span');
          v.className = 'tt-m01-val';
          v.textContent = valueText || '—';
          box.appendChild(v);
        }
        return box;
      };

      const nightsCount = isTicket ? 1 : Math.max(1, Number(it.nights) || diffNights(it.checkIn, it.checkOut) || 1);
      if (isTicket) {
        r1.append(
          mkSvcCell('Ngày sử dụng', formatDateVi(it.serviceDate || it.checkIn) || '—', 'serviceDate', 'date'),
          mkSvcCell('Số lượng vé', `${ticketQty} vé`, 'quantity', 'number', 'vé'),
          mkSvcCell('Số khách', it.paxSummary || `${ticketQty} vé`, 'paxSummary', 'text')
        );
      } else {
        r1.append(
          mkSvcCell('Nhận phòng', formatDateVi(it.checkIn) || '—', 'checkIn', 'date'),
          mkSvcCell(`Trả phòng · ${nightsCount} đêm`, formatDateVi(it.checkOut) || '—', 'checkOut', 'date'),
          mkSvcCell('Số khách', it.paxSummary || '2 người lớn', 'paxSummary', 'text')
        );
      }

      // CODE inline input (60 FPS local state update, no re-render)
      const codeBox = doc.createElement('div');
      codeBox.className = 'tt-m01-field';
      const codeLbl = doc.createElement('span');
      codeLbl.className = 'tt-m01-lbl';
      codeLbl.textContent = 'CODE';
      const codeInp = doc.createElement('input');
      codeInp.type = 'text';
      codeInp.className = 'tt-m01-input is-warm';
      codeInp.placeholder = 'Nhập CODE';
      codeInp.setAttribute('data-inline-field', 'supplierCodeRef');
      codeInp.setAttribute('data-item-id', it.itemId);
      codeInp.value = String(it.supplierCodeRef || '');
      codeInp.readOnly = isOrderReadOnly;
      codeInp.addEventListener('input', () => {
        it.supplierCodeRef = codeInp.value.trim();
        dirty = true;
        dirtyServiceIds.add(it.itemId);
      });
      liveRefs.allOrderInputs.push(codeInp);
      codeBox.append(codeLbl, codeInp);
      r1.appendChild(codeBox);
      sBody.appendChild(r1);

      // Row 2: Hotel (Hạng phòng | Phòng | Giường | Giá bán / đêm | NET / đêm) vs Ticket (Loại vé | Số vé | Giá bán / vé | NET / vé)
      const r2 = doc.createElement('div');
      r2.className = 'tt-m01-svc-r2';
      if (isTicket) {
        const qtyCell = mkSvcCell('Số vé', `${ticketQty} vé`, 'quantity', 'number', 'vé');
        qtyCell.setAttribute('data-ticket-qty-cell', 'true');
        r2.append(
          mkSvcCell('Loại vé', it.roomTypeName || it.ticketName || it.productName || '—', 'roomTypeName', 'text'),
          qtyCell
        );
      } else {
        r2.append(
          mkSvcCell('Hạng phòng', it.roomTypeName || '—', 'roomTypeName', 'text'),
          mkSvcCell('Phòng', String(it.roomsCount || 1), 'roomsCount', 'number'),
          mkSvcCell('Giường', it.bedType || 'Double', 'bedType', 'text')
        );
      }

      // Giá bán / đêm (hoặc / vé) (60 FPS local DOM update only!)
      const sellBox = doc.createElement('div');
      sellBox.className = 'tt-m01-field';
      const sellLbl = doc.createElement('span');
      sellLbl.className = 'tt-m01-lbl';
      sellLbl.textContent = isTicket ? 'Giá bán / vé' : 'Giá bán / đêm';
      const sellInp = doc.createElement('input');
      sellInp.type = 'text';
      sellInp.inputMode = 'numeric';
      sellInp.className = 'tt-m01-input';
      sellInp.placeholder = 'Nhập giá bán';
      sellInp.setAttribute('data-inline-field', 'sellPricePerNight');
      sellInp.setAttribute('data-item-id', it.itemId);
      sellInp.value = it.sellPricePerNight !== null && it.sellPricePerNight !== undefined
        ? formatNumberInputDots(it.sellPricePerNight)
        : '';
      sellInp.readOnly = isOrderReadOnly;
      sellInp.addEventListener('input', () => {
        it.sellPricePerNight = parseNullableNonNegativeInt(sellInp.value);
        dirty = true;
        dirtyServiceIds.add(it.itemId);
        updateLiveFinanceDom();
      });
      liveRefs.allOrderInputs.push(sellInp);
      sellBox.append(sellLbl, sellInp);
      r2.appendChild(sellBox);

      // NET / đêm (hoặc / vé) (60 FPS local DOM update only; hidden when !showNet or isTaxAcc)
      if (showNet) {
        const netBox = doc.createElement('div');
        netBox.className = 'tt-m01-field';
        const netLbl = doc.createElement('span');
        netLbl.className = 'tt-m01-lbl';
        netLbl.textContent = isTicket ? 'NET / vé' : 'NET / đêm';
        const netInp = doc.createElement('input');
        netInp.type = 'text';
        netInp.inputMode = 'numeric';
        netInp.className = 'tt-m01-input is-warm';
        netInp.placeholder = 'Nhập NET';
        netInp.setAttribute('data-inline-field', 'netPricePerNight');
        netInp.setAttribute('data-item-id', it.itemId);
        const initNetVal = it.netPricePerNight !== undefined ? it.netPricePerNight : it.netAmount;
        netInp.value = !isMissingNetValue(initNetVal, it.netStatus) ? formatNumberInputDots(initNetVal) : '';
        netInp.readOnly = isOrderReadOnly;
        netInp.addEventListener('input', () => {
          const parsed = parseNullableNonNegativeInt(netInp.value);
          it.netPricePerNight = parsed;
          const mult = isTicket ? resolveTicketItemQty(it) : ((Math.max(1, Number(it.roomsCount) || 1)) * (Math.max(1, Number(it.nights) || 1)));
          it.netAmount = parsed === null ? null : Math.round(parsed * mult);
          it.netStatus = parsed === null ? 'missing' : 'entered';
          dirty = true;
          dirtyServiceIds.add(it.itemId);
          updateLiveFinanceDom();
        });
        liveRefs.allOrderInputs.push(netInp);
        netBox.append(netLbl, netInp);
        r2.appendChild(netBox);
      }

      sBody.appendChild(r2);

      // Service subtotal bar
      const subBar = doc.createElement('div');
      subBar.className = 'tt-m01-subtotal';
      const fmEl = doc.createElement('span');
      const subValEl = doc.createElement('strong');
      liveRefs.itemFormulaById.set(it.itemId, fmEl);
      liveRefs.itemSubtotalById.set(it.itemId, subValEl);
      subBar.append(fmEl, subValEl);
      sBody.appendChild(subBar);

      // Service footer actions (+ Thêm hạng phòng, + Phụ thu | Gửi NCC, Gửi khách)
      const svcFoot = doc.createElement('div');
      svcFoot.className = 'tt-m01-svc-foot';
      const sfLeft = doc.createElement('div');
      sfLeft.className = 'tt-m01-svc-foot-left';

      if (!isOrderReadOnly) {
        if (!isTicket) {
          const addRoomBtn = doc.createElement('button');
          addRoomBtn.type = 'button';
          addRoomBtn.className = 'tt-m01-link-btn';
          addRoomBtn.setAttribute('data-action', 'add-room-line');
          addRoomBtn.setAttribute('data-item-id', it.itemId);
          addRoomBtn.textContent = '+ Thêm hạng phòng';
          addRoomBtn.addEventListener('click', () => {
            if (!Array.isArray(it.roomLines)) it.roomLines = [];
            it.roomLines.push({ roomName: 'Hạng phòng mới', qty: 1, nights: nightsCount, unitSell: null, unitNet: null, netStatus: 'missing' });
            dirty = true;
            dirtyServiceIds.add(it.itemId);
            updateLiveFinanceDom();
            onToast('Đã thêm hạng phòng mới.', 'info');
          });
          sfLeft.appendChild(addRoomBtn);
        }

        const addSurBtn = doc.createElement('button');
        addSurBtn.type = 'button';
        addSurBtn.className = 'tt-m01-link-btn';
        addSurBtn.setAttribute('data-action', 'add-surcharge');
        addSurBtn.setAttribute('data-item-id', it.itemId);
        addSurBtn.textContent = '+ Phụ thu';
        addSurBtn.addEventListener('click', () => {
          if (!Array.isArray(it.surcharges)) it.surcharges = [];
          it.surcharges.push({ label: 'Phụ thu mới', qty: 1, nights: 1, unitSell: null, unitNet: null, netStatus: 'missing' });
          dirty = true;
          dirtyServiceIds.add(it.itemId);
          updateLiveFinanceDom();
          onToast('Đã thêm dòng phụ thu.', 'info');
        });
        sfLeft.appendChild(addSurBtn);
      }

      const sfRight = doc.createElement('div');
      sfRight.className = 'tt-m01-svc-foot-right';

      if (!isTaxAcc) {
        const sendSupBtn = doc.createElement('button');
        sendSupBtn.type = 'button';
        sendSupBtn.className = 'tt-m01-outline-btn';
        sendSupBtn.setAttribute('data-action', 'send-supplier');
        sendSupBtn.setAttribute('data-requires-order-code', 'email_supplier');
        sendSupBtn.disabled = !orderHasCode;
        sendSupBtn.title = orderHasCode ? 'Gửi email đặt phòng cho NCC' : 'Lưu đơn để cấp mã TIMESBK trước khi Gửi NCC';
        sendSupBtn.append(createIconSvg(doc, 'mail', 14), doc.createTextNode('Gửi NCC'));
        sendSupBtn.addEventListener('click', () => {
          if (!orderHasCode) return;
          if (onSendSupplier) onSendSupplier({ orderCode: state.order.orderCode, item: it });
          else if (onActionNavigate) onActionNavigate('email_supplier', { orderCode: state.order.orderCode, itemId: it.itemId });
        });

        const sendCustBtn = doc.createElement('button');
        sendCustBtn.type = 'button';
        sendCustBtn.className = 'tt-m01-outline-btn';
        sendCustBtn.setAttribute('data-action', 'send-customer');
        sendCustBtn.setAttribute('data-requires-order-code', 'email_customer');
        sendCustBtn.disabled = !orderHasCode;
        sendCustBtn.title = orderHasCode ? 'Gửi email xác nhận cho khách' : 'Lưu đơn để cấp mã TIMESBK trước khi Gửi khách';
        sendCustBtn.append(createIconSvg(doc, 'send', 14), doc.createTextNode('Gửi khách'));
        sendCustBtn.addEventListener('click', () => {
          if (!orderHasCode) return;
          if (onSendCustomer) onSendCustomer({ orderCode: state.order.orderCode, item: it });
          else if (onActionNavigate) onActionNavigate('email_customer', { orderCode: state.order.orderCode, itemId: it.itemId });
        });

        sfRight.append(sendSupBtn, sendCustBtn);
      }
      svcFoot.append(sfLeft, sfRight);
      sBody.appendChild(svcFoot);
      svcCard.appendChild(sBody);
      colLeft.appendChild(svcCard);
    });

    // + Thêm dịch vụ button
    if (!isOrderReadOnly) {
      const addSvcBtn = doc.createElement('button');
      addSvcBtn.type = 'button';
      addSvcBtn.className = 'tt-m01-add-svc';
      addSvcBtn.setAttribute('data-action', 'add-service');
      addSvcBtn.textContent = '+ Thêm dịch vụ';
      addSvcBtn.addEventListener('click', () => {
        const nextIdx = state.items.length + 1;
        const newItemId = `item_${String(nextIdx).padStart(2, '0')}_${Date.now()}`;
        state.items.push({
          itemId: newItemId,
          serviceType: 'hotel',
          supplierName: 'Dịch vụ mới',
          checkIn: state.order.checkIn || '',
          checkOut: state.order.checkOut || '',
          nights: 1,
          roomsCount: 1,
          roomTypeName: '',
          bedType: 'Double',
          paxSummary: '2 người lớn',
          supplierCodeRef: '',
          sellPricePerNight: null,
          netPricePerNight: null,
          netAmount: null,
          netStatus: 'missing'
        });
        dirty = true;
        dirtyServiceIds.add(newItemId);
        render();
      });
      colLeft.appendChild(addSvcBtn);
    }

    // === BLOCK 3: GHI CHÚ CHO KẾ TOÁN (Nội bộ · Toàn đơn) ===
    const noteCard = doc.createElement('section');
    noteCard.className = 'tt-m01-card';
    noteCard.setAttribute('data-ops-accounting-note-card', 'true');
    const noteHead = doc.createElement('div');
    noteHead.className = 'tt-m01-card-head';
    const noteTitle = doc.createElement('h3');
    noteTitle.className = 'tt-m01-card-title';
    noteTitle.append(createIconSvg(doc, 'note', 14), doc.createTextNode('Ghi chú cho kế toán'));
    const noteTag = doc.createElement('span');
    noteTag.className = 'tt-m01-lbl';
    noteTag.textContent = 'Nội bộ · Toàn đơn';
    noteHead.append(noteTitle, noteTag);

    const noteBody = doc.createElement('div');
    noteBody.className = 'tt-m01-card-body';
    const noteTa = doc.createElement('textarea');
    noteTa.className = 'tt-m01-input';
    noteTa.rows = 3;
    noteTa.setAttribute('data-field', 'accountingNote');
    noteTa.placeholder = 'Nhập nội dung cần kế toán lưu ý...';
    noteTa.value = String(state.order.accountingNote || '');
    noteTa.readOnly = !canEditNote;
    noteTa.addEventListener('input', () => {
      if (!canEditNote) return;
      state.order.accountingNote = noteTa.value;
      dirty = true;
    });
    liveRefs.allOrderInputs.push(noteTa);
    noteBody.appendChild(noteTa);
    if (!canEditNote) {
      const roHint = doc.createElement('span');
      roHint.className = 'tt-m01-lbl';
      roHint.textContent = state.order.isLocked
        ? 'Đơn đã khóa: chỉ xem ghi chú cho kế toán.'
        : 'Chế độ chỉ xem (Kế toán trao đổi thêm qua Bình luận nội bộ, không ghi đè ghi chú của Sales).';
      noteBody.appendChild(roHint);
    }
    noteCard.append(noteHead, noteBody);
    colLeft.appendChild(noteCard);

    // === RIGHT COLUMN: CARD TÀI CHÍNH ===
    const finCard = doc.createElement('section');
    finCard.className = 'tt-m01-card';
    finCard.setAttribute('data-m01-finance-card', 'true');

    const finHead = doc.createElement('div');
    finHead.className = 'tt-m01-card-head';
    const finTitle = doc.createElement('h3');
    finTitle.className = 'tt-m01-card-title';
    finTitle.append(createIconSvg(doc, 'wallet', 15), doc.createTextNode('Tài chính'));
    finHead.appendChild(finTitle);
    if (isMobile) {
      const mobPill = doc.createElement('span');
      mobPill.className = 'tt-m01-status-pill';
      mobPill.setAttribute('data-m01-status-pill', 'mobile-finance-card');
      mobPill.textContent = statusText;
      finHead.appendChild(mobPill);
    }
    finCard.appendChild(finHead);

    const finBody = doc.createElement('div');
    finBody.className = 'tt-m01-card-body';

    const addFinRow = (key, label, valueText, valCls = 'is-val') => {
      const row = doc.createElement('div');
      row.className = 'tt-m01-fin-row';
      row.setAttribute('data-fin-row', key);
      const l = doc.createElement('span');
      l.textContent = label;
      const v = doc.createElement('span');
      v.className = valCls;
      v.setAttribute('data-fin-value', key);
      v.textContent = valueText;
      row.append(l, v);
      finBody.appendChild(row);
      return v;
    };

    // Row 1 & 2: Tổng phải thu (hoặc Tổng thu khách cho KT Thuế), Đã thu
    liveRefs.totalReceivableEl = addFinRow('total_receivable', isTaxAcc ? 'Tổng thu khách' : 'Tổng phải thu', formatVndDots(fin.totalReceivable));
    liveRefs.actualReceivedEl = addFinRow('actual_received', 'Đã thu', formatVndDots(fin.actualReceived));

    // Row 3: Còn phải thu + Tạo QR (Desktop ONLY inside card; Mobile puts it on sticky bottom bar without duplicating! Tax Accountant hides Tạo QR)
    if (!isMobile || isTaxAcc) {
      const remBox = doc.createElement('div');
      remBox.className = 'tt-m01-rem-box';
      remBox.setAttribute('data-fin-row', 'remaining_receivable');
      const remLeft = doc.createElement('div');
      const remLbl = doc.createElement('div');
      remLbl.className = 'tt-m01-lbl';
      remLbl.textContent = 'Còn phải thu';
      const remVal = doc.createElement('div');
      remVal.className = 'tt-m01-rem-val';
      remVal.setAttribute('data-fin-value', 'remaining_receivable');
      remVal.textContent = formatVndDots(fin.remainingReceivable);
      liveRefs.remainingReceivableEl = remVal;
      remLeft.append(remLbl, remVal);
      remBox.appendChild(remLeft);

      if (!isTaxAcc) {
        const qrBtn = doc.createElement('button');
        qrBtn.type = 'button';
        qrBtn.className = 'tt-m01-outline-btn';
        qrBtn.setAttribute('data-action', 'create-qr');
        qrBtn.setAttribute('data-requires-order-code', 'qr');
        qrBtn.disabled = !orderHasCode;
        qrBtn.title = orderHasCode ? 'Tạo QR thanh toán' : 'Lưu đơn để cấp mã TIMESBK trước khi Tạo QR';
        qrBtn.append(createIconSvg(doc, 'qr', 14), doc.createTextNode('Tạo QR'));
        qrBtn.addEventListener('click', () => {
          if (!orderHasCode) return;
          if (onCreateQr) onCreateQr(state.order);
          else if (onActionNavigate) onActionNavigate('qr', { orderCode: state.order.orderCode });
        });
        remBox.appendChild(qrBtn);
      }
      finBody.appendChild(remBox);
    }

    // Row 4, 5, 6 (+2 optional rows for Founder/KTTH/KTTT): STRICTLY HIDDEN for Tax Accountant (0 DOM nodes!)
    if (!isTaxAcc) {
      if (showNet) {
        liveRefs.totalNetEl = addFinRow('total_net', 'Tổng NET', fin.hasCompleteNet ? formatVndDots(fin.totalNet) : 'Chờ NET', fin.hasCompleteNet ? 'is-val' : 'is-wait');
      }
      liveRefs.totalPayableEl = addFinRow('total_payable', 'Tổng phải chi', fin.hasCompleteNet ? formatVndDots(fin.totalPayable) : 'Chờ NET', fin.hasCompleteNet ? 'is-brand' : 'is-wait');
      if (showActualPaid) {
        liveRefs.actualPaidEl = addFinRow('actual_paid', 'Đã chi (thực chi)', formatVndDots(fin.actualPaid));
        liveRefs.remainingPayableEl = addFinRow('remaining_payable', 'Còn phải chi', fin.hasCompleteNet ? formatVndDots(fin.remainingPayable) : 'Chờ NET');
      }
      if (showNet) {
        liveRefs.profitEl = addFinRow('order_profit', 'Lợi nhuận', fin.hasCompleteNet ? formatVndDots(fin.orderProfit) : 'Chờ NET', fin.hasCompleteNet ? 'is-brand' : 'is-wait');
      }
    }

    finBody.appendChild(doc.createElement('div')).className = 'tt-m01-divider';

    // === M03: DÒNG HÓA ĐƠN VAT + FORM INLINE NGAY BÊN DƯỚI ===
    const vatRow = doc.createElement('div');
    vatRow.className = 'tt-m01-fin-row';
    vatRow.setAttribute('data-fin-row', 'vat_invoice');
    const vatLbl = doc.createElement('span');
    vatLbl.textContent = 'Hóa đơn VAT';
    vatRow.appendChild(vatLbl);

    const vatStatusLabel = VAT_STATUS_LABELS_VI[vatDraft.status] || '';
    const openSingleVatRecord = () => {
      if (!orderHasCode || !onActionNavigate) return;
      const reqId = String(vatDraft.requestId || state.order.invoiceRequestId || '').trim();
      onActionNavigate('vat', {
        orderCode: state.order.orderCode,
        ...(reqId ? { requestId: reqId } : {}),
        ...(isTaxAcc
          ? { initialSubTab: 'requests', mode: 'tax_queue' }
          : { mode: 'sales_form', forceSalesForm: true })
      });
    };
    if (isTaxAcc) {
      const openVatBtn = doc.createElement('button');
      openVatBtn.type = 'button';
      openVatBtn.className = 'tt-m01-edit-btn';
      openVatBtn.setAttribute('data-action', 'open-vat-page');
      openVatBtn.setAttribute('data-requires-order-code', 'vat');
      openVatBtn.disabled = !orderHasCode;
      openVatBtn.textContent = vatStatusLabel ? `Hồ sơ VAT: ${vatStatusLabel}` : 'Mở hồ sơ VAT';
      openVatBtn.addEventListener('click', openSingleVatRecord);
      vatRow.appendChild(openVatBtn);
    } else if (canRequestVat) {
      const vatTrigger = doc.createElement('button');
      vatTrigger.type = 'button';
      vatTrigger.className = 'tt-m01-edit-btn';
      vatTrigger.setAttribute('data-action', 'toggle-inline-vat');
      vatTrigger.setAttribute('data-requires-order-code', 'vat');
      vatTrigger.disabled = !orderHasCode;
      vatTrigger.title = orderHasCode ? 'Mở form yêu cầu xuất hóa đơn VAT' : 'Lưu đơn để cấp mã TIMESBK trước khi Yêu cầu VAT';
      vatTrigger.append(
        doc.createTextNode(vatStatusLabel ? `VAT: ${vatStatusLabel}` : 'Yêu cầu xuất VAT'),
        createIconSvg(doc, 'chevron', 13)
      );
      vatTrigger.addEventListener('click', () => {
        if (!orderHasCode) return;
        vatOpen = !vatOpen;
        render();
      });
      vatRow.appendChild(vatTrigger);
    } else {
      const vatVal = doc.createElement('span');
      vatVal.className = 'tt-m01-lbl';
      vatVal.textContent = vatStatusLabel || 'Chưa yêu cầu';
      vatRow.appendChild(vatVal);
    }
    finBody.appendChild(vatRow);

    if (!isTaxAcc && vatOpen && canRequestVat && orderHasCode) {
      const vatBox = doc.createElement('div');
      vatBox.className = 'tt-m01-vat-form';
      vatBox.setAttribute('data-inline-vat-form', 'true');
      const vatLocked = isVatLockedByStatus();

      if (vatStatusLabel) {
        const stLine = doc.createElement('div');
        stLine.className = 'tt-m01-lbl';
        stLine.setAttribute('data-inline-vat-status', vatDraft.status || 'pending');
        stLine.textContent = `Trạng thái VAT: ${vatStatusLabel}${vatLocked ? ' (Chỉ xem — đã khóa sửa)' : ''}`;
        vatBox.appendChild(stLine);
      }

      const activeBuyerType = normalizeVatBuyerType(vatDraft.buyerType);
      const buyerLabels = getVatBuyerFieldLabels(activeBuyerType);
      const buyerToggleEl = renderVatBuyerTypeToggle({
        doc,
        value: activeBuyerType,
        disabled: vatLocked,
        onChange: (nextType) => {
          const prevType = normalizeVatBuyerType(vatDraft.buyerType);
          const resolvedType = normalizeVatBuyerType(nextType);
          vatDraft.buyerType = resolvedType;
          if (prevType === VAT_BUYER_TYPES.BUSINESS && resolvedType === VAT_BUYER_TYPES.INDIVIDUAL) {
            vatDraft.taxCode = '';
            vatDraft.companyName = '';
            vatDraft.companyAddress = '';
            vatDraft.mstLookupState = 'idle';
            vatDraft.mstLookupMessage = '';
            vatDraft.lastLookedUpMst = '';
            vatDraft.verifiedGdt = false;
            for (const inp of liveRefs.allVatInputs) {
              const fld = inp?.getAttribute?.('data-vat-field');
              if (fld === 'taxCode' || fld === 'companyName' || fld === 'companyAddress') {
                inp.value = '';
              }
            }
          }
          render();
        }
      });
      vatBox.appendChild(buyerToggleEl);

      // MST row + Tra cứu MST button
      const mstField = doc.createElement('div');
      mstField.className = 'tt-m01-field';
      const mstLbl = doc.createElement('span');
      mstLbl.className = 'tt-m01-lbl';
      mstLbl.textContent = buyerLabels.taxCodeLabel;
      const mstRow = doc.createElement('div');
      mstRow.style.cssText = 'display:flex;gap:6px;align-items:center;';
      const mstInp = doc.createElement('input');
      mstInp.type = 'text';
      mstInp.className = 'tt-m01-input';
      mstInp.style.flex = '1';
      mstInp.placeholder = 'Nhập Mã số thuế (10 hoặc 13 số)';
      mstInp.setAttribute('data-vat-field', 'taxCode');
      mstInp.value = vatDraft.taxCode || '';
      mstInp.readOnly = vatLocked;
      mstInp.addEventListener('input', () => {
        if (vatLocked) return;
        vatDraft.taxCode = mstInp.value;
        if (vatDraft.mstLookupMessage) {
          vatDraft.mstLookupMessage = '';
          vatDraft.mstLookupState = '';
        }
      });
      mstInp.addEventListener('blur', () => {
        if (vatLocked) return;
        const val = String(mstInp.value || '').trim();
        if (!val || val === vatDraft.lastLookedUpMst) return;
        if (validateVietnamTaxCodeStrictClient(val).ok) {
          runInlineEditorMstLookup({ silentEmpty: true });
        }
      });
      liveRefs.allVatInputs.push(mstInp);
      const lookupBtn = doc.createElement('button');
      lookupBtn.type = 'button';
      lookupBtn.className = 'tt-m01-outline-btn';
      lookupBtn.setAttribute('data-action', 'lookup-inline-vat-mst');
      lookupBtn.disabled = vatLocked || vatDraft.mstLookupBusy;
      lookupBtn.textContent = vatDraft.mstLookupBusy ? 'Đang tra...' : 'Tra cứu MST';
      lookupBtn.addEventListener('click', () => runInlineEditorMstLookup({ silentEmpty: false }));
      mstRow.append(mstInp, lookupBtn);
      mstField.append(mstLbl, mstRow);
      if (vatDraft.mstLookupMessage) {
        const mstFb = doc.createElement('div');
        mstFb.className = 'tt-m01-lbl';
        mstFb.setAttribute('data-inline-vat-mst-status', vatDraft.mstLookupState || 'info');
        mstFb.style.color = vatDraft.mstLookupState === 'found'
          ? '#065F46'
          : (vatDraft.mstLookupState === 'failed' ? '#DC2626' : '#92400E');
        mstFb.textContent = vatDraft.mstLookupMessage;
        mstField.appendChild(mstFb);
      }
      vatBox.appendChild(mstField);

      const vatFields = [
        {
          key: 'companyName',
          label: activeBuyerType === VAT_BUYER_TYPES.INDIVIDUAL ? 'Tên người mua *' : 'Tên đơn vị *',
          placeholder: buyerLabels.namePlaceholder
        },
        { key: 'companyAddress', label: buyerLabels.addressLabel, placeholder: buyerLabels.addressPlaceholder },
        { key: 'buyerEmail', label: 'Email nhận hóa đơn', placeholder: 'email@congty.vn' },
        { key: 'note', label: 'Ghi chú VAT', placeholder: 'Ghi chú cho kế toán thuế (nếu có)' }
      ];
      for (const vf of vatFields) {
        const f = doc.createElement('div');
        f.className = 'tt-m01-field';
        const l = doc.createElement('span');
        l.className = 'tt-m01-lbl';
        l.textContent = vf.label;
        const inp = doc.createElement('input');
        inp.type = vf.key === 'buyerEmail' ? 'email' : 'text';
        inp.className = 'tt-m01-input';
        inp.placeholder = vf.placeholder;
        inp.setAttribute('data-vat-field', vf.key);
        inp.value = vatDraft[vf.key] || '';
        inp.readOnly = vatLocked;
        inp.addEventListener('input', () => {
          if (vatLocked) return;
          vatDraft[vf.key] = inp.value;
        });
        liveRefs.allVatInputs.push(inp);
        f.append(l, inp);
        vatBox.appendChild(f);
      }

      if (!vatLocked) {
        const vatSubmit = doc.createElement('button');
        vatSubmit.type = 'button';
        vatSubmit.className = 'tt-m01-save-btn';
        vatSubmit.style.padding = '8px 12px';
        vatSubmit.style.fontSize = '13px';
        vatSubmit.setAttribute('data-action', 'submit-inline-vat');
        vatSubmit.textContent = vatDraft.status ? 'Cập nhật yêu cầu VAT' : 'Gửi yêu cầu VAT';
        vatSubmit.addEventListener('click', handleSubmitInlineVat);
        vatBox.appendChild(vatSubmit);
      }
      if (onActionNavigate) {
        const openFullVatBtn = doc.createElement('button');
        openFullVatBtn.type = 'button';
        openFullVatBtn.className = 'tt-m01-outline-btn';
        openFullVatBtn.setAttribute('data-action', 'open-vat-page');
        openFullVatBtn.textContent = 'Mở hồ sơ VAT đầy đủ';
        openFullVatBtn.addEventListener('click', openSingleVatRecord);
        vatBox.appendChild(openFullVatBtn);
      }
      finBody.appendChild(vatBox);
    }

    // === DÒNG THANH TOÁN NCC (Xổ nghiệp vụ theo đúng quyền — ẨN HOÀN TOÀN với Kế toán Thuế) ===
    if (!isTaxAcc) {
      const payRow = doc.createElement('div');
      payRow.className = 'tt-m01-fin-row';
      payRow.setAttribute('data-fin-row', 'supplier_payment');
      const payLbl = doc.createElement('span');
      payLbl.textContent = 'Thanh toán NCC';
      const payBtn = doc.createElement('button');
      payBtn.type = 'button';
      payBtn.className = 'tt-m01-edit-btn';
      payBtn.style.color = '#4B5563';
      payBtn.setAttribute('data-action', 'toggle-supplier-payment');
      const dueTxt = state.order.nextPaymentDueDate
        ? formatDateVi(state.order.nextPaymentDueDate)
        : (state.order.proposedPaymentDueDate ? `Đề xuất ${formatDateVi(state.order.proposedPaymentDueDate)}` : 'Chưa có hạn');
      payBtn.append(doc.createTextNode(dueTxt), createIconSvg(doc, 'chevron', 13));
      payBtn.addEventListener('click', () => {
        payPanelOpen = !payPanelOpen;
        render();
      });
      payRow.append(payLbl, payBtn);
      finBody.appendChild(payRow);

      if (payPanelOpen && orderHasCode) {
        const payBox = doc.createElement('div');
        payBox.className = 'tt-m01-pay-panel';
        payBox.setAttribute('data-supplier-payment-panel', 'true');
        if (showActualPaid) {
          const hint = doc.createElement('div');
          hint.className = 'tt-m01-lbl';
          hint.textContent = 'Nghiệp vụ chi NCC theo quyền Kế toán / Founder.';
          payBox.appendChild(hint);
          const btnOpenFin = doc.createElement('button');
          btnOpenFin.type = 'button';
          btnOpenFin.className = 'tt-m01-outline-btn';
          btnOpenFin.setAttribute('data-action', 'open-disbursement-hub');
          btnOpenFin.textContent = 'Mở Lịch thanh toán / Phiếu chi NCC';
          btnOpenFin.addEventListener('click', () => {
            if (onActionNavigate) onActionNavigate('disbursement', { orderCode: state.order.orderCode });
          });
          payBox.appendChild(btnOpenFin);
        } else {
          // Sales can ONLY propose payment due date — NEVER approve disbursement or create PC
          const dueLbl = doc.createElement('span');
          dueLbl.className = 'tt-m01-lbl';
          dueLbl.textContent = 'Đề xuất hạn thanh toán NCC (Sales chỉ đề xuất, không tự duyệt chi)';
          const dueInp = doc.createElement('input');
          dueInp.type = 'date';
          dueInp.className = 'tt-m01-input';
          dueInp.setAttribute('data-field', 'proposedPaymentDueDate');
          dueInp.value = payProposalDraft.dueDate;
          dueInp.readOnly = isOrderReadOnly;
          dueInp.addEventListener('input', () => { payProposalDraft.dueDate = dueInp.value; });
          const propBtn = doc.createElement('button');
          propBtn.type = 'button';
          propBtn.className = 'tt-m01-outline-btn';
          propBtn.setAttribute('data-action', 'submit-propose-due-date');
          propBtn.disabled = isOrderReadOnly;
          propBtn.textContent = 'Gửi đề xuất hạn thanh toán';
          propBtn.addEventListener('click', handleProposeDueDate);
          payBox.append(dueLbl, dueInp, propBtn);
        }
        finBody.appendChild(payBox);
      }
    }

    finCard.appendChild(finBody);
    colRight.appendChild(finCard);

    // Desktop primary Save button
    if (!isMobile && !isOrderReadOnly) {
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'tt-m01-save-btn';
      saveBtn.setAttribute('data-action', 'save-inline-order');
      saveBtn.disabled = saving || isLockedConflict();
      saveBtn.append(createIconSvg(doc, 'save', 15), doc.createTextNode(isPreSaveCreate ? 'Lưu đơn' : 'Lưu thay đổi'));
      saveBtn.addEventListener('click', handleSaveOrder);
      liveRefs.saveButtons.push(saveBtn);
      colRight.appendChild(saveBtn);
    }

    grid.append(colLeft, colRight);
    root.appendChild(grid);

    // Mobile Sticky Bottom Bar (IMG_02: Còn phải thu + Tạo QR + Lưu thay đổi — hidden for read-only Tax Accountant)
    if (isMobile && !isTaxAcc) {
      const sticky = doc.createElement('div');
      sticky.className = 'tt-m01-sticky-bar';
      sticky.setAttribute('data-m01-mobile-sticky-bar', 'true');

      const sLeft = doc.createElement('div');
      const sLbl = doc.createElement('div');
      sLbl.className = 'tt-m01-lbl';
      sLbl.textContent = 'Còn phải thu';
      const sVal = doc.createElement('div');
      sVal.className = 'tt-m01-rem-val';
      sVal.style.fontSize = '15px';
      sVal.setAttribute('data-fin-value', 'remaining_receivable');
      sVal.textContent = formatVndDots(fin.remainingReceivable);
      liveRefs.stickyRemainingEl = sVal;
      sLeft.append(sLbl, sVal);

      const sQr = doc.createElement('button');
      sQr.type = 'button';
      sQr.className = 'tt-m01-outline-btn';
      sQr.setAttribute('data-action', 'create-qr');
      sQr.setAttribute('data-requires-order-code', 'qr');
      sQr.disabled = !orderHasCode;
      sQr.append(createIconSvg(doc, 'qr', 14), doc.createTextNode('Tạo QR'));
      sQr.addEventListener('click', () => {
        if (!orderHasCode) return;
        if (onCreateQr) onCreateQr(state.order);
        else if (onActionNavigate) onActionNavigate('qr', { orderCode: state.order.orderCode });
      });

      const sSave = doc.createElement('button');
      sSave.type = 'button';
      sSave.className = 'tt-m01-save-btn';
      sSave.style.width = 'auto';
      sSave.style.padding = '9px 14px';
      sSave.setAttribute('data-action', 'save-inline-order');
      sSave.disabled = saving || isOrderReadOnly;
      sSave.append(createIconSvg(doc, 'save', 14), doc.createTextNode(isPreSaveCreate ? 'Lưu đơn' : 'Lưu thay đổi'));
      sSave.addEventListener('click', handleSaveOrder);
      liveRefs.saveButtons.push(sSave);

      sticky.append(sLeft, sQr, sSave);
      root.appendChild(sticky);
    }

    hostEl.appendChild(root);
    updateLiveFinanceDom();
  }

  render();

  return {
    destroy() {
      destroyed = true;
      if (hostEl) hostEl.innerHTML = '';
    },
    getDirtyState() {
      return {
        dirty,
        mode,
        orderCode: String(state.order?.orderCode || ''),
        conflictCode: conflictState?.code || '',
        order: { ...state.order },
        items: state.items.map((x) => ({ ...x })),
        vatDraft: { ...vatDraft }
      };
    },
    setOrder(nextOrder = {}, nextItems = null) {
      if (destroyed) return;
      state.order = { ...state.order, ...(nextOrder || {}) };
      if (Array.isArray(nextItems)) {
        state.items = normalizeInitialItems(state.order, nextItems, ctvRequest);
      }
      if (hasOrderCode() && mode === 'create_from_ctv_request') {
        mode = 'edit_existing';
      }
      conflictState = null;
      dirty = false;
      render();
    },
    applyConflictState
  };
}
