/* TimesTravelCTV v6.11.4 (T27-M03) — Sidecar CTV-Pure Tickets View (M02-01..M02-04 + T27-M03)
 * - Strictly CTV-pure: ZERO imports from src/views/ops/* or VisualEditor, ZERO Unicode Emoji, ZERO external CDN
 * - Anti-race mirror hydration: tk.prices is primary when present; mirrorRowsCache only hydrates empty parks;
 *   every row evaluated via evaluateTicketRowAvailability(row, useDateIso, todayIso)
 * - Role-gated expired filter ([3.1 B]): CTV / ctv_pilot / accountant / viewer / guest get 0-DOM expired rows,
 *   0-DOM 100%-expired parks, and 0-DOM expired toggle; verified internal staff get read-only toggle
 *   [data-tt-tkv25-expired-toggle="1"] (default OFF, hard-disabled +/- when ON, immutable 4-chip counts)
 * - Closed-season guard ([3.2]): changing Ngày sử dụng * into blackoutMonths preserves qty, excludes from total,
 *   renders red alert + "Gỡ vé tạm đóng", and locks "+ Thêm vào giỏ hàng" & "Xem trước & Hỏi Sales"
 * - Mobile IMG_01 & IMG_02: stretched equal-height Search + Date row (single-line "Ngày sử dụng *"),
 *   direct inline Cộng lãi/vé presets (0 / +20k / +50k / +100k / +200k without Mức popover),
 *   compact bottom cart bar toggling doc.body.classList('tt-has-bottom-bar') to clear #tt-ve-fab
 */

import { normalize, viDate, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { formatVndDot, MARKUP_PRESETS_TICKET, mountCurrencyMarkupInput } from '../utils/CurrencyMarkupInput.js';
import { buildCanonicalProductUrl } from '../utils/ProductShareLinks.js';
import { normalizeSheetMirrorPayload, renderMirrorTextBlock } from '../utils/sheetMirrorRenderer.js';
import { foldViName, normalizeDirectoryStaffList } from '../utils/StaffDirectoryRules.js';
import {
  getTodayIsoVn,
  evaluateTicketRowAvailability,
  pickTicketCardFromPrice,
  extractTicketPriceRowsFromMirror,
  computeTicketCartSummary,
  detectTicketRequiresUseDate,
  extractAudienceThreshold,
  isTicketHeaderRowTitle,
  extractParkQuickNotes,
  dedupeMultilineNoteText,
  dedupeTicketNotesList,
  resolveTicketRowDetailNote,
  classifyTicketChipGroup,
  computeTicketChipCounts
} from '../utils/TicketCatalogNormalizer.js';
import { addServiceToSharedCart, resolveServiceCartScopeKey } from './ServiceCartDrawer.js';

export const TICKET_CHIP_GROUPS = Object.freeze(['', 'Sa Pa', 'Sun World', 'VinWonders']);
export const TICKET_V25_EMPTY_NOTE_LABEL = 'Không có ghi chú riêng';
export const TICKET_V25_EXPIRED_LABEL = 'Hết hiệu lực — Không bán giá cũ';
export const TICKET_V25_EXPIRED_TOGGLE_LABEL = 'Hiện vé hết hạn';

const EXPIRED_TICKET_BLOCKED_ROLES = new Set([
  'ctv', 'ctv_pilot', 'pilot_ctv', 'quick', 'general', 'partner',
  'sales', 'sales_staff', 'sales_executive', 'sales_pilot', 'telesales',
  'accountant', 'accountant_tax', 'accountant_payment', 'ke_toan', 'ketoan',
  'ops', 'ops_staff', 'operator', 'tour_operator', 'dieu_hanh', 'dieuhanh', 'op',
  'readonly', 'read_only', 'readonly_pilot', 'viewer', 'guest', 'customer', 'client'
]);
const EXPIRED_TICKET_ALLOWED_ROLES = new Set([
  'founder', 'admin', 'superadmin', 'super_admin',
  'manager', 'agm', 'director',
  'product', 'product_staff', 'ops_product'
]);

function readSessionPilotPersona() {
  try {
    return String(globalThis?.sessionStorage?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

function formatCompactMarkupChipLabel(val) {
  const n = Math.max(0, Number(val || 0));
  if (n <= 0) return '0đ';
  if (n % 1000 === 0) return `+${Math.round(n / 1000)}k`;
  return `+${formatVndDot(n)}`;
}

function createCalendarSvg(doc) {
  if (!doc || typeof doc.createElementNS !== 'function') return null;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'tt-tkv25-cal-ico');
  svg.setAttribute('data-tt-tkv25-cal-svg', '1');
  const rect = doc.createElementNS(ns, 'rect');
  rect.setAttribute('x', '2');
  rect.setAttribute('y', '3.5');
  rect.setAttribute('width', '12');
  rect.setAttribute('height', '10.5');
  rect.setAttribute('rx', '2');
  rect.setAttribute('fill', 'none');
  rect.setAttribute('stroke', 'currentColor');
  rect.setAttribute('stroke-width', '1.4');
  const lines = doc.createElementNS(ns, 'path');
  lines.setAttribute('d', 'M5.2 2v2.6M10.8 2v2.6M2 6.8h12');
  lines.setAttribute('fill', 'none');
  lines.setAttribute('stroke', 'currentColor');
  lines.setAttribute('stroke-width', '1.4');
  lines.setAttribute('stroke-linecap', 'round');
  svg.append(rect, lines);
  return svg;
}

/**
 * T28-M02 [2.2]: Dynamically resolves the verified active Ticket specialist contact
 * strictly from normalized Staff Directory contacts (ZERO hardcoded fallback names/phones).
 * Returns null if no verified active contact exists in the directory.
 */
export function resolveDynamicTicketContact(directoryOrContacts = null) {
  if (!directoryOrContacts) return null;
  const isDirObj = !Array.isArray(directoryOrContacts) && typeof directoryOrContacts === 'object';
  const rawStaff = Array.isArray(directoryOrContacts)
    ? directoryOrContacts
    : (Array.isArray(directoryOrContacts.staff)
      ? directoryOrContacts.staff
      : (Array.isArray(directoryOrContacts.contacts) ? directoryOrContacts.contacts : []));
  if (!rawStaff.length) return null;

  const activeStaff = normalizeDirectoryStaffList(rawStaff, {
    includeInactive: false,
    ensureVerifiedActiveStaff: false
  });
  if (!activeStaff.length) return null;

  const isTicketSpecialist = (s) => {
    if (!s || typeof s !== 'object') return false;
    if (s.isTicketContact === true || s.ticketLead === true) return true;
    const probe = foldViName([
      s.roleDisplay,
      s.role,
      s.department,
      s.specialty,
      s.responsibilities,
      s.note,
      Array.isArray(s.tags) ? s.tags.join(' ') : s.tags
    ].filter(Boolean).join(' '));
    return /\b(?:ve vui choi|cap treo|khu vui choi|ticket park|ticket contact|phu trach ve)\b/.test(probe);
  };

  let picked = activeStaff.find(isTicketSpecialist) || null;

  if (!picked && isDirObj && Array.isArray(directoryOrContacts.quickDesk)) {
    const deskHit = directoryOrContacts.quickDesk.find((d) => {
      if (!d || typeof d !== 'object') return false;
      const lbl = foldViName(d.label || d.title || '');
      return /\b(?:cap treo|ve vui choi|fansipan|ba na|vinwonders|khu vui choi)\b/.test(lbl);
    });
    if (deskHit) {
      const deskNameKey = foldViName(String(deskHit.contact || deskHit.name || '').replace(/^(?:mr|ms|mrs|anh|chi)\.?\s+/i, ''));
      const deskDigits = String(deskHit.phone || '').replace(/\D/g, '');
      picked = activeStaff.find((s) => (
        (deskNameKey && (s.nameKey === deskNameKey || s.nameKey.includes(deskNameKey) || deskNameKey.includes(s.nameKey)))
        || (deskDigits && s.phoneRaw && s.phoneRaw === deskDigits)
      )) || null;
    }
  }

  if (!picked) {
    picked = activeStaff.find((s) => String(s.staffId || '').toUpperCase() === 'NV004') || null;
  }
  if (!picked || !picked.name) return null;

  return {
    staffId: picked.staffId || '',
    name: picked.name,
    role: picked.roleDisplay || picked.role || '',
    phone: picked.phone || '',
    phoneRaw: picked.phoneRaw || '',
    telHref: picked.telHref || '',
    zaloUrl: picked.zaloUrl || '',
    email: picked.email || '',
    canCall: Boolean(picked.canCall && picked.telHref),
    canZalo: Boolean(picked.canZalo && picked.zaloUrl)
  };
}

/**
 * T28-M02: Strict fail-closed RBAC gate for internal expired tickets inspection.
 * - Returns true ONLY for Founder / Admin / Manager (manager, agm, director) / Product (product, product_staff, ops_product).
 * - Returns false HARD for CTV, Sales, Accountant, Operations/Operator, ReadOnly/Viewer/Guest.
 * - Security invariant: `pilotPersona` can ONLY narrow an already-authorized user's access, NEVER escalate CTV/Sales.
 */
export function canViewExpiredTicketsInternal(actor = {}) {
  if (typeof actor === 'string') {
    const r = actor.trim().toLowerCase();
    if (!r || EXPIRED_TICKET_BLOCKED_ROLES.has(r)) return false;
    return EXPIRED_TICKET_ALLOWED_ROLES.has(r);
  }
  const src = actor && typeof actor === 'object' ? actor : {};
  const opts = src.opts && typeof src.opts === 'object' ? src.opts : src;

  if (src.readOnly === true || opts.readOnly === true || src.ok === false) return false;

  const user = src.user
    || (typeof opts.getUser === 'function' ? opts.getUser() : null)
    || opts.user
    || (typeof src.getEffectiveUser === 'function' ? src.getEffectiveUser() : null)
    || null;

  if (user?.readOnly === true) return false;

  const roleCandidates = [
    src.staffRole,
    src.role,
    src.group,
    opts.staffRole,
    opts.role,
    opts.group,
    user?.staffRole,
    user?.role,
    user?.userRole,
    user?.group,
    user?.persona
  ].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);

  if (roleCandidates.some((r) => EXPIRED_TICKET_BLOCKED_ROLES.has(r))) return false;
  let baseAllowed = Boolean(
    roleCandidates.some((r) => EXPIRED_TICKET_ALLOWED_ROLES.has(r))
    || src.isSuperAdmin === true
    || src.isAdmin === true
    || opts.isSuperAdmin === true
    || opts.isAdmin === true
    || user?.isSuperAdmin === true
    || user?.isAdmin === true
  );
  if (!baseAllowed && roleCandidates.length === 0) {
    const canWrite = typeof src.canWriteContent === 'function'
      ? Boolean(src.canWriteContent())
      : (typeof opts.canWriteContent === 'function' ? Boolean(opts.canWriteContent()) : opts.canWriteContent === true);
    if (canWrite) baseAllowed = true;
  }
  if (!baseAllowed) return false;

  const explicitPersona = src.pilotPersona !== undefined
    ? src.pilotPersona
    : (opts.pilotPersona !== undefined
      ? opts.pilotPersona
      : (typeof opts.getPilotPersona === 'function'
        ? opts.getPilotPersona()
        : (typeof src.getPilotPersona === 'function'
          ? src.getPilotPersona()
          : (src.user?.pilotPersona || ''))));
  const persona = String(explicitPersona || readSessionPilotPersona() || '').trim().toLowerCase();
  if (persona) {
    if (EXPIRED_TICKET_BLOCKED_ROLES.has(persona)) return false;
    return EXPIRED_TICKET_ALLOWED_ROLES.has(persona);
  }

  return true;
}

export function formatTicketDateDisplayVi(isoDate) {
  const raw = String(isoDate || '').trim();
  if (!raw) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(viDate(raw) || raw).trim();
}

export function filterTicketsForV25(tickets = [], {
  query = '',
  chipGroup = '',
  getRowsForPark = null,
  ticketMirrorCache = null,
  includeExpired = false,
  todayIso = getTodayIsoVn(),
  useDateIso = ''
} = {}) {
  const list = Array.isArray(tickets) ? tickets : [];
  const qk = normalize(query || '');
  const grp = String(chipGroup || '').trim();

  return list.filter((t) => {
    if (!t || t.active === false || isTicketHeaderRowTitle(t.title || '')) return false;
    const rawRows = typeof getRowsForPark === 'function'
      ? getRowsForPark(t)
      : (Array.isArray(t.prices) ? t.prices : []);
    const activeRows = rawRows.filter((r) => !evaluateTicketRowAvailability(r, useDateIso, todayIso).isExpired);
    const visibleRows = includeExpired ? rawRows : activeRows;

    const mirrorFinishedEmpty = ticketMirrorCache && ticketMirrorCache.has(t.id)
      && ticketMirrorCache.get(t.id) !== null
      && rawRows.length === 0;
    if (mirrorFinishedEmpty) return false;
    if (rawRows.length === 0 && !t.mirrorDocId) return false;
    // T27-M03 [3.1 B]: Hide park completely when 100% of its rows are expired and includeExpired is false
    if (rawRows.length > 0 && visibleRows.length === 0) return false;

    if (grp && classifyTicketChipGroup(t) !== grp) return false;
    if (qk) {
      const hay = normalize([
        t.title,
        t.destination,
        t.shortDesc,
        ...(Array.isArray(visibleRows) ? visibleRows.map((p) => p?.label) : [])
      ].filter(Boolean).join(' '));
      if (!hay.includes(qk)) return false;
    }
    return true;
  });
}

function makeEl(doc, tag, text, cls) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function makeBtn(doc, text, onClick, cls) {
  const b = makeEl(doc, 'button', text, cls);
  b.type = 'button';
  if (typeof onClick === 'function') b.onclick = onClick;
  return b;
}

export function renderTicketsViewV25(rightPane, ctx) {
  const {
    doc = globalThis.document,
    state,
    ticketState,
    opts = {},
    domContracts = {},
    preparePaneClear,
    hydratePaneOverrides,
    ensureHubV694Styles,
    getNormalizedTickets,
    getEffectiveUser,
    isHubMobileViewport,
    openHubBookingModal,
    openGenericPdfExport,
    tagSlot = (n) => n,
    makeDynAnchor = () => doc.createTextNode(''),
    guardPrice = (n) => n,
    detachImg = [],
    emitStateChange = () => {}
  } = ctx;

  const pricePairClass = domContracts.pricePairClass || 'tt-ticket-price-pair';
  const pricePairAttr = domContracts.pricePairAttr || 'data-ticket-price-pair';
  const parkThumbClass = domContracts.parkThumbClass || 'tt-tkv2-park-thumb';

  const el = (tag, text, cls) => makeEl(doc, tag, text, cls);
  const btn = (text, onClick, cls) => makeBtn(doc, text, onClick, cls);

  preparePaneClear?.(rightPane);
  rightPane.replaceChildren();
  ensureHubV694Styles?.(doc);

  const sec = el('section', undefined, 'tt-hot-section tt-tkv2-root tt-tkv25-root');
  sec.setAttribute('data-tt-scope', 'tickets');
  sec.setAttribute('data-tt-tickets-v2', '1');
  sec.setAttribute('data-tt-tickets-v25', '1');

  const overviewChrome = el('div', undefined, 'tt-tkv25-overview-chrome');
  overviewChrome.setAttribute('data-tt-tkv25-overview-chrome', '1');

  // 1. Compact Header Row: "Vé vui chơi & cáp treo" + admin-only "+ Thêm / Sửa" on same row
  const head = el('div', undefined, 'ds-sec-head tt-tkv25-head');
  head.append(tagSlot(el('h2', 'Vé vui chơi & cáp treo', 'tt-tkv25-title'), 'sec-title'));
  if (opts.canWriteContent?.()) {
    const adminBtn = tagSlot(btn('+ Thêm / Sửa', () => opts.onOpenTicketsEditor?.(), 'action soft tt-tkv25-admin-btn'), 'sec-admin-btn');
    adminBtn.setAttribute('data-tt-tkv25-admin-btn', '1');
    head.append(adminBtn);
  }
  overviewChrome.append(head, makeDynAnchor('tickets:top'));

  // 2. [2.2] Dynamic 1-row Contact Bar read from Staff Directory via StaffDirectoryRules (0 hardcoded names/phones)
  const directorySource = ctx.directory
    || ctx.directoryContacts
    || ctx.contacts
    || state?.siteContent?.directory
    || state?.siteContent?.companyDirectory
    || opts.directory
    || opts.companyDirectory
    || opts.directoryContacts
    || opts.contacts
    || null;
  const dynamicTicketContact = resolveDynamicTicketContact(directorySource);
  if (dynamicTicketContact) {
    const contactBar = tagSlot(el('div', undefined, 'tt-desk-callout tt-tkv25-contact-bar'), 'callout-bar');
    contactBar.setAttribute('data-tt-tkv25-contact-bar', '1');
    contactBar.setAttribute('data-tt-tkv25-contact-dynamic', '1');
    const contactInfo = tagSlot(el('div', undefined, 'tt-desk-callout-text tt-tkv25-contact-info'), 'callout-text');
    contactInfo.append(el('strong', dynamicTicketContact.name, 'tt-tkv25-contact-name'));
    if (dynamicTicketContact.phone) {
      contactInfo.append(
        el('span', ' · ', 'tt-tkv25-contact-sep'),
        el('span', dynamicTicketContact.phone, 'tt-tkv25-contact-phone')
      );
    }
    const contactActs = el('div', undefined, 'tt-tkv25-contact-acts');
    if (dynamicTicketContact.canZalo && dynamicTicketContact.zaloUrl) {
      const zaloLink = tagSlot(el('a', 'Zalo', 'action p4primary tt-tkv25-contact-btn tt-tkv25-zalo-btn'), 'callout-zalo');
      zaloLink.href = dynamicTicketContact.zaloUrl;
      zaloLink.target = '_blank';
      zaloLink.rel = 'noopener';
      zaloLink.setAttribute('data-tt-tkv25-contact-zalo', '1');
      contactActs.append(zaloLink);
    }
    if (dynamicTicketContact.canCall && dynamicTicketContact.telHref) {
      const callLink = tagSlot(el('a', 'Gọi', 'action soft tt-tkv25-contact-btn tt-tkv25-call-btn'), 'callout-phone');
      callLink.href = dynamicTicketContact.telHref;
      callLink.setAttribute('data-tt-tkv25-contact-call', '1');
      contactActs.append(callLink);
    }
    contactBar.append(contactInfo);
    if (contactActs.childElementCount) contactBar.append(contactActs);
    overviewChrome.append(contactBar, makeDynAnchor('tickets:after-callout'));
  } else {
    overviewChrome.append(makeDynAnchor('tickets:after-callout'));
  }

  const isInternalStaff = canViewExpiredTicketsInternal({ ...ctx, opts });
  if (!isInternalStaff) {
    ticketState.showExpiredForStaff = false;
  } else if (typeof ticketState.showExpiredForStaff !== 'boolean') {
    ticketState.showExpiredForStaff = false;
  }

  const buildMergedTicketsForCurrentToggle = () => {
    const baseList = getNormalizedTickets();
    if (!isInternalStaff || !ticketState.showExpiredForStaff) return baseList;
    const extraRaw = Array.isArray(ticketState._expiredRawTickets) ? ticketState._expiredRawTickets : [];
    if (!extraRaw.length) return baseList;
    const rawFromState = Array.isArray(state?.siteContent?.tickets) ? state.siteContent.tickets : [];
    const byId = new Map();
    for (const item of rawFromState) {
      if (item && item.id) byId.set(String(item.id), item);
    }
    for (const item of extraRaw) {
      if (item && item.id) byId.set(String(item.id), item);
    }
    const mergedRaw = [...byId.values()];
    const normalizedMerged = getNormalizedTickets(mergedRaw);
    return Array.isArray(normalizedMerged) && normalizedMerged.length ? normalizedMerged : baseList;
  };

  let normalizedTickets = buildMergedTicketsForCurrentToggle();

  const resolveTodayIso = () => String(
    ctx.todayIso
    || opts.todayIso
    || (typeof opts.getTodayIso === 'function' ? opts.getTodayIso() : '')
    || ''
  ).trim() || getTodayIsoVn();

  const setBodyBottomBarClass = (isOpen) => {
    try {
      doc?.body?.classList?.toggle('tt-has-bottom-bar', Boolean(isOpen));
    } catch (_) {}
  };
  detachImg.push(() => setBodyBottomBarClass(false));

  // T27-M03: Prioritize tk.prices over mirrorRowsCache to prevent 300ms mirror hydration from resurrecting expired rows
  const getRawRowsForPark = (tk) => {
    if (!tk) return [];
    if (Array.isArray(tk.prices) && tk.prices.length) return tk.prices;
    const cached = ticketState.mirrorRowsCache.get(tk.id);
    if (Array.isArray(cached) && cached.length) return cached;
    return [];
  };

  const getTicketRowsForPark = (tk, { includeExpired = false, useDateIso = '' } = {}) => {
    const todayIso = resolveTodayIso();
    const rawRows = getRawRowsForPark(tk);
    if (includeExpired) return rawRows;
    return rawRows.filter((row) => !evaluateTicketRowAvailability(row, useDateIso, todayIso).isExpired);
  };

  // 4 group chip counts are computed strictly from active (non-100%-expired) parks and NEVER change when staff toggles expired view
  const computeActiveChipCounts = () => {
    const todayIso = resolveTodayIso();
    const activeParks = filterTicketsForV25(normalizedTickets, {
      getRowsForPark: getRawRowsForPark,
      ticketMirrorCache: state.ticketMirrorCache,
      includeExpired: false,
      todayIso
    });
    return computeTicketChipCounts(activeParks);
  };
  const chipCounts = computeActiveChipCounts();
  let renderedRowControllers = [];

  const makeCartKey = (parkId, row, idx) => `${String(parkId || '')}::${String(row.group || '')}::${String(row.label || '')}::${idx}`;

  const resolveEffectiveCtv = (row) => {
    if (row.priceStatus === 'FREE' || row.isFree === true) return { ctvPrice: 0, priceStatus: 'FREE' };
    const ctv = row.ctvPrice !== undefined ? row.ctvPrice : (Number(row.agencyPrice || 0) > 0 ? Number(row.agencyPrice) : null);
    if (Number.isSafeInteger(ctv) && ctv > 0) return { ctvPrice: ctv, priceStatus: 'CONFIRMED' };
    return { ctvPrice: null, priceStatus: 'CONFIRM_SALES' };
  };

  const resolveTicketCtvMeta = () => {
    const u = (typeof opts.getUser === 'function' ? opts.getUser() : null) || getEffectiveUser?.() || {};
    const ctvId = String(u.ctvCode || u.staffCode || u.code || u.uid || u.email || '').trim();
    const quoteCode = String((typeof opts.getQuoteCode === 'function' ? opts.getQuoteCode() : '') || '').trim();
    return { ctvId, quoteCode };
  };

  const buildTicketInquiryMessage = (summary) => {
    const { ctvId, quoteCode } = resolveTicketCtvMeta();
    const destinations = [...new Set(summary.lines.map((l) => String(l.destination || '').trim()).filter(Boolean))];
    const useDates = [...new Set(summary.lines.map((l) => String(l.useDate || '').trim()).filter(Boolean))];
    const lines = ['YÊU CẦU HỎI / ĐẶT VÉ VUI CHƠI · TIMES TRAVEL'];
    if (ctvId) lines.push(`ID CTV: ${ctvId}`);
    if (quoteCode && !/^TIMESBK/i.test(quoteCode)) lines.push(`Mã báo giá: ${quoteCode}`);
    if (destinations.length) lines.push(`Địa điểm: ${destinations.join(', ')}`);
    if (useDates.length) lines.push(`Ngày sử dụng vé: ${useDates.map((d) => formatTicketDateDisplayVi(d)).join(', ')}`);
    for (const ln of summary.lines) {
      const metaParts = [
        ln.destination ? `Địa điểm: ${ln.destination}` : '',
        ln.group ? `Nhóm: ${ln.group}` : '',
        ln.audienceThreshold ? `Đối tượng: ${ln.audienceThreshold}` : '',
        ln.useDate ? `Ngày SD: ${formatTicketDateDisplayVi(ln.useDate)}` : '',
        ln.timeSlot ? `Khung giờ: ${ln.timeSlot}` : ''
      ].filter(Boolean);
      const unitTxt = ln.priceStatus === 'FREE'
        ? 'Miễn phí (0đ)'
        : (ln.unitCtvPrice !== null ? `${formatVndDot(ln.unitCtvPrice)}/vé` : 'Chờ Sales xác nhận');
      const subTotalTxt = ln.lineTotal !== null ? ` = ${formatVndDot(ln.lineTotal)}` : '';
      lines.push(`- ${ln.parkTitle} | ${ln.label}${metaParts.length ? ` (${metaParts.join(' · ')})` : ''} × ${ln.qty} — ${unitTxt}${subTotalTxt}`);
      const detailTxt = resolveTicketRowDetailNote(ln);
      if (detailTxt) lines.push(`  Chi tiết gói: ${detailTxt.replace(/\n+/g, ' | ')}`);
      if (ln.note) lines.push(`  Ghi chú vé: ${ln.note}`);
    }
    if (summary.confirmedTotal !== null) {
      lines.push(`${summary.summaryLabel}: ${summary.hasPriced ? formatVndDot(summary.confirmedTotal) : 'Chờ Sales xác nhận'}`);
    }
    if (summary.hasUnpriced) {
      lines.push(`Lưu ý: Có ${summary.unpricedCount} vé đang chờ Sales xác nhận giá.`);
    }
    const uniqueParkIds = [...new Set(summary.lines.map((l) => String(l.parkId || '').trim()).filter(Boolean))];
    for (const pid of uniqueParkIds) {
      const parkObj = normalizedTickets.find((t) => t.id === pid);
      if (!parkObj) continue;
      const mDoc = state.ticketMirrorCache.get(pid);
      const mNorm = mDoc ? normalizeSheetMirrorPayload(mDoc?.sheetMirror || mDoc) : null;
      const { fullNotes } = extractParkQuickNotes(parkObj, mNorm);
      if (fullNotes.length) {
        lines.push(`Lưu ý ${parkObj.title}: ${fullNotes.slice(0, 3).map((x) => x.replace(/\n+/g, ' | ')).join('; ')}`);
      }
      const shareUrl = buildCanonicalProductUrl('tickets', pid);
      if (shareUrl) lines.push(`Link bảng giá vé (${parkObj.title}): ${shareUrl}`);
    }
    lines.push('', CLOSING);
    return lines.join('\n');
  };

  const buildTicketAskPayload = (tk, mirrorDoc = null) => ({
    kind: 'ticket',
    productKind: 'ticket',
    createBookingCode: false,
    noTimesBk: true,
    id: tk.id,
    title: tk.title,
    destination: tk.destination || '',
    hotelName: tk.title,
    province: tk.destination || '',
    ticket: tk,
    mirrorDoc: mirrorDoc || state.ticketMirrorCache.get(tk.id) || null
  });

  // 3. Unified Controls Toolbar (Mobile: Row 1 Search+Date, Row 2 4 Chips, Row 3 Pink Markup; Desktop: Row 1 Search+Date+Markup+Presets, Row 2 4 Chips + Count)
  const tkToolbar = el('div', undefined, 'tt-tkv2-toolbar tt-tkv25-toolbar p4input');
  const controlsRow = el('div', undefined, 'tt-tkv25-controls-row');

  const tkTopRow = el('div', undefined, 'tt-tkv2-search-date-row tt-tkv25-search-date-row tt-t27-tk-search-date-row');
  tkTopRow.setAttribute('data-tt-tkv2-search-date-row', '1');
  tkTopRow.style.display = 'flex';
  tkTopRow.style.flexWrap = 'nowrap';
  tkTopRow.style.alignItems = 'stretch';
  tkTopRow.style.gap = '8px';

  const tkSearchCol = el('div', undefined, 'tt-tkv2-search-col tt-tkv25-search-col');
  tkSearchCol.style.flex = '1.6 1 0';
  tkSearchCol.style.minWidth = '0';
  tkSearchCol.style.display = 'flex';
  const tkSearchIn = el('input', undefined, 'tt-tkv2-search tt-ticket-search tt-tkv25-search');
  tkSearchIn.type = 'search';
  tkSearchIn.placeholder = 'Tìm khu vui chơi...';
  tkSearchIn.setAttribute('aria-label', 'Tìm tên khu vui chơi / vé cáp treo');
  tkSearchIn.value = ticketState.query || state.q || '';
  tkSearchCol.append(tkSearchIn);

  const tkDateCol = el('div', undefined, 'tt-tkv2-date-col tt-tkv25-date-col');
  tkDateCol.setAttribute('data-tt-tkv2-top-date-field', '1');
  tkDateCol.style.flex = '1 1 0';
  tkDateCol.style.minWidth = '136px';
  tkDateCol.style.display = 'flex';
  const tkDateBox = el('div', undefined, 'tt-tkv25-date-box tt-tkv25-date-box-inline');
  tkDateBox.setAttribute('data-tt-tkv25-date-box', '1');
  tkDateBox.setAttribute('title', 'Ngày sử dụng');
  tkDateBox.style.width = '100%';
  tkDateBox.style.height = '46px';
  tkDateBox.style.minHeight = '44px';
  tkDateBox.style.maxHeight = '48px';

  const tkDateValueLine = el('div', undefined, 'tt-tkv25-date-val-line tt-tkv25-date-val-single');
  tkDateValueLine.style.whiteSpace = 'nowrap';
  const tkCalSvg = createCalendarSvg(doc);
  if (tkCalSvg) tkDateValueLine.append(tkCalSvg);
  const tkDateDisplay = el('span', formatTicketDateDisplayVi(ticketState.globalUseDate) || 'dd/mm/yyyy', 'tt-tkv25-date-display' + (ticketState.globalUseDate ? ' has-val' : ''));
  tkDateDisplay.setAttribute('data-tt-tkv25-date-display', '1');
  tkDateValueLine.append(tkDateDisplay, el('span', '▾', 'tt-tkv25-date-caret'));

  const tkGlobalDateIn = el('input', undefined, 'tt-tkv2-date-input tt-tkv2-top-date-input tt-tkv25-native-date');
  tkGlobalDateIn.type = 'date';
  tkGlobalDateIn.id = 'tt-tkv2-global-use-date';
  tkGlobalDateIn.setAttribute('data-tt-tkv2-global-use-date', '1');
  tkGlobalDateIn.setAttribute('data-ticket-use-date', '1');
  tkGlobalDateIn.setAttribute('aria-label', 'Ngày sử dụng');
  // Chốt [5.1]: NEVER default to today — leave blank until user selects
  tkGlobalDateIn.value = ticketState.globalUseDate || '';

  tkDateBox.append(tkDateValueLine, tkGlobalDateIn);
  tkDateCol.append(tkDateBox);
  tkTopRow.append(tkSearchCol, tkDateCol);

  const dateRemindEl = el('p', '', 'tt-tkv2-date-remind');
  dateRemindEl.setAttribute('data-tt-tkv2-date-remind', '1');
  dateRemindEl.setAttribute('role', 'alert');
  dateRemindEl.hidden = true;

  const clearTicketDateRemind = () => {
    dateRemindEl.hidden = true;
    dateRemindEl.textContent = '';
    tkGlobalDateIn.classList.remove('is-missing-date');
    tkDateBox.classList.remove('is-missing-date');
    tkGlobalDateIn.removeAttribute('aria-invalid');
    for (const box of sec.querySelectorAll('.tt-tkv25-detail-date-box.is-missing-date')) {
      box.classList.remove('is-missing-date');
    }
  };

  const updateAllDateDisplays = (isoDate) => {
    const formatted = formatTicketDateDisplayVi(isoDate);
    tkDateDisplay.textContent = formatted || 'dd/mm/yyyy';
    tkDateDisplay.classList.toggle('has-val', Boolean(formatted));
    for (const disp of sec.querySelectorAll('[data-tt-tkv25-detail-date-display]')) {
      disp.textContent = formatted || 'dd/mm/yyyy';
      disp.classList.toggle('has-val', Boolean(formatted));
    }
  };

  const refreshRowAvailabilityInPlace = () => {
    const todayIso = resolveTodayIso();
    for (const ctrl of renderedRowControllers) {
      const activeUseDate = ticketState.parkUseDate.get(ctrl.parkId) || ticketState.globalUseDate || '';
      const avail = evaluateTicketRowAvailability(ctrl.pr, activeUseDate, todayIso);
      const isExp = Boolean(ctrl.isExpiredToday || avail.isExpired);
      const isClosed = Boolean(!isExp && avail.isClosedSeason);
      const curItem = ticketState.cart.get(ctrl.cartKey);
      const curQty = curItem ? curItem.qty : 0;

      ctrl.rowEl.classList.toggle('is-expired', isExp);
      ctrl.rowEl.classList.toggle('tt-tkv25-row-expired', isExp);
      ctrl.rowEl.classList.toggle('is-closed-season', isClosed);
      ctrl.rowEl.classList.toggle('tt-tkv25-row-closed', isClosed);
      ctrl.rowEl.classList.toggle('selected', curQty > 0);
      if (isExp) ctrl.rowEl.setAttribute('data-tt-tkv25-row-expired', '1');
      else ctrl.rowEl.removeAttribute('data-tt-tkv25-row-expired');
      if (isClosed) ctrl.rowEl.setAttribute('data-tt-tkv25-row-closed', '1');
      else ctrl.rowEl.removeAttribute('data-tt-tkv25-row-closed');

      ctrl.qtyValEl.textContent = String(curQty);
      ctrl.minusBtn.disabled = isExp || curQty <= 0;
      ctrl.plusBtn.disabled = isExp || isClosed;

      if (ctrl.availAlertEl) {
        if (isClosed) {
          ctrl.availAlertEl.textContent = avail.reason || 'Tạm đóng theo giai đoạn — Liên hệ Sales.';
          ctrl.availAlertEl.hidden = false;
        } else if (!ctrl.isExpiredToday && avail.isExpired) {
          ctrl.availAlertEl.textContent = avail.reason || TICKET_V25_EXPIRED_LABEL;
          ctrl.availAlertEl.hidden = false;
        } else {
          ctrl.availAlertEl.textContent = '';
          ctrl.availAlertEl.hidden = true;
        }
      }
    }
  };

  const syncGlobalTicketDate = (nextDateRaw) => {
    const nextDate = String(nextDateRaw || '').trim();
    ticketState.globalUseDate = nextDate;
    if (tkGlobalDateIn.value !== nextDate) tkGlobalDateIn.value = nextDate;
    updateAllDateDisplays(nextDate);
    // T27-M03 [3.2]: Keep 100% selected qty intact when changing useDate (never silently delete)
    for (const item of ticketState.cart.values()) {
      item.useDate = nextDate;
      if (item.parkId) ticketState.parkUseDate.set(item.parkId, nextDate);
    }
    if (ticketState.selectedId) ticketState.parkUseDate.set(ticketState.selectedId, nextDate);
    for (const parkDateIn of sec.querySelectorAll('[data-tt-tkv2-use-date]')) {
      if (parkDateIn.value !== nextDate) parkDateIn.value = nextDate;
    }
    if (nextDate) clearTicketDateRemind();
    refreshRowAvailabilityInPlace();
    if (ticketState.showPreview) {
      renderPreviewMode();
    } else {
      renderCartBar();
    }
  };
  tkGlobalDateIn.onchange = () => syncGlobalTicketDate(tkGlobalDateIn.value);
  tkGlobalDateIn.oninput = () => syncGlobalTicketDate(tkGlobalDateIn.value);

  const hasResolvedTicketUseDate = () => {
    if (String(ticketState.globalUseDate || '').trim()) return true;
    const items = [...ticketState.cart.values()].filter((x) => x && x.qty > 0);
    if (!items.length) return false;
    return items.every((item) => Boolean(String(item.useDate || ticketState.parkUseDate.get(item.parkId) || '').trim()));
  };

  const requireTicketUseDateOrFocus = () => {
    if (hasResolvedTicketUseDate()) return true;
    // Chốt [5.1]: Keep 100% selected ticket quantities, NEVER auto-fill today, scroll+focus+showPicker+remind
    dateRemindEl.textContent = 'Vui lòng chọn Ngày sử dụng * để tiếp tục (toàn bộ số lượng vé đã chọn vẫn được giữ nguyên).';
    dateRemindEl.hidden = false;
    tkGlobalDateIn.classList.add('is-missing-date');
    tkDateBox.classList.add('is-missing-date');
    tkGlobalDateIn.setAttribute('aria-invalid', 'true');
    const detailDateIn = sec.querySelector('[data-tt-tkv25-detail-date-input="1"]');
    const detailDateBox = sec.querySelector('.tt-tkv25-detail-date-box');
    const isDetailFocused = Boolean(overviewChrome.hidden && detailDateIn);
    if (detailDateBox) detailDateBox.classList.add('is-missing-date');
    const focusTarget = isDetailFocused ? detailDateIn : tkGlobalDateIn;
    try {
      focusTarget.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    } catch (_) {}
    try {
      focusTarget.focus?.({ preventScroll: true });
    } catch (_) {
      try { focusTarget.focus?.(); } catch (__) {}
    }
    try {
      if (typeof focusTarget.showPicker === 'function') focusTarget.showPicker();
    } catch (_) {}
    return false;
  };

  // 4. Pastel Pink Compact 2-Row Markup Bar (T28-M02 IMG_04):
  //    Row 1: "Cộng lãi/vé" left + stepper - | 0đ | + right
  //    Row 2: 5 direct quick chips on 1 row (0đ, +20k, +50k, +100k, +200k) — direct replace, NO accumulate
  const mkBar = el('div', undefined, 'tt-markup-bar tt-markup-compact tt-tkv2-markup tt-tkv25-markup tt-tkv25-markup-direct tt-tkv25-markup-2row tt-t27-tk-markup');
  mkBar.setAttribute('data-tt-tkv25-markup-bar', '1');
  mkBar.setAttribute('data-tt-tkv25-direct-presets', '1');
  const mkRow = el('div', undefined, 'tt-markup-row tt-tkv25-markup-row tt-tkv25-markup-line1');
  mkRow.setAttribute('data-tt-tkv25-markup-row', '1');

  const mkLblEl = el('span', 'Cộng lãi/vé', 'tt-markup-lbl tt-tkv25-markup-lbl');
  mkLblEl.setAttribute('data-tt-ticket-markup-label', '1');

  const stepTicketMarkup = (direction) => {
    const presets = MARKUP_PRESETS_TICKET;
    const cur = Math.max(0, Number(ticketState.markup || 0));
    let next = cur;
    if (direction > 0) {
      const higher = presets.find((p) => p > cur);
      next = higher !== undefined ? higher : cur + 20000;
    } else {
      const lower = [...presets].reverse().find((p) => p < cur);
      next = lower !== undefined ? lower : 0;
    }
    tkCmi.setValue(next, { silent: false });
  };

  const mkDecBtn = btn('−', () => stepTicketMarkup(-1), 'tt-tkv2-markup-step tt-tkv25-markup-step');
  mkDecBtn.setAttribute('aria-label', 'Giảm mức cộng lãi');
  mkDecBtn.setAttribute('data-tt-tk-markup-dec', '1');

  const mkIncBtn = btn('+', () => stepTicketMarkup(1), 'tt-tkv2-markup-step tt-tkv25-markup-step');
  mkIncBtn.setAttribute('aria-label', 'Tăng mức cộng lãi');
  mkIncBtn.setAttribute('data-tt-tk-markup-inc', '1');

  const tkCmiHost = el('div', undefined, 'tt-markup-cmi-host tt-tkv25-cmi-host');
  const tkCmi = mountCurrencyMarkupInput(tkCmiHost, {
    doc,
    value: ticketState.markup || 0,
    presets: MARKUP_PRESETS_TICKET,
    showPresets: true,
    placeholder: '0đ',
    ariaLabel: 'Cộng lãi vé vui chơi',
    onChange: (nextVal) => {
      ticketState.markup = Math.max(0, Number(nextVal || 0));
      refreshPricesInPlace();
    }
  });
  detachImg.push(() => {
    tkCmi.destroy();
  });

  // Row 2: 5 direct quick preset chips on 1 horizontal row (0đ / +20k / +50k / +100k / +200k)
  const cmiPresetsEl = tkCmiHost.querySelector('[data-tt-cmi-presets="1"]');
  const mkInputCluster = el('div', undefined, 'tt-tkv25-markup-cluster');
  mkInputCluster.append(mkDecBtn, tkCmiHost, mkIncBtn);
  mkRow.append(mkLblEl, mkInputCluster);
  mkBar.append(mkRow);
  if (cmiPresetsEl) {
    cmiPresetsEl.className = 'tt-cmi-presets tt-tkv25-presets-direct tt-tkv25-markup-line2';
    cmiPresetsEl.setAttribute('data-tt-tkv25-presets-direct', '1');
    cmiPresetsEl.setAttribute('data-tt-tkv25-markup-row', '2');
    cmiPresetsEl.style.display = 'grid';
    cmiPresetsEl.style.gridTemplateColumns = 'repeat(5, minmax(0, 1fr))';
    cmiPresetsEl.style.gap = '5px';
    cmiPresetsEl.style.width = '100%';
    for (const chipBtn of cmiPresetsEl.querySelectorAll('[data-cmi-chip]')) {
      const pVal = Number(chipBtn.getAttribute('data-cmi-chip') || 0);
      chipBtn.textContent = formatCompactMarkupChipLabel(pVal);
    }
    mkBar.append(cmiPresetsEl);
  }

  // 5. 4 Dynamic Group Chips (Tất cả / Sa Pa / Sun World / VinWonders) + Summary Count Row (+ Staff-only Expired Toggle)
  const chipsRow = el('div', undefined, 'tt-tkv25-chips-summary-row');
  const destBar = el('div', undefined, 'tt-tkv2-dest-bar tt-tkv25-chip-bar');
  destBar.setAttribute('data-tt-tkv2-dest-bar', '1');
  const renderDestPills = () => {
    const activeChipCounts = computeActiveChipCounts();
    destBar.replaceChildren();
    const chipSpecs = [
      { key: '', label: `Tất cả (${activeChipCounts.all})` },
      { key: 'Sa Pa', label: `Sa Pa (${activeChipCounts['Sa Pa']})` },
      { key: 'Sun World', label: `Sun World (${activeChipCounts['Sun World']})` },
      { key: 'VinWonders', label: `VinWonders (${activeChipCounts.VinWonders})` }
    ];
    for (const sp of chipSpecs) {
      const isActive = String(ticketState.chipGroup || '') === sp.key;
      const pBtn = btn(sp.label, () => {
        ticketState.chipGroup = sp.key;
        renderDestPills();
        renderV2Content();
      }, isActive ? 'tt-tkv2-pill tt-tkv25-chip active' : 'tt-tkv2-pill tt-tkv25-chip');
      pBtn.setAttribute('data-ticket-group', sp.key);
      pBtn.setAttribute('data-ticket-dest', sp.key);
      pBtn.setAttribute('aria-pressed', String(isActive));
      destBar.append(pBtn);
    }
  };

  const filterSummary = el('p', '', 'p4note tt-ticket-filter-summary tt-tkv25-count-lbl');
  chipsRow.append(destBar, filterSummary);

  // T27-M03 [3.1 B]: Read-only expired tickets toggle strictly for verified internal staff (0-DOM for CTV/ctv_pilot/accountant/viewer/guest)
  if (isInternalStaff) {
    const expiredToggleWrap = el('label', undefined, 'tt-tkv25-expired-toggle-wrap');
    expiredToggleWrap.setAttribute('data-tt-tkv25-expired-toggle-wrap', '1');
    expiredToggleWrap.style.display = 'inline-flex';
    expiredToggleWrap.style.alignItems = 'center';
    expiredToggleWrap.style.gap = '6px';
    expiredToggleWrap.style.fontSize = '.8rem';
    expiredToggleWrap.style.fontWeight = '700';
    expiredToggleWrap.style.color = '#5A6C64';
    expiredToggleWrap.style.cursor = 'pointer';
    const expiredToggleIn = el('input', undefined, 'tt-tkv25-expired-toggle-input');
    expiredToggleIn.type = 'checkbox';
    expiredToggleIn.checked = Boolean(ticketState.showExpiredForStaff);
    expiredToggleIn.setAttribute('data-tt-tkv25-expired-toggle', '1');
    expiredToggleIn.setAttribute('aria-label', TICKET_V25_EXPIRED_TOGGLE_LABEL);
    expiredToggleIn.onchange = async () => {
      const wantsOn = Boolean(expiredToggleIn.checked);
      ticketState.showExpiredForStaff = wantsOn;
      // Render immediately with any already-loaded data so UI responds synchronously (0ms latency)
      normalizedTickets = buildMergedTicketsForCurrentToggle();
      renderDestPills();
      renderV2Content();

      // Lazy-fetch expired tickets from Edge API on first toggle ON (public_bundle strips expired tickets)
      if (wantsOn && !ticketState._expiredTicketsLoaded && !ticketState._expiredTicketsLoading) {
        ticketState._expiredTicketsLoading = true;
        try {
          let fetchedTickets = null;
          const customLoader = ctx.onLoadExpiredTickets || opts.onLoadExpiredTickets;
          if (typeof customLoader === 'function') {
            const res = await customLoader();
            fetchedTickets = Array.isArray(res) ? res : (Array.isArray(res?.tickets) ? res.tickets : null);
          } else if (typeof globalThis.fetch === 'function') {
            const headers = { Accept: 'application/json' };
            try {
              const tokenGetter = opts.getAuthToken || opts.getIdToken || ctx.getAuthToken || globalThis.__ttGetFirebaseIdToken;
              if (typeof tokenGetter === 'function') {
                const tok = await tokenGetter();
                if (tok) headers.Authorization = `Bearer ${tok}`;
              }
            } catch (_) { /* fall back to session cookie */ }
            const resp = await globalThis.fetch('/api/catalog-edge?type=tickets&includeExpired=1&fresh=1', {
              method: 'GET',
              credentials: 'include',
              headers
            });
            if (resp && resp.ok) {
              const json = await resp.json().catch(() => null);
              const rawList = json?.tickets || json?.data?.tickets || (Array.isArray(json) ? json : null);
              if (Array.isArray(rawList)) fetchedTickets = rawList;
            }
          }
          if (Array.isArray(fetchedTickets)) {
            ticketState._expiredRawTickets = fetchedTickets;
            ticketState._expiredTicketsLoaded = true;
            if (ticketState.showExpiredForStaff) {
              normalizedTickets = buildMergedTicketsForCurrentToggle();
              renderDestPills();
              renderV2Content();
            }
          }
        } catch (_) {
          // Fail gracefully to already-loaded tickets
        } finally {
          ticketState._expiredTicketsLoading = false;
        }
      }
    };
    expiredToggleWrap.append(expiredToggleIn, el('span', TICKET_V25_EXPIRED_TOGGLE_LABEL));
    chipsRow.append(expiredToggleWrap);
  }

  controlsRow.append(tkTopRow, mkBar);
  tkToolbar.append(controlsRow, dateRemindEl, chipsRow);
  overviewChrome.append(tkToolbar);

  const mainHost = el('div', undefined, 'tt-tkv2-main tt-tkv25-main');
  const cartBarHost = el('div', undefined, 'tt-tkv2-cart-host tt-tkv25-cart-host');
  sec.append(overviewChrome, mainHost, cartBarHost, makeDynAnchor('tickets:bottom'));

  // Helper: in-place price refresh when ticketMarkup changes (zero re-render, zero scroll jump, keeps open Chi tiết!)
  function refreshPricesInPlace() {
    const mk = Math.max(0, Number(ticketState.markup || 0));
    for (const ctvEl of sec.querySelectorAll('[data-tt-tkv2-row-ctv-base]')) {
      const status = ctvEl.getAttribute('data-tt-tkv2-row-status') || '';
      const base = Number(ctvEl.getAttribute('data-tt-tkv2-row-ctv-base') || 0);
      if (status === 'FREE') {
        ctvEl.textContent = 'Miễn phí (0đ)';
      } else if (status === 'CONFIRMED' && base > 0) {
        ctvEl.textContent = formatVndDot(base + mk);
      } else {
        ctvEl.textContent = 'Chờ Sales xác nhận';
      }
    }
    for (const fromEl of sec.querySelectorAll('[data-tt-tkv2-park-from-base]')) {
      const base = Number(fromEl.getAttribute('data-tt-tkv2-park-from-base') || 0);
      const isExpPark = Boolean(fromEl.closest('[data-tt-tkv25-park-expired="1"]'));
      fromEl.textContent = base > 0 ? `Giá CTV từ ${formatVndDot(base + mk)}` : (isExpPark ? 'Hết hiệu lực' : '');
    }
    for (const miniVal of sec.querySelectorAll('[data-tt-tkv25-detail-markup-val]')) {
      if (miniVal.tagName === 'INPUT') miniVal.value = formatVndDot(mk);
      else miniVal.textContent = formatVndDot(mk);
    }
    for (const miniChip of sec.querySelectorAll('[data-tt-tkv25-detail-preset]')) {
      const pVal = Number(miniChip.getAttribute('data-tt-tkv25-detail-preset') || 0);
      miniChip.classList.toggle('is-active', pVal === mk);
      miniChip.setAttribute('aria-pressed', String(pVal === mk));
    }
    if (ticketState.showPreview) {
      renderPreviewMode();
    } else {
      renderCartBar();
    }
  }

  const ensureMirrorLoaded = (tk) => {
    if (!tk || !tk.mirrorDocId || typeof opts.loadTicketMirror !== 'function') return;
    if (state.ticketMirrorCache.has(tk.id)) return;
    state.ticketMirrorCache.set(tk.id, null);
    Promise.resolve(opts.loadTicketMirror(tk.mirrorDocId)).then((mDoc) => {
      if (!mDoc) return;
      state.ticketMirrorCache.set(tk.id, mDoc);
      // T27-M03 anti-race condition: NEVER overwrite tk.prices with mirror hydration when tk.prices already has rows
      if (Array.isArray(tk.prices) && tk.prices.length > 0) return;
      const norm = normalizeSheetMirrorPayload(mDoc?.sheetMirror || mDoc);
      const extracted = extractTicketPriceRowsFromMirror(norm, tk);
      if (extracted.length) {
        ticketState.mirrorRowsCache.set(tk.id, extracted);
        renderDestPills();
        renderV2Content();
      }
    }).catch(() => {});
  };

  const removeUnavailableCartItems = () => {
    const todayIso = resolveTodayIso();
    const affectedParkIds = new Set();
    for (const [k, item] of [...ticketState.cart.entries()]) {
      const avail = evaluateTicketRowAvailability(item, item.useDate || ticketState.globalUseDate || '', todayIso);
      if (avail.isClosedSeason || avail.isExpired) {
        ticketState.cart.delete(k);
        if (item.parkId) affectedParkIds.add(item.parkId);
      }
    }
    refreshRowAvailabilityInPlace();
    for (const pid of affectedParkIds) {
      const parkObj = normalizedTickets.find((t) => t.id === pid);
      const parkCardBadge = sec.querySelector(`[data-tt-tkv2-park="${String(pid)}"] [data-tt-tkv25-park-count-badge]`);
      if (parkCardBadge && parkObj) {
        const parkTotal = [...ticketState.cart.values()]
          .filter((x) => x.parkId === pid)
          .reduce((acc, x) => acc + x.qty, 0);
        const activeCount = getTicketRowsForPark(parkObj, { includeExpired: false }).length;
        if (parkTotal > 0) {
          parkCardBadge.textContent = `Đã chọn ${parkTotal}`;
          parkCardBadge.className = 'tt-tkv2-park-picked';
        } else {
          parkCardBadge.textContent = activeCount > 0 ? `${activeCount} loại vé` : 'Hết hiệu lực';
          parkCardBadge.className = 'tt-tkv2-park-count';
        }
      }
    }
    if (ticketState.showPreview) {
      renderPreviewMode();
    } else {
      renderCartBar();
    }
  };

  const addCurrentCartToSharedCart = (feedbackEl = null, feedbackBtn = null) => {
    if (!requireTicketUseDateOrFocus()) return false;
    const freshSummary = computeTicketCartSummary([...ticketState.cart.values()], {
      markup: ticketState.markup,
      todayIso: resolveTodayIso()
    });
    if (freshSummary.hasClosedSeasonBlocked || freshSummary.hasExpiredBlocked) {
      if (feedbackEl) {
        feedbackEl.textContent = 'Không thể thêm vào giỏ khi còn vé tạm đóng hoặc hết hiệu lực theo ngày đã chọn.';
      }
      return false;
    }
    if (!freshSummary.lines.length) return false;
    const scopeKey = resolveServiceCartScopeKey(getEffectiveUser?.());
    for (const ln of freshSummary.lines) {
      const parkObj = normalizedTickets.find((t) => t.id === ln.parkId) || null;
      const effDate = String(ln.useDate || ticketState.globalUseDate || '').trim();
      const isFree = ln.priceStatus === 'FREE';
      const hasPrice = Boolean(!isFree && ln.lineTotal !== null && ln.lineTotal > 0);
      addServiceToSharedCart({
        serviceType: 'ticket',
        productId: ln.parkId || '',
        productName: `${ln.parkTitle} — ${ln.label}`,
        roomOrVariant: ln.group || '',
        useDate: effDate,
        checkIn: effDate,
        validFrom: parkObj?.validFrom || '',
        validTo: parkObj?.validTo || '',
        stopSaleDates: parkObj?.stopSaleDates || [],
        qty: ln.qty,
        paxSummary: `${ln.qty} vé`,
        unitPriceVnd: hasPrice && ln.unitCtvPrice ? Math.round(ln.unitCtvPrice) : null,
        totalVnd: hasPrice ? Math.round(ln.lineTotal) : null,
        markupVnd: isFree ? 0 : Math.max(0, Number(ticketState.markup || 0)),
        priceConfirmed: hasPrice,
        priceStatusLabel: isFree ? 'Miễn phí (0đ)' : (hasPrice ? '' : 'Cần Sales kiểm'),
        notes: ln.note || ''
      }, { scopeKey });
    }
    if (feedbackEl) {
      feedbackEl.textContent = `Đã thêm ${freshSummary.lines.length} loại vé vào giỏ dịch vụ chung.`;
    }
    if (feedbackBtn) {
      const prevTxt = feedbackBtn.textContent;
      feedbackBtn.textContent = 'Đã thêm vào giỏ';
      setTimeout(() => { feedbackBtn.textContent = prevTxt; }, 1400);
    }
    return true;
  };

  const buildParkActionButtons = (tk, sellableRows, getParkMirrorNorm) => {
    const pActs = el('div', undefined, 'p4controls tt-tkv2-park-acts tt-tkv25-park-acts');
    const isParkAllExpired = !Array.isArray(sellableRows) || sellableRows.length === 0;
    const copyBtn = btn('Sao chép báo giá', () => {
      if (isParkAllExpired) return;
      const todayIso = resolveTodayIso();
      const parkSelected = [...ticketState.cart.values()].filter((x) => x.parkId === tk.id && x.qty > 0);
      const lines = [`BÁO GIÁ VÉ VUI CHƠI · ${tk.title}`, tk.destination ? `Địa điểm: ${tk.destination}` : ''];
      const parkDate = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || parkSelected.find((x) => x.useDate)?.useDate || '';
      if (parkDate) lines.push(`Ngày sử dụng vé: ${formatTicketDateDisplayVi(parkDate)}`);
      if (parkSelected.length) {
        const parkSum = computeTicketCartSummary(parkSelected, { markup: ticketState.markup, todayIso });
        for (const ln of parkSum.lines) {
          if (ln.availabilityStatus === 'EXPIRED' || ln.availabilityStatus === 'CLOSED_SEASON') continue;
          const pTxt = ln.priceStatus === 'FREE'
            ? 'Miễn phí (0đ)'
            : (ln.unitCtvPrice !== null ? `${formatVndDot(ln.unitCtvPrice)}/vé` : 'Chờ Sales xác nhận');
          const subTxt = ln.lineTotal !== null ? ` = ${formatVndDot(ln.lineTotal)}` : '';
          lines.push(`- ${ln.label} × ${ln.qty}: ${pTxt}${subTxt}`);
          const dNote = resolveTicketRowDetailNote(ln);
          if (dNote) lines.push(`  Chi tiết gói: ${dNote.replace(/\n+/g, ' | ')}`);
          if (ln.note) lines.push(`  Ghi chú vé: ${ln.note}`);
        }
        if (parkSum.confirmedTotal !== null && parkSum.hasPriced) {
          lines.push(`${parkSum.summaryLabel}: ${formatVndDot(parkSum.confirmedTotal)}`);
        }
      } else {
        for (const pr of sellableRows) {
          if (evaluateTicketRowAvailability(pr, parkDate, todayIso).isExpired) continue;
          const eff = resolveEffectiveCtv(pr);
          const pTxt = eff.priceStatus === 'FREE'
            ? 'Miễn phí (0đ)'
            : (eff.ctvPrice !== null ? formatVndDot(eff.ctvPrice + ticketState.markup) : 'Chờ Sales xác nhận');
          lines.push(`- ${pr.label || 'Vé'}: ${pTxt}`);
          const dNote = resolveTicketRowDetailNote(pr);
          if (dNote) lines.push(`  Chi tiết gói: ${dNote.replace(/\n+/g, ' | ')}`);
        }
      }
      const { fullNotes } = extractParkQuickNotes(tk, getParkMirrorNorm());
      if (fullNotes.length) {
        lines.push('Lưu ý khu vé:');
        for (const fn of fullNotes) lines.push(`  - ${fn.replace(/\n+/g, ' | ')}`);
      }
      const shareUrl = buildCanonicalProductUrl('tickets', tk.id);
      if (shareUrl) lines.push(`Link bảng giá vé: ${shareUrl}`);
      lines.push('', CLOSING);
      opts.onCopy?.(lines.filter(Boolean).join('\n'));
    }, 'action p4primary tt-tkv25-act-copy');
    if (isParkAllExpired) {
      copyBtn.disabled = true;
      copyBtn.setAttribute('aria-disabled', 'true');
      copyBtn.setAttribute('data-tt-expired-locked', '1');
    }

    const pdfBtn = btn('Xuất PDF', () => {
      if (isParkAllExpired) return;
      const todayIso = resolveTodayIso();
      const parkDate = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '';
      const parkSelected = [...ticketState.cart.values()].filter((x) => {
        if (x.parkId !== tk.id || x.qty <= 0) return false;
        const av = evaluateTicketRowAvailability(x, x.useDate || parkDate, todayIso);
        return !av.isExpired && !av.isClosedSeason;
      });
      const sourceRows = parkSelected.length
        ? parkSelected
        : sellableRows.filter((pr) => !evaluateTicketRowAvailability(pr, parkDate, todayIso).isExpired);
      const pdfRows = sourceRows.map((pr) => {
        const eff = resolveEffectiveCtv(pr);
        const qtySuffix = pr.qty > 0 ? ` (×${pr.qty})` : '';
        return {
          label: `${pr.label || 'Vé'}${qtySuffix}`,
          retailPrice: Number(pr.publicPrice ?? pr.retailPrice ?? 0),
          sellingPrice: eff.priceStatus === 'FREE'
            ? 0
            : (eff.ctvPrice !== null && eff.ctvPrice > 0 ? eff.ctvPrice + ticketState.markup : 0),
          isFree: eff.priceStatus === 'FREE',
          unit: pr.unit || 'vé',
          note: resolveTicketRowDetailNote(pr)
        };
      });
      const selectedNotes = [];
      for (const pr of sourceRows) {
        const dNote = resolveTicketRowDetailNote(pr);
        const cNote = String(pr.note || '').trim();
        if (dNote) selectedNotes.push(`${pr.label || 'Vé'}: ${dNote.replace(/\n+/g, ' | ')}`);
        if (cNote) selectedNotes.push(`Ghi chú (${pr.label || 'Vé'}): ${cNote}`);
      }
      const { fullNotes } = extractParkQuickNotes(tk, getParkMirrorNorm());
      openGenericPdfExport?.({
        kind: 'ticket',
        title: tk.title || 'Bảng giá vé vui chơi',
        subtitle: tk.destination || '',
        destination: tk.destination || '',
        rows: pdfRows,
        notes: [...selectedNotes, ...fullNotes].filter(Boolean)
      });
    }, 'action soft tt-tkv25-act-pdf');
    pdfBtn.setAttribute('data-tt-export-ticket-pdf', '1');
    if (isParkAllExpired) {
      pdfBtn.disabled = true;
      pdfBtn.setAttribute('aria-disabled', 'true');
      pdfBtn.setAttribute('data-tt-expired-locked', '1');
    }

    const linkBtn = btn('Sao chép liên kết', () => {
      const shareUrl = buildCanonicalProductUrl('tickets', tk.id);
      if (shareUrl) opts.onCopy?.(shareUrl);
    }, 'action soft tt-tkv25-act-link');

    const askSalesParkBtn = btn('Hỏi vé với Sales', () => {
      if (isParkAllExpired) return;
      opts.onAskSales?.(buildTicketAskPayload(tk));
    }, 'action soft tt-tkv25-act-sales');
    if (isParkAllExpired) {
      askSalesParkBtn.disabled = true;
      askSalesParkBtn.setAttribute('aria-disabled', 'true');
      askSalesParkBtn.setAttribute('data-tt-expired-locked', '1');
    }

    pActs.append(copyBtn, askSalesParkBtn, pdfBtn, linkBtn);
    return pActs;
  };

  const renderParkTicketRows = (tk, container, { isMobile = false } = {}) => {
    container.replaceChildren();
    renderedRowControllers = [];
    ensureMirrorLoaded(tk);
    const todayIso = resolveTodayIso();
    const includeExpiredRows = Boolean(isInternalStaff && ticketState.showExpiredForStaff);
    const activeRows = getTicketRowsForPark(tk, { includeExpired: false });
    const rows = getTicketRowsForPark(tk, { includeExpired: includeExpiredRows });
    const parkNeedsDate = Boolean(tk.requiresUseDate) || activeRows.some((r) => Boolean(r.requiresUseDate) || detectTicketRequiresUseDate(r));
    const getParkMirrorNorm = () => {
      const cm = state.ticketMirrorCache.get(tk.id);
      return cm ? normalizeSheetMirrorPayload(cm?.sheetMirror || cm) : null;
    };

    // Mobile Detail Back button (M02-02 / M02-04: "< Vé vui chơi")
    if (isMobile) {
      const backBtn = btn('‹ Vé vui chơi', () => {
        ticketState.selectedId = null;
        emitStateChange();
        renderV2Content();
      }, 'tt-tkv25-back-btn');
      backBtn.setAttribute('data-tt-tkv25-back', '1');
      container.append(backBtn);
    }

    const pHead = el('div', undefined, 'tt-tkv2-park-head tt-tkv25-park-head');
    const pInfo = el('div', undefined, 'tt-tkv2-park-info tt-tkv25-park-info');
    const tkThumbUrl = normalizeMediaUrl(tk.thumbnail || '');
    if (tkThumbUrl) {
      const tkThumbWrap = el('div', undefined, parkThumbClass);
      const tkImg = el('img');
      tkImg.src = tkThumbUrl;
      tkImg.alt = tk.title || 'Ảnh vé vui chơi';
      tkImg.loading = 'lazy';
      tkImg.decoding = 'async';
      tkImg.style.width = '88px';
      tkImg.style.height = '60px';
      tkImg.style.objectFit = 'cover';
      tkImg.style.borderRadius = '8px';
      tkImg.style.marginBottom = '6px';
      tkImg.onerror = () => { tkThumbWrap.remove(); };
      tkThumbWrap.append(tkImg);
      pInfo.append(tkThumbWrap);
    }

    const parkEyebrowText = isMobile
      ? `${String(tk.destination || 'VÉ VUI CHƠI').toUpperCase()}${activeRows.length ? ` · ${activeRows.length} loại vé` : ''}`
      : String(tk.destination || 'VÉ VUI CHƠI').toUpperCase();
    pInfo.append(
      el('span', parkEyebrowText, 'tt-eyebrow-dark tt-tkv25-park-eyebrow'),
      el('h3', tk.title || 'Bảng giá vé', 'tt-tkv2-park-title tt-tkv25-park-title')
    );

    const pCountRight = el('span', activeRows.length ? `${activeRows.length} loại vé` : 'Hết hiệu lực', 'tt-tkv25-park-head-count');
    pHead.append(pInfo);
    if (!isMobile) pHead.append(pCountRight);
    container.append(pHead);

    const pActs = buildParkActionButtons(tk, activeRows, getParkMirrorNorm);
    if (!isMobile) {
      container.append(pActs);
    }

    // Mobile Detail Compact controls: inline Date pill (SVG + dd/mm/yyyy + caret) + 2-Row Cộng lãi/vé (0đ / +20k / +50k / +100k / +200k)
    if (isMobile) {
      const mobControls = el('div', undefined, 'tt-tkv25-detail-controls tt-t27-detail-controls');
      mobControls.setAttribute('data-tt-tkv25-detail-controls', '1');

      const dBox = el('div', undefined, 'tt-tkv25-date-box tt-tkv25-date-box-inline tt-tkv25-detail-date-box');
      dBox.setAttribute('title', 'Ngày sử dụng');
      const curDateVal = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '';
      const dValLine = el('div', undefined, 'tt-tkv25-date-val-line tt-tkv25-date-val-single');
      dValLine.style.whiteSpace = 'nowrap';
      const dCalSvg = createCalendarSvg(doc);
      if (dCalSvg) dValLine.append(dCalSvg);
      const dDisp = el('span', formatTicketDateDisplayVi(curDateVal) || 'dd/mm/yyyy', 'tt-tkv25-date-display' + (curDateVal ? ' has-val' : ''));
      dDisp.setAttribute('data-tt-tkv25-detail-date-display', '1');
      dValLine.append(dDisp, el('span', '▾', 'tt-tkv25-date-caret'));
      const dIn = el('input', undefined, 'tt-tkv2-date-input tt-tkv25-native-date');
      dIn.type = 'date';
      dIn.value = curDateVal;
      dIn.setAttribute('data-tt-tkv2-use-date', String(tk.id || ''));
      dIn.setAttribute('data-tt-tkv25-detail-date-input', '1');
      dIn.setAttribute('aria-label', 'Ngày sử dụng');
      dIn.onchange = () => syncGlobalTicketDate(dIn.value);
      dIn.oninput = () => syncGlobalTicketDate(dIn.value);
      dBox.append(dValLine, dIn);

      const mBox = el('div', undefined, 'tt-tkv25-detail-markup-box tt-tkv25-detail-markup-direct');
      mBox.append(el('span', 'Cộng lãi/vé', 'tt-tkv25-detail-markup-lbl'));
      const mLine = el('div', undefined, 'tt-tkv25-detail-markup-line');
      const mDec = btn('−', () => stepTicketMarkup(-1), 'tt-tkv25-mini-step');
      mDec.setAttribute('aria-label', 'Giảm cộng lãi');
      const mVal = el('input', undefined, 'tt-tkv25-detail-markup-val');
      mVal.type = 'text';
      mVal.inputMode = 'numeric';
      mVal.value = formatVndDot(ticketState.markup || 0);
      mVal.setAttribute('aria-label', 'Cộng lãi mỗi vé');
      mVal.setAttribute('data-tt-tkv25-detail-markup-val', '1');
      mVal.style.width = '84px';
      mVal.style.textAlign = 'center';
      mVal.style.border = '0';
      mVal.style.background = 'transparent';
      mVal.style.fontWeight = '800';
      mVal.onchange = () => tkCmi.setValue(mVal.value, { silent: false });
      const mInc = btn('+', () => stepTicketMarkup(1), 'tt-tkv25-mini-step');
      mInc.setAttribute('aria-label', 'Tăng cộng lãi');
      mLine.append(mDec, mVal, mInc);
      mBox.append(mLine);

      const mPresetsDirect = el('div', undefined, 'tt-cmi-presets tt-tkv25-detail-presets-direct');
      mPresetsDirect.setAttribute('data-tt-tkv25-detail-presets-direct', '1');
      mPresetsDirect.style.display = 'grid';
      mPresetsDirect.style.gridTemplateColumns = 'repeat(5, minmax(0, 1fr))';
      mPresetsDirect.style.gap = '5px';
      mPresetsDirect.style.gridColumn = '1 / -1';
      for (const pVal of MARKUP_PRESETS_TICKET) {
        const chip = btn(formatCompactMarkupChipLabel(pVal), (ev) => {
          ev.stopPropagation();
          tkCmi.setValue(pVal, { silent: false });
        }, 'tt-cmi-preset-chip' + (ticketState.markup === pVal ? ' is-active' : ''));
        chip.setAttribute('data-tt-tkv25-detail-preset', String(pVal));
        chip.setAttribute('aria-pressed', String(ticketState.markup === pVal));
        mPresetsDirect.append(chip);
      }
      mobControls.append(dBox, mBox, mPresetsDirect);
      container.append(mobControls);
    } else if (parkNeedsDate) {
      // Desktop: keep a clean synced date hook if park requires useDate
      const dateWrap = el('div', undefined, 'tt-tkv2-date-wrap tt-tkv25-park-date-hint');
      const dateLbl = el('label', 'Ngày sử dụng (bắt buộc để tính tổng):', 'tt-tkv2-date-lbl');
      const dateIn = el('input', undefined, 'tt-tkv2-date-input');
      dateIn.type = 'date';
      dateIn.setAttribute('data-tt-tkv2-use-date', String(tk.id || ''));
      dateIn.value = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '';
      dateIn.onchange = () => syncGlobalTicketDate(dateIn.value);
      dateWrap.append(dateLbl, dateIn);
      container.append(dateWrap);
    }

    if (isMobile) {
      container.append(el('h4', 'Chọn loại vé', 'tt-tkv25-choose-heading'));
    }

    // Prepare park general notes toggle callback so empty row "Chi tiết" link can open it cleanly
    let openParkGeneralNotesFn = null;

    const listBox = guardPrice(el('div', undefined, 'tt-tkv2-rows tt-tkv25-rows'));
    if (!rows.length) {
      listBox.append(el('p', tk.shortDesc || 'Chưa có hạng vé hiển thị. Nhắn Sales để nhận giá mới nhất.', 'p4note'));
    } else {
      let lastGroup = '';
      rows.forEach((pr, idx) => {
        const grp = String(pr.group || '').trim();
        if (grp && grp !== lastGroup) {
          listBox.append(el('div', grp, 'tt-tkv2-group-hdr'));
          lastGroup = grp;
        }
        const cartKey = makeCartKey(tk.id, pr, idx);
        const existing = ticketState.cart.get(cartKey);
        const curQty = existing ? existing.qty : 0;
        const eff = resolveEffectiveCtv(pr);
        const pubVal = pr.publicPrice !== undefined ? pr.publicPrice : (Number(pr.retailPrice || 0) > 0 ? Number(pr.retailPrice) : null);
        const threshold = pr.audienceThreshold || extractAudienceThreshold(pr.label, pr.condition, `${tk.title || ''} ${tk.parkGroupKey || ''}`);
        const rowNeedsDate = parkNeedsDate || Boolean(pr.requiresUseDate);
        const activeUseDate = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '';
        const availToday = evaluateTicketRowAvailability(pr, '', todayIso);
        const availCurrent = evaluateTicketRowAvailability(pr, activeUseDate, todayIso);
        const isExpiredToday = availToday.isExpired;
        const isRowExpired = isExpiredToday || availCurrent.isExpired;
        const isRowClosed = !isRowExpired && availCurrent.isClosedSeason;

        // [2.2 A]: Verbatim GHI CHÚ resolved strictly per-row via Wave 0 helper
        const rowDetailText = resolveTicketRowDetailNote(pr);
        const isOpen = ticketState.expandedDetails.has(cartKey);

        const rowClasses = [
          'tt-tkv2-row',
          'tt-tkv25-row',
          curQty > 0 ? 'selected' : '',
          isRowExpired ? 'is-expired tt-tkv25-row-expired' : '',
          isRowClosed ? 'is-closed-season tt-tkv25-row-closed' : ''
        ].filter(Boolean).join(' ');
        const rowEl = el('div', undefined, rowClasses);
        rowEl.setAttribute('data-tt-tkv2-row', cartKey);
        if (isRowExpired) {
          rowEl.setAttribute('data-tt-tkv25-row-expired', '1');
          rowEl.style.opacity = '0.62';
        }
        if (isRowClosed) {
          rowEl.setAttribute('data-tt-tkv25-row-closed', '1');
        }

        const infoCol = el('div', undefined, 'tt-tkv2-row-info tt-tkv25-row-info');
        const titleLine = el('div', pr.label || 'Giá vé', 'tt-tkv2-row-title tt-tkv25-row-title');
        infoCol.append(titleLine);

        // [2.2 A] & M02-04: Small inline "Chi tiết ›" button directly under EVERY ticket row's name
        const detailBtn = el('button', undefined, 'tt-tkv2-detail-link tt-tkv25-detail-toggle');
        detailBtn.type = 'button';
        detailBtn.setAttribute('data-tt-tkv2-detail-toggle', cartKey);
        detailBtn.setAttribute('aria-expanded', String(isOpen));
        const detailLblSpan = el('span', isOpen ? 'Thu gọn' : 'Chi tiết', 'tt-tkv25-detail-lbl');
        const arrowSpan = el('span', isOpen ? '▴' : '›', 'tt-tkv2-detail-arrow');
        detailBtn.append(detailLblSpan, arrowSpan);
        infoCol.append(detailBtn);

        const metaLine = el('div', undefined, 'tt-tkv2-row-meta');
        if (isExpiredToday) {
          const expTag = el('span', TICKET_V25_EXPIRED_LABEL, 'tt-tkv2-tag warn tt-tkv25-tag-expired');
          expTag.setAttribute('data-tt-tkv25-expired-badge', '1');
          metaLine.append(expTag);
        }
        if (threshold) metaLine.append(el('span', threshold, 'tt-tkv2-tag'));
        if (pr.timeSlot) metaLine.append(el('span', pr.timeSlot, 'tt-tkv2-tag'));
        if (rowNeedsDate) metaLine.append(el('span', 'Theo ngày sử dụng', 'tt-tkv2-tag warn'));
        if (metaLine.childElementCount) infoCol.append(metaLine);

        // Live availability alert (CLOSED_SEASON or expired-by-use-date)
        const availAlertEl = el('div', '', 'tt-tkv25-row-avail-alert');
        availAlertEl.setAttribute('data-tt-tkv25-row-avail-alert', cartKey);
        availAlertEl.setAttribute('role', 'alert');
        availAlertEl.style.color = '#B91C1C';
        availAlertEl.style.fontSize = '.78rem';
        availAlertEl.style.fontWeight = '750';
        availAlertEl.style.marginTop = '4px';
        if (isRowClosed) {
          availAlertEl.textContent = availCurrent.reason || 'Tạm đóng theo giai đoạn — Liên hệ Sales.';
          availAlertEl.hidden = false;
        } else if (!isExpiredToday && availCurrent.isExpired) {
          availAlertEl.textContent = availCurrent.reason || TICKET_V25_EXPIRED_LABEL;
          availAlertEl.hidden = false;
        } else {
          availAlertEl.hidden = true;
        }
        infoCol.append(availAlertEl);

        // Price pair (CTV vs Công bố) — preserves .tt-ticket-price-pair & data-ticket-price-pair="1"
        const pricePair = el('div', undefined, `tt-tkv2-price-pair ${pricePairClass} tt-tkv25-price-pair`);
        pricePair.setAttribute(pricePairAttr, '1');

        const ctvCol = el('div', undefined, 'tt-tkv2-price-col ctv');
        ctvCol.append(el('span', 'Giá CTV', 'tt-tkv2-price-lbl'));
        const ctvTxt = eff.priceStatus === 'FREE'
          ? 'Miễn phí (0đ)'
          : (eff.ctvPrice !== null ? formatVndDot(eff.ctvPrice + ticketState.markup) : 'Chờ Sales xác nhận');
        const ctvValEl = el('strong', ctvTxt, 'tt-tkv2-price-val' + (eff.priceStatus === 'CONFIRM_SALES' ? ' pending' : ''));
        ctvValEl.setAttribute('data-tt-tkv2-row-ctv-base', String(eff.ctvPrice ?? ''));
        ctvValEl.setAttribute('data-tt-tkv2-row-status', eff.priceStatus);
        ctvCol.append(ctvValEl);

        const pubCol = el('div', undefined, 'tt-tkv2-price-col pub');
        pubCol.append(el('span', 'Giá công bố', 'tt-tkv2-price-lbl'));
        pubCol.append(el('strong', pubVal ? formatVndDot(pubVal) : '—', 'tt-tkv2-price-val'));
        pricePair.append(ctvCol, pubCol);

        // Quantity Stepper
        const qtyCol = el('div', undefined, 'tt-tkv2-qty-ctrl tt-tkv25-qty-ctrl');
        const updateQty = (delta) => {
          const liveUseDate = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '';
          const liveAvail = evaluateTicketRowAvailability(pr, liveUseDate, resolveTodayIso());
          // T27-M03 [3.1 B]: Hard-lock expired rows (cannot add or mutate cart)
          if (isExpiredToday || liveAvail.isExpired) return;
          // T27-M03 [3.2]: Block adding new qty on closed-season rows (decrement allowed to remove)
          if (delta > 0 && liveAvail.isClosedSeason) return;

          const prev = ticketState.cart.get(cartKey);
          const nextQty = Math.max(0, (prev ? prev.qty : 0) + delta);
          if (nextQty <= 0) {
            ticketState.cart.delete(cartKey);
          } else {
            ticketState.cart.set(cartKey, {
              key: cartKey,
              parkId: tk.id,
              parkTitle: tk.title || 'Vé vui chơi',
              destination: tk.destination || '',
              group: grp,
              label: pr.label || 'Giá vé',
              variant: pr.variant || '',
              timeSlot: pr.timeSlot || '',
              audienceThreshold: threshold,
              condition: rowDetailText,
              detailNote: rowDetailText,
              applyPeriodRaw: pr.applyPeriodRaw || pr.applyPeriod || '',
              validFrom: pr.validFrom || availToday.validFrom || '',
              validTo: pr.validTo || availToday.validTo || '',
              isExpiredSource: Boolean(pr.isExpiredSource || pr.isExpired),
              blackoutMonths: Array.isArray(pr.blackoutMonths) && pr.blackoutMonths.length
                ? [...pr.blackoutMonths]
                : [...(availToday.blackoutMonths || [])],
              ctvPrice: eff.ctvPrice,
              publicPrice: pubVal,
              priceStatus: eff.priceStatus,
              requiresUseDate: rowNeedsDate,
              useDate: liveUseDate,
              qty: nextQty,
              note: prev?.note || ''
            });
          }
          qtyValEl.textContent = String(nextQty);
          minusBtn.disabled = isExpiredToday || liveAvail.isExpired || nextQty <= 0;
          rowEl.classList.toggle('selected', nextQty > 0);
          // Update park badge count on left list card in-place (zero re-render)
          const parkCardBadge = sec.querySelector(`[data-tt-tkv2-park="${String(tk.id || '')}"] [data-tt-tkv25-park-count-badge]`);
          if (parkCardBadge) {
            const parkTotal = [...ticketState.cart.values()]
              .filter((x) => x.parkId === tk.id)
              .reduce((acc, x) => acc + x.qty, 0);
            if (parkTotal > 0) {
              parkCardBadge.textContent = `Đã chọn ${parkTotal}`;
              parkCardBadge.className = 'tt-tkv2-park-picked';
            } else {
              parkCardBadge.textContent = activeRows.length ? `${activeRows.length} loại vé` : 'Hết hiệu lực';
              parkCardBadge.className = 'tt-tkv2-park-count';
            }
          }
          renderCartBar();
        };
        const minusBtn = btn('−', () => updateQty(-1), 'tt-tkv2-qty-btn');
        minusBtn.setAttribute('aria-label', `Giảm số lượng ${pr.label}`);
        minusBtn.disabled = isRowExpired || curQty <= 0;
        const qtyValEl = el('span', String(curQty), 'tt-tkv2-qty-val');
        qtyValEl.setAttribute('data-tt-tkv2-qty', cartKey);
        const plusBtn = btn('+', () => updateQty(1), 'tt-tkv2-qty-btn');
        plusBtn.setAttribute('aria-label', `Tăng số lượng ${pr.label}`);
        plusBtn.setAttribute('data-tt-tkv2-add', cartKey);
        plusBtn.disabled = isRowExpired || isRowClosed;
        qtyCol.append(minusBtn, qtyValEl, plusBtn);

        renderedRowControllers.push({
          parkId: tk.id,
          pr,
          cartKey,
          rowEl,
          availAlertEl,
          minusBtn,
          plusBtn,
          qtyValEl,
          isExpiredToday
        });

        // [2.2 A] & M02-04: Inline full-width detail drawer right inside this row (auto height, no modal, no scroll jump)
        const detailBody = el('div', undefined, 'tt-tkv2-detail-body tt-tkv2-row-cond tt-tkv25-detail-body');
        detailBody.setAttribute('data-tt-tkv2-detail-body', cartKey);
        detailBody.hidden = !isOpen;
        if (rowDetailText) {
          detailBody.textContent = rowDetailText;
        } else {
          detailBody.classList.add('is-empty-note');
          detailBody.append(
            el('span', TICKET_V25_EMPTY_NOTE_LABEL, 'tt-tkv25-empty-note-text'),
            doc.createTextNode(' · '),
            btn('Xem Điều kiện / Ghi chú chung', (ev) => {
              ev.stopPropagation();
              openParkGeneralNotesFn?.();
            }, 'tt-tkv25-open-general-link')
          );
        }

        detailBtn.onclick = (ev) => {
          ev.stopPropagation();
          const nextOpen = !ticketState.expandedDetails.has(cartKey);
          if (nextOpen) ticketState.expandedDetails.add(cartKey);
          else ticketState.expandedDetails.delete(cartKey);
          detailBody.hidden = !nextOpen;
          detailBtn.setAttribute('aria-expanded', String(nextOpen));
          detailLblSpan.textContent = nextOpen ? 'Thu gọn' : 'Chi tiết';
          arrowSpan.textContent = nextOpen ? '▴' : '›';
        };

        rowEl.append(infoCol, pricePair, qtyCol, detailBody);
        listBox.append(rowEl);
      });
    }
    container.append(listBox);

    // Park-level "Điều kiện / Ghi chú chung" at bottom (strictly scoped to this park, never mixed with row GHI CHÚ)
    const cachedMirror = state.ticketMirrorCache.get(tk.id);
    const mirrorNorm = cachedMirror ? normalizeSheetMirrorPayload(cachedMirror?.sheetMirror || cachedMirror) : null;
    const rawMirrorTextBlocks = Array.isArray(mirrorNorm?.blocks)
      ? mirrorNorm.blocks.filter((b) => b && b.type === 'text_block' && Array.isArray(b.lines) && b.lines.length)
      : [];
    // Deduplicate lines inside mirror text_blocks (guards against raw 8x repeated GAS mirror docs)
    const mirrorTextBlocks = [];
    const seenMirrorBlockKeys = new Set();
    const mirrorRenderedTexts = [];
    for (const blk of rawMirrorTextBlocks) {
      const cleanedLines = [];
      const seenBlkLine = new Set();
      for (const ln of blk.lines) {
        const rawT = typeof ln === 'string' ? ln : (ln && typeof ln === 'object' ? (ln.t ?? ln.text ?? '') : '');
        const dedupedT = dedupeMultilineNoteText(rawT);
        if (!dedupedT) continue;
        const lk = normalize(dedupedT);
        if (!lk || seenBlkLine.has(lk)) continue;
        seenBlkLine.add(lk);
        cleanedLines.push(typeof ln === 'object' && ln !== null ? { ...ln, t: dedupedT } : dedupedT);
      }
      if (!cleanedLines.length) continue;
      const joinedText = cleanedLines.map((l) => (typeof l === 'string' ? l : l.t)).join('\n');
      const bk = normalize(joinedText);
      if (!bk || seenMirrorBlockKeys.has(bk)) continue;
      seenMirrorBlockKeys.add(bk);
      mirrorTextBlocks.push({ ...blk, lines: cleanedLines });
      mirrorRenderedTexts.push(joinedText);
    }

    const { quickSummary, fullNotes } = extractParkQuickNotes(tk, mirrorNorm);
    const tkOnlyNotes = mirrorTextBlocks.length
      ? extractParkQuickNotes(tk, null).fullNotes
      : fullNotes;
    const extraNonMirrorNotes = mirrorTextBlocks.length
      ? dedupeTicketNotesList([...mirrorRenderedTexts, ...tkOnlyNotes]).filter(
        (n) => !mirrorRenderedTexts.some((mt) => normalize(mt) === normalize(n) || normalize(mt).includes(normalize(n)))
      )
      : fullNotes;

    const parkNotesKey = String(tk.id || tk.parkGroupKey || tk.title || 'park');
    const notesExpanded = ticketState.expandedQuickNotes.has(parkNotesKey);
    const notesCard = el('div', undefined, 'tt-tkv2-notes-box tt-tkv2-quick-notes-card tt-tkv25-general-notes');
    notesCard.setAttribute('data-tt-tkv2-quick-notes', parkNotesKey);

    const nHead = el('div', undefined, 'tt-tkv2-quick-notes-head tt-tkv25-general-notes-head');
    nHead.append(el('h4', 'Điều kiện / Ghi chú chung'));
    const toggleParkNotesBtn = el('button', undefined, 'tt-tkv2-detail-link tt-tkv2-park-notes-toggle');
    toggleParkNotesBtn.type = 'button';
    toggleParkNotesBtn.setAttribute('data-tt-tkv2-park-notes-toggle', parkNotesKey);
    toggleParkNotesBtn.setAttribute('aria-expanded', String(notesExpanded));
    const nLbl = el('span', notesExpanded ? 'Thu gọn' : 'Chi tiết');
    const nArrow = el('span', notesExpanded ? '▴' : '›', 'tt-tkv2-detail-arrow');
    toggleParkNotesBtn.append(nLbl, nArrow);
    nHead.append(toggleParkNotesBtn);
    notesCard.append(nHead);

    const fullBox = el('div', undefined, 'tt-tkv2-quick-notes-full tt-tkv25-general-notes-body');
    fullBox.setAttribute('data-tt-tkv2-park-notes-full', parkNotesKey);
    fullBox.hidden = !notesExpanded;
    if (mirrorTextBlocks.length) {
      for (const blk of mirrorTextBlocks) {
        fullBox.append(renderMirrorTextBlock(doc, blk.lines));
      }
      if (extraNonMirrorNotes.length) {
        const ul = el('ul', undefined, 'tt-policy-list');
        for (const ln of extraNonMirrorNotes) {
          const li = el('li', ln);
          li.style.whiteSpace = 'pre-line';
          li.style.lineHeight = '1.55';
          ul.append(li);
        }
        fullBox.append(ul);
      }
    } else if (fullNotes.length) {
      const ul = el('ul', undefined, 'tt-policy-list');
      for (const ln of fullNotes) {
        const li = el('li', ln);
        li.style.whiteSpace = 'pre-line';
        li.style.lineHeight = '1.55';
        ul.append(li);
      }
      fullBox.append(ul);
    } else {
      fullBox.append(el('p', 'Chưa có điều kiện chung riêng cho khu vui chơi này. Vui lòng liên hệ Sales khi cần xác nhận thêm.', 'p4note'));
    }

    let previewBox = null;
    if (quickSummary.length) {
      previewBox = el('div', undefined, 'tt-tkv2-quick-notes-preview tt-tkv25-general-notes-preview');
      previewBox.setAttribute('data-tt-tkv2-park-notes-preview', parkNotesKey);
      previewBox.hidden = notesExpanded;
      for (const sLine of quickSummary) {
        previewBox.append(el('p', sLine, 'tt-tkv2-quick-notes-line'));
      }
      notesCard.append(previewBox);
    }

    const setParkNotesOpen = (nextOpen) => {
      if (nextOpen) ticketState.expandedQuickNotes.add(parkNotesKey);
      else ticketState.expandedQuickNotes.delete(parkNotesKey);
      fullBox.hidden = !nextOpen;
      if (previewBox) previewBox.hidden = nextOpen;
      toggleParkNotesBtn.setAttribute('aria-expanded', String(nextOpen));
      nLbl.textContent = nextOpen ? 'Thu gọn' : 'Chi tiết';
      nArrow.textContent = nextOpen ? '▴' : '›';
    };

    toggleParkNotesBtn.onclick = (ev) => {
      ev.stopPropagation();
      setParkNotesOpen(!ticketState.expandedQuickNotes.has(parkNotesKey));
    };
    openParkGeneralNotesFn = () => {
      setParkNotesOpen(true);
    };

    notesCard.append(fullBox);
    container.append(notesCard);

    // On Mobile, place the 2x2 action grid right at the bottom of the park detail panel (M02-02 / M02-04)
    if (isMobile) {
      container.append(pActs);
    }
  };

  const renderPreviewMode = () => {
    overviewChrome.hidden = false;
    mainHost.replaceChildren();
    cartBarHost.replaceChildren();
    sec.classList.remove('has-sticky-bar');
    setBodyBottomBarClass(false);
    const todayIso = resolveTodayIso();
    const summary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup, todayIso });
    const hasBlocked = Boolean(summary.hasClosedSeasonBlocked || summary.hasExpiredBlocked);
    const prevWrap = el('article', undefined, 'p4block tt-tkv2-preview');
    prevWrap.setAttribute('data-tt-tkv2-preview', '1');

    const pHead = el('div', undefined, 'ds-sec-head');
    pHead.append(
      el('h3', 'Xem trước yêu cầu Hỏi Sales (Vé vui chơi)'),
      btn('Sửa vé', () => {
        ticketState.showPreview = false;
        renderV2Content();
      }, 'action soft tt-tkv2-edit-btn')
    );
    pHead.lastChild.setAttribute('data-tt-tkv2-edit', '1');
    prevWrap.append(pHead);

    if (!summary.lines.length) {
      prevWrap.append(el('p', 'Chưa có vé nào được chọn. Bấm "Sửa vé" để chọn loại vé.', 'p4note'));
      mainHost.append(prevWrap);
      return;
    }

    const curUseDate = summary.lines.find((l) => l.useDate)?.useDate || ticketState.globalUseDate || '';
    const prevDateWrap = el('div', undefined, 'tt-tkv2-date-wrap tt-tkv2-prev-date-wrap');
    const prevDateLbl = el('label', 'Ngày sử dụng vé:', 'tt-tkv2-date-lbl');
    const prevDateIn = el('input', undefined, 'tt-tkv2-date-input');
    prevDateIn.type = 'date';
    prevDateIn.setAttribute('data-tt-tkv2-preview-use-date', '1');
    prevDateIn.setAttribute('aria-label', 'Ngày sử dụng vé');
    prevDateIn.value = curUseDate;
    prevDateIn.onchange = () => {
      const nextDate = String(prevDateIn.value || '').trim();
      ticketState.globalUseDate = nextDate;
      if (tkGlobalDateIn.value !== nextDate) tkGlobalDateIn.value = nextDate;
      updateAllDateDisplays(nextDate);
      for (const item of ticketState.cart.values()) {
        item.useDate = nextDate;
        if (item.parkId) ticketState.parkUseDate.set(item.parkId, nextDate);
      }
      renderPreviewMode();
    };
    prevDateWrap.append(prevDateLbl, prevDateIn);
    prevWrap.append(prevDateWrap);

    const { ctvId: prevCtvId, quoteCode: prevQuoteCode } = resolveTicketCtvMeta();
    const prevDestinations = [...new Set(summary.lines.map((l) => String(l.destination || '').trim()).filter(Boolean))];
    const prevMetaBits = [
      prevDestinations.length ? `Địa điểm: ${prevDestinations.join(', ')}` : '',
      curUseDate ? `Ngày sử dụng: ${formatTicketDateDisplayVi(curUseDate)}` : '',
      prevCtvId ? `ID CTV: ${prevCtvId}` : '',
      (prevQuoteCode && !/^TIMESBK/i.test(prevQuoteCode)) ? `Mã BG: ${prevQuoteCode}` : ''
    ].filter(Boolean);
    if (prevMetaBits.length) {
      const metaBar = el('p', prevMetaBits.join(' · '), 'p4note tt-tkv2-prev-meta');
      metaBar.setAttribute('data-tt-tkv2-prev-meta', '1');
      prevWrap.append(metaBar);
    }

    const linesList = el('div', undefined, 'tt-tkv2-prev-lines');
    for (const ln of summary.lines) {
      const itemBox = el('div', undefined, 'tt-tkv2-prev-item');
      const topRow = el('div', undefined, 'tt-tkv2-prev-item-top');
      const desc = el('div', undefined, 'tt-tkv2-prev-item-desc');
      desc.append(el('strong', `${ln.parkTitle} — ${ln.label}`));
      const subMeta = [
        ln.group || '',
        ln.audienceThreshold ? `Ngưỡng: ${ln.audienceThreshold}` : '',
        ln.useDate ? `Ngày SD: ${formatTicketDateDisplayVi(ln.useDate)}` : (ln.requiresUseDate ? 'Chưa chọn ngày sử dụng' : ''),
        ln.timeSlot ? `Giờ: ${ln.timeSlot}` : ''
      ].filter(Boolean).join(' · ');
      if (subMeta) desc.append(el('small', subMeta, 'p4note'));
      const lnDetail = resolveTicketRowDetailNote(ln);
      if (lnDetail) {
        const detEl = el('div', `Chi tiết gói: ${lnDetail}`, 'tt-tkv2-prev-detail');
        detEl.style.whiteSpace = 'pre-line';
        desc.append(detEl);
      }
      const priceCol = el('div', undefined, 'tt-tkv2-prev-item-price');
      const unitLabel = ln.availabilityStatus === 'CLOSED_SEASON'
        ? `Tạm đóng theo ngày chọn × ${ln.qty}`
        : (ln.availabilityStatus === 'EXPIRED'
          ? `Hết hiệu lực × ${ln.qty}`
          : (ln.priceStatus === 'FREE'
            ? 'Miễn phí (0đ)'
            : (ln.unitCtvPrice !== null ? `${formatVndDot(ln.unitCtvPrice)} × ${ln.qty}` : `Chờ Sales xác nhận × ${ln.qty}`)));
      priceCol.append(el('strong', unitLabel));
      if (ln.lineTotal !== null) {
        priceCol.append(el('small', formatVndDot(ln.lineTotal), 'p4note'));
      }
      topRow.append(desc, priceCol);

      const noteToggleWrap = el('div', undefined, 'tt-tkv2-note-wrap');
      const noteInput = el('input', undefined, 'tt-tkv2-note-input');
      noteInput.type = 'text';
      noteInput.placeholder = 'Nhập ghi chú riêng cho loại vé này…';
      noteInput.value = ln.note || '';
      noteInput.hidden = !ln.note;
      noteInput.setAttribute('data-tt-tkv2-note-input', ln.key);
      noteInput.oninput = () => {
        const cur = ticketState.cart.get(ln.key);
        if (cur) cur.note = noteInput.value;
      };
      const noteToggleBtn = btn('+ Ghi chú cho vé', () => {
        noteInput.hidden = !noteInput.hidden;
        if (!noteInput.hidden) noteInput.focus();
      }, 'tt-tkv2-note-toggle');
      noteToggleBtn.setAttribute('data-tt-tkv2-note-toggle', ln.key);
      noteToggleWrap.append(noteToggleBtn, noteInput);

      itemBox.append(topRow, noteToggleWrap);
      linesList.append(itemBox);
    }
    prevWrap.append(linesList);

    if (hasBlocked) {
      const prevBlockedBox = el('div', undefined, 'tt-tkv25-cart-blocked-alert');
      prevBlockedBox.setAttribute('data-tt-tkv25-closed-alert', '1');
      prevBlockedBox.setAttribute('role', 'alert');
      prevBlockedBox.style.color = '#B91C1C';
      prevBlockedBox.style.background = '#FEF2F2';
      prevBlockedBox.style.border = '1px solid #FECACA';
      prevBlockedBox.style.borderRadius = '10px';
      prevBlockedBox.style.padding = '8px 10px';
      prevBlockedBox.style.margin = '8px 0';
      const blockedMsg = summary.hasClosedSeasonBlocked
        ? `Có ${summary.blockedUnavailableCount} vé tạm đóng theo ngày đã chọn (đã loại khỏi tổng). Vui lòng đổi ngày hoặc gỡ vé tạm đóng.`
        : `Có ${summary.blockedUnavailableCount} vé đã hết hiệu lực theo ngày đã chọn (đã loại khỏi tổng).`;
      prevBlockedBox.append(el('span', blockedMsg));
      const rmClosedPrevBtn = btn('Gỡ vé tạm đóng', () => removeUnavailableCartItems(), 'action soft tt-tkv25-remove-closed-btn');
      rmClosedPrevBtn.setAttribute('data-tt-tkv25-remove-closed', '1');
      prevBlockedBox.append(rmClosedPrevBtn);
      prevWrap.append(prevBlockedBox);
    }

    const totBox = el('div', undefined, 'tt-tkv2-prev-total');
    totBox.append(el('span', summary.summaryLabel, 'tt-tkv2-summary-lbl'));
    const totalAmtText = summary.missingUseDate
      ? 'Chưa chọn ngày sử dụng'
      : (summary.hasPriced
        ? formatVndDot(summary.confirmedTotal)
        : (summary.hasClosedSeasonBlocked ? 'Tạm đóng theo ngày chọn' : (summary.hasExpiredBlocked ? 'Hết hiệu lực' : 'Chờ Sales xác nhận')));
    totBox.append(el('strong', totalAmtText, 'tt-tkv2-summary-val'));
    prevWrap.append(totBox);

    const statusMsg = el('p', '', 'p4note tt-tkv2-submit-status');
    statusMsg.setAttribute('role', 'status');

    const submitBtn = btn('Gửi yêu cầu', async () => {
      if (ticketState.inquiryInFlight) return;
      const freshSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup, todayIso: resolveTodayIso() });
      if (freshSummary.hasClosedSeasonBlocked || freshSummary.hasExpiredBlocked) {
        statusMsg.textContent = 'Vui lòng đổi ngày hoặc gỡ vé tạm đóng / hết hiệu lực trước khi gửi yêu cầu.';
        return;
      }
      if (freshSummary.missingUseDate) {
        statusMsg.textContent = 'Vui lòng chọn ngày sử dụng cho các vé yêu cầu ngày trước khi gửi.';
        return;
      }
      for (const item of ticketState.cart.values()) {
        const park = normalizedTickets.find((t) => t.id === item.parkId);
        if (!park) continue;
        const rows = getRawRowsForPark(park);
        const match = rows.find((r) => r.label === item.label && String(r.group || '') === String(item.group || ''));
        if (match) {
          const eff = resolveEffectiveCtv(match);
          item.ctvPrice = eff.ctvPrice;
          item.priceStatus = eff.priceStatus;
        }
      }
      const verifiedSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup, todayIso: resolveTodayIso() });
      if (verifiedSummary.hasClosedSeasonBlocked || verifiedSummary.hasExpiredBlocked) {
        statusMsg.textContent = 'Vui lòng đổi ngày hoặc gỡ vé tạm đóng / hết hiệu lực trước khi gửi yêu cầu.';
        return;
      }
      const message = buildTicketInquiryMessage(verifiedSummary);
      const firstLine = verifiedSummary.lines[0];
      const firstPark = normalizedTickets.find((t) => t.id === firstLine?.parkId) || normalizedTickets[0];
      const { ctvId, quoteCode } = resolveTicketCtvMeta();
      const sharedUseDate = verifiedSummary.lines.find((l) => l.useDate)?.useDate || '';
      const payload = {
        kind: 'ticket',
        productKind: 'ticket',
        createBookingCode: false,
        noTimesBk: true,
        id: firstPark?.id || 'ticket-inquiry',
        title: firstPark?.title || 'Yêu cầu Vé vui chơi',
        hotelName: firstPark?.title || 'Yêu cầu Vé vui chơi',
        destination: firstPark?.destination || '',
        province: firstPark?.destination || '',
        useDate: sharedUseDate,
        ctvId,
        quoteCode: (quoteCode && !/^TIMESBK/i.test(quoteCode)) ? quoteCode : '',
        ticket: firstPark || null,
        items: verifiedSummary.lines,
        summary: verifiedSummary,
        message
      };

      ticketState.inquiryInFlight = true;
      submitBtn.disabled = true;
      statusMsg.textContent = 'Đang mở cửa sổ gửi yêu cầu vé vui chơi về Sales…';
      try {
        const paxSummary = `${verifiedSummary.totalQty} vé (${verifiedSummary.lines.map((l) => `${l.qty}× ${l.label}`).join(', ')})`;
        const handle = openHubBookingModal({
          entryPoint: 'ticket',
          quoteCode: payload.quoteCode,
          productTitle: firstPark?.title || 'Yêu cầu Vé vui chơi',
          useDate: sharedUseDate,
          stayDates: sharedUseDate ? formatTicketDateDisplayVi(sharedUseDate) : '',
          paxSummary,
          totalVnd: verifiedSummary.hasPriced ? Math.round(verifiedSummary.confirmedTotal) : null,
          extraBody: message,
          onClose: () => {
            ticketState.inquiryInFlight = false;
            submitBtn.disabled = false;
            if (statusMsg.textContent.startsWith('Đang mở')) statusMsg.textContent = '';
          }
        }, async () => {
          statusMsg.textContent = 'Đang gửi yêu cầu vé vui chơi về Sales…';
          try {
            if (typeof opts.onSubmitTicketInquiry === 'function') {
              await opts.onSubmitTicketInquiry(payload);
            } else if (typeof opts.onAskSales === 'function') {
              await opts.onAskSales(payload);
            }
            statusMsg.textContent = 'Đã chuyển yêu cầu vé vui chơi đến Sales phụ trách.';
          } catch (err) {
            statusMsg.textContent = 'Chưa gửi được yêu cầu: ' + (err?.message || 'Vui lòng thử lại.');
            throw err;
          } finally {
            ticketState.inquiryInFlight = false;
            submitBtn.disabled = false;
          }
        });
        if (!handle || !handle.dialog) {
          ticketState.inquiryInFlight = false;
          submitBtn.disabled = false;
        }
      } catch (err) {
        statusMsg.textContent = 'Chưa gửi được yêu cầu: ' + (err?.message || 'Vui lòng thử lại.');
        ticketState.inquiryInFlight = false;
        submitBtn.disabled = false;
      }
    }, 'action p4primary tt-tkv2-submit-btn');
    submitBtn.setAttribute('data-tt-tkv2-submit', '1');
    submitBtn.setAttribute('data-tt-booking-entry', 'ticket');
    if (summary.missingUseDate || hasBlocked) submitBtn.disabled = true;

    const footActs = el('div', undefined, 'p4controls tt-tkv2-prev-acts');
    const copyPrevBtn = btn('Sao chép báo giá', () => {
      const freshSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup, todayIso: resolveTodayIso() });
      opts.onCopy?.(buildTicketInquiryMessage(freshSummary));
    }, 'action soft');
    copyPrevBtn.setAttribute('data-tt-tkv2-copy-preview', '1');
    const addTkPrevCartBtn = btn('+ Thêm vào giỏ hàng', () => {
      addCurrentCartToSharedCart(statusMsg);
    }, 'action soft tt-add-to-cart-btn');
    addTkPrevCartBtn.setAttribute('data-tt-add-to-cart', 'ticket');
    if (hasBlocked) {
      addTkPrevCartBtn.disabled = true;
      addTkPrevCartBtn.setAttribute('aria-disabled', 'true');
    }
    footActs.append(
      btn('Sửa vé', () => { ticketState.showPreview = false; renderV2Content(); }, 'action soft'),
      copyPrevBtn,
      addTkPrevCartBtn,
      submitBtn
    );
    prevWrap.append(footActs, statusMsg);
    mainHost.append(prevWrap);
  };

  function renderCartBar() {
    cartBarHost.replaceChildren();
    if (ticketState.showPreview) {
      sec.classList.remove('has-sticky-bar');
      setBodyBottomBarClass(false);
      return;
    }
    const summary = computeTicketCartSummary([...ticketState.cart.values()], {
      markup: ticketState.markup,
      todayIso: resolveTodayIso()
    });
    if (summary.totalQty <= 0) {
      sec.classList.remove('has-sticky-bar');
      setBodyBottomBarClass(false);
      return;
    }

    const hasBlocked = Boolean(summary.hasClosedSeasonBlocked || summary.hasExpiredBlocked);
    sec.classList.add('has-sticky-bar');
    setBodyBottomBarClass(true);

    const bar = el('div', undefined, 'tt-tkv2-cart-bar tt-ticket-sticky-bar tt-tkv25-cart-bar tt-t27-compact-cart-bar' + (hasBlocked ? ' is-blocked' : ''));
    bar.setAttribute('data-tt-tkv2-cart-bar', '1');
    bar.setAttribute('data-ticket-sticky-bar', '1');
    bar.style.position = 'fixed';
    bar.style.left = '0';
    bar.style.right = '0';
    bar.style.bottom = '0';
    bar.style.zIndex = '950';
    bar.style.paddingBottom = 'calc(8px + env(safe-area-inset-bottom, 0px))';

    if (hasBlocked) {
      const blockedBanner = el('div', undefined, 'tt-tkv25-cart-blocked-alert');
      blockedBanner.setAttribute('data-tt-tkv25-closed-alert', '1');
      blockedBanner.setAttribute('role', 'alert');
      blockedBanner.style.display = 'flex';
      blockedBanner.style.alignItems = 'center';
      blockedBanner.style.justifyContent = 'space-between';
      blockedBanner.style.gap = '8px';
      blockedBanner.style.flexWrap = 'wrap';
      blockedBanner.style.width = '100%';
      blockedBanner.style.padding = '6px 10px';
      blockedBanner.style.borderRadius = '8px';
      blockedBanner.style.background = '#FEF2F2';
      blockedBanner.style.border = '1px solid #FECACA';
      blockedBanner.style.color = '#B91C1C';
      blockedBanner.style.fontSize = '.8rem';
      blockedBanner.style.fontWeight = '750';
      const msgText = summary.hasClosedSeasonBlocked
        ? `Có ${summary.blockedUnavailableCount} vé tạm đóng theo ngày đã chọn (đã loại khỏi tổng, vẫn giữ số lượng).`
        : `Có ${summary.blockedUnavailableCount} vé hết hiệu lực theo ngày đã chọn (đã loại khỏi tổng).`;
      blockedBanner.append(el('span', msgText));
      const removeClosedBtn = btn('Gỡ vé tạm đóng', () => removeUnavailableCartItems(), 'action soft tt-tkv25-remove-closed-btn');
      removeClosedBtn.setAttribute('data-tt-tkv25-remove-closed', '1');
      blockedBanner.append(removeClosedBtn);
      bar.append(blockedBanner);
    }

    const leftInfo = el('div', undefined, 'tt-tkv2-cart-info');
    const totalValueTxt = summary.missingUseDate
      ? 'Chọn ngày sử dụng'
      : (summary.hasPriced
        ? formatVndDot(summary.confirmedTotal)
        : (summary.hasClosedSeasonBlocked
          ? 'Tạm đóng theo ngày chọn'
          : (summary.hasExpiredBlocked ? 'Hết hiệu lực' : 'Chờ Sales xác nhận')));
    leftInfo.append(
      el('span', `Đã chọn ${summary.totalQty} vé · ${summary.summaryLabel}`, 'tt-tkv2-cart-lbl'),
      el('strong', totalValueTxt, 'tt-tkv2-cart-total')
    );

    const addTkBarCartBtn = btn('+ Thêm vào giỏ hàng', () => {
      if (hasBlocked) return;
      addCurrentCartToSharedCart(null, addTkBarCartBtn);
    }, 'action p4primary tt-add-to-cart-btn tt-tkv25-add-cart-cta');
    addTkBarCartBtn.setAttribute('data-tt-add-to-cart', 'ticket');
    if (hasBlocked) {
      addTkBarCartBtn.disabled = true;
      addTkBarCartBtn.setAttribute('aria-disabled', 'true');
    }

    const previewBtn = btn('Xem trước & Hỏi Sales', () => {
      if (hasBlocked) return;
      if (!requireTicketUseDateOrFocus()) return;
      ticketState.showPreview = true;
      renderV2Content();
    }, 'action soft tt-tkv2-open-preview tt-tkv25-preview-cta');
    previewBtn.setAttribute('data-tt-tkv2-open-preview', '1');
    if (hasBlocked) {
      previewBtn.disabled = true;
      previewBtn.setAttribute('aria-disabled', 'true');
    }

    const barActs = el('div', undefined, 'p4controls tt-tkv25-cart-acts');
    barActs.append(addTkBarCartBtn, previewBtn);
    bar.append(leftInfo, barActs);
    cartBarHost.append(bar);
  }

  function renderV2Content() {
    if (ticketState.showPreview) {
      renderPreviewMode();
      return;
    }
    mainHost.replaceChildren();
    renderedRowControllers = [];
    const todayIso = resolveTodayIso();
    const includeExpired = Boolean(isInternalStaff && ticketState.showExpiredForStaff);
    const items = filterTicketsForV25(normalizedTickets, {
      query: ticketState.query || state.q || '',
      chipGroup: ticketState.chipGroup || '',
      getRowsForPark: getRawRowsForPark,
      ticketMirrorCache: state.ticketMirrorCache,
      includeExpired,
      todayIso
    });

    const hasFilter = Boolean(ticketState.chipGroup || normalize(ticketState.query || state.q || ''));
    const activeTotalParks = computeActiveChipCounts().all;
    filterSummary.textContent = hasFilter
      ? `Đang hiển thị ${items.length} / ${activeTotalParks} khu vui chơi${ticketState.chipGroup ? ` · Nhóm: ${ticketState.chipGroup}` : ''}`
      : `${activeTotalParks} khu vui chơi & cáp treo`;

    if (!items.length) {
      overviewChrome.hidden = false;
      mainHost.append(el('p', 'Chưa có sản phẩm vé vui chơi khớp bộ lọc.', 'p4note'));
      renderCartBar();
      return;
    }

    const isMobile = Boolean(isHubMobileViewport?.());
    const activePark = items.find((x) => x.id === ticketState.selectedId)
      || (!isMobile ? items[0] : null);

    // Mobile focused detail view (M02-02 / M02-04): hide overview chrome while keeping DOM synced
    if (isMobile && activePark) {
      overviewChrome.hidden = true;
      const mobDrawer = el('div', undefined, 'tt-tkv2-mobile-drawer tt-tkv25-mobile-detail');
      mobDrawer.setAttribute('data-tt-tkv2-inline-panel', String(activePark.id || ''));
      renderParkTicketRows(activePark, mobDrawer, { isMobile: true });
      mainHost.append(mobDrawer);
      renderCartBar();
      return;
    }

    overviewChrome.hidden = false;
    const layout = el('div', undefined, 'tt-tkv2-layout tt-tkv25-layout');
    const parkCol = el('div', undefined, 'tt-tkv2-park-list tt-lt-grid tt-tkv25-park-list');
    const detailCol = el('div', undefined, 'tt-tkv2-detail-col tt-tkv25-detail-col');

    for (const tk of items) {
      const isSelected = Boolean(activePark && activePark.id === tk.id);
      const rawParkRows = getRawRowsForPark(tk);
      const activeParkRows = getTicketRowsForPark(tk, { includeExpired: false });
      const isParkAllExpired = rawParkRows.length > 0 && activeParkRows.length === 0;
      const selectedQtyInPark = [...ticketState.cart.values()]
        .filter((x) => x.parkId === tk.id)
        .reduce((acc, x) => acc + x.qty, 0);

      const parkItem = el(
        'article',
        undefined,
        'tt-tkv2-park-card tt-tkv25-park-card' + (isSelected ? ' active' : '') + (isParkAllExpired ? ' is-expired tt-tkv25-park-expired' : '')
      );
      parkItem.setAttribute('data-tt-entity-id', String(tk.id || ''));
      parkItem.setAttribute('data-tt-tkv2-park', String(tk.id || ''));
      if (isParkAllExpired) parkItem.setAttribute('data-tt-tkv25-park-expired', '1');

      const parkBtn = el('button', undefined, 'tt-tkv2-park-trigger tt-tkv25-park-trigger');
      parkBtn.type = 'button';
      parkBtn.setAttribute('aria-expanded', String(isSelected));
      // T27-M03: Recompute cardFromPrice strictly from non-expired rows (ignore stale expired cardFromPrice)
      const cardFrom = rawParkRows.length > 0
        ? Number(pickTicketCardFromPrice({ ...tk, prices: activeParkRows }, { todayIso }) || 0)
        : Number(tk.cardFromPrice || 0);
      const groupBadgeLabel = classifyTicketChipGroup(tk) !== 'Khác'
        ? classifyTicketChipGroup(tk)
        : (tk.destination || 'Vé vui chơi');

      const topRow = el('div', undefined, 'tt-tkv2-park-top');
      const countBadge = selectedQtyInPark > 0
        ? el('span', `Đã chọn ${selectedQtyInPark}`, 'tt-tkv2-park-picked')
        : el('span', activeParkRows.length ? `${activeParkRows.length} loại vé` : (isParkAllExpired ? 'Hết hiệu lực' : ''), 'tt-tkv2-park-count');
      countBadge.setAttribute('data-tt-tkv25-park-count-badge', '1');
      topRow.append(
        el('span', groupBadgeLabel, 'tt-tkv2-park-dest'),
        countBadge
      );

      const footRow = el('div', undefined, 'tt-tkv25-park-foot');
      const fromPriceEl = guardPrice(el(
        'span',
        cardFrom > 0 ? `Giá CTV từ ${formatVndDot(cardFrom + ticketState.markup)}` : (isParkAllExpired ? 'Hết hiệu lực' : ''),
        'tt-tkv2-park-from tt-lt-price tt-tkv25-park-from'
      ));
      fromPriceEl.setAttribute('data-tt-tkv2-park-from-base', String(cardFrom));
      const ctaEl = tagSlot(el('span', 'Chọn vé', 'tt-tkv2-park-cta tt-tkv25-park-cta'), 'card-cta');
      footRow.append(fromPriceEl, ctaEl);

      parkBtn.append(
        topRow,
        el('strong', tk.title || 'Khu vui chơi', 'tt-tkv2-park-name tt-tkv25-park-name'),
        footRow
      );
      parkBtn.onclick = () => {
        ticketState.selectedId = tk.id;
        emitStateChange();
        renderV2Content();
      };
      parkItem.append(parkBtn);
      parkCol.append(parkItem);
    }

    if (!isMobile && activePark) {
      renderParkTicketRows(activePark, detailCol, { isMobile: false });
    }

    layout.append(parkCol);
    if (!isMobile) layout.append(detailCol);
    mainHost.append(layout);
    renderCartBar();
  }

  tkSearchIn.oninput = () => {
    ticketState.query = tkSearchIn.value;
    renderV2Content();
  };
  renderDestPills();
  renderV2Content();
  rightPane.append(sec);
  hydratePaneOverrides?.(rightPane, 'tickets');
}
