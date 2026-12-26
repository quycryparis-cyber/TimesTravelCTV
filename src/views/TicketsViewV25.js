/* TimesTravelCTV v6.10.6 (T25-M02) — Sidecar CTV-Pure Tickets View (M02-01..M02-04)
 * - Strictly CTV-pure: ZERO imports from src/views/ops/* or VisualEditor, ZERO Unicode Emoji, ZERO external CDN
 * - Mobile (M02-01, M02-02, M02-04): compact header, 1-line contact bar, 1-row Search + Date (dd/mm/yyyy, * no-wrap),
 *   4 dynamic group chips (Tất cả / Sa Pa / Sun World / VinWonders via computeTicketChipCounts, 0 horizontal scroll),
 *   pastel pink 1-row Cộng lãi/vé bar with Mức popover (0..+200k), focused park detail with inline Chi tiết -> Thu gọn
 * - Desktop (M02-03): 1-row controls (Search + Date + Cộng lãi/vé + inline presets), 1-line contact, 2-col Master-Detail
 * - Inline Chi tiết ([2.2 A]): verbatim resolveTicketRowDetailNote(row) right below that ticket row (0 modal, 0 re-render,
 *   0 auto-scroll, preserves qty/date/markup/cart); empty row shows "Không có ghi chú riêng" + link to Điều kiện / Ghi chú chung
 * - Cart summary bar strictly hidden when totalQty === 0; 0 markup on FREE rows, 0 fake 0đ on unpriced rows, 0 NET exposure
 */

import { normalize, viDate, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { formatVndDot, MARKUP_PRESETS_TICKET, mountCurrencyMarkupInput } from '../utils/CurrencyMarkupInput.js';
import { buildCanonicalProductUrl } from '../utils/ProductShareLinks.js';
import { normalizeSheetMirrorPayload, renderMirrorTextBlock } from '../utils/sheetMirrorRenderer.js';
import {
  pickTicketCardFromPrice,
  extractTicketPriceRowsFromMirror,
  computeTicketCartSummary,
  detectTicketRequiresUseDate,
  extractAudienceThreshold,
  isTicketHeaderRowTitle,
  extractParkQuickNotes,
  resolveTicketRowDetailNote,
  classifyTicketChipGroup,
  computeTicketChipCounts
} from '../utils/TicketCatalogNormalizer.js';
import { addServiceToSharedCart, resolveServiceCartScopeKey } from './ServiceCartDrawer.js';

export const TICKET_CHIP_GROUPS = Object.freeze(['', 'Sa Pa', 'Sun World', 'VinWonders']);
export const TICKET_V25_EMPTY_NOTE_LABEL = 'Không có ghi chú riêng';

const TICKET_CONTACT_NAME = 'Mr. Phùng Đức Toàn';
const TICKET_CONTACT_PHONE_DISPLAY = '0348.191.188';
const TICKET_CONTACT_PHONE_RAW = '0348191188';

export function formatTicketDateDisplayVi(isoDate) {
  const raw = String(isoDate || '').trim();
  if (!raw) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(viDate(raw) || raw).trim();
}

export function filterTicketsForV25(tickets = [], { query = '', chipGroup = '', getRowsForPark = null, ticketMirrorCache = null } = {}) {
  const list = Array.isArray(tickets) ? tickets : [];
  const qk = normalize(query || '');
  const grp = String(chipGroup || '').trim();

  return list.filter((t) => {
    if (!t || t.active === false || isTicketHeaderRowTitle(t.title || '')) return false;
    const parkRows = typeof getRowsForPark === 'function'
      ? getRowsForPark(t)
      : (Array.isArray(t.prices) ? t.prices : []);
    const mirrorFinishedEmpty = ticketMirrorCache && ticketMirrorCache.has(t.id)
      && ticketMirrorCache.get(t.id) !== null
      && parkRows.length === 0;
    if (mirrorFinishedEmpty) return false;
    if (parkRows.length === 0 && !t.mirrorDocId) return false;
    if (grp && classifyTicketChipGroup(t) !== grp) return false;
    if (qk) {
      const hay = normalize([
        t.title,
        t.destination,
        t.shortDesc,
        ...(Array.isArray(parkRows) ? parkRows.map((p) => p?.label) : [])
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

  // 2. Compact 1-row Contact Bar (Mobile: Name+Phone left, Zalo/Gọi right; Desktop: 1 inline row)
  const contactBar = tagSlot(el('div', undefined, 'tt-desk-callout tt-tkv25-contact-bar'), 'callout-bar');
  contactBar.setAttribute('data-tt-tkv25-contact-bar', '1');
  const contactInfo = tagSlot(el('div', undefined, 'tt-desk-callout-text tt-tkv25-contact-info'), 'callout-text');
  contactInfo.append(
    el('span', 'Đặt vé nhanh · ', 'tt-tkv25-contact-prefix'),
    el('strong', TICKET_CONTACT_NAME, 'tt-tkv25-contact-name'),
    el('span', ' – ', 'tt-tkv25-contact-sep'),
    el('span', TICKET_CONTACT_PHONE_DISPLAY, 'tt-tkv25-contact-phone')
  );
  const contactActs = el('div', undefined, 'tt-tkv25-contact-acts');
  const zaloLink = tagSlot(el('a', undefined, 'action p4primary tt-tkv25-contact-btn tt-tkv25-zalo-btn'), 'callout-zalo');
  zaloLink.href = `https://zalo.me/${TICKET_CONTACT_PHONE_RAW}`;
  zaloLink.target = '_blank';
  zaloLink.rel = 'noopener';
  zaloLink.append(
    el('span', 'Chat ', 'tt-tkv25-desk-only'),
    el('span', 'Zalo')
  );
  const callLink = tagSlot(el('a', undefined, 'action soft tt-tkv25-contact-btn tt-tkv25-call-btn'), 'callout-phone');
  callLink.href = `tel:${TICKET_CONTACT_PHONE_RAW}`;
  callLink.append(
    el('span', 'Gọi'),
    el('span', ' điện', 'tt-tkv25-desk-only')
  );
  contactActs.append(zaloLink, callLink);
  contactBar.append(contactInfo, contactActs);
  overviewChrome.append(contactBar, makeDynAnchor('tickets:after-callout'));

  const normalizedTickets = getNormalizedTickets();
  const chipCounts = computeTicketChipCounts(normalizedTickets);

  const getTicketRowsForPark = (tk) => {
    if (!tk) return [];
    const cached = ticketState.mirrorRowsCache.get(tk.id);
    if (Array.isArray(cached) && cached.length) return cached;
    return Array.isArray(tk.prices) ? tk.prices : [];
  };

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

  const tkTopRow = el('div', undefined, 'tt-tkv2-search-date-row tt-tkv25-search-date-row');
  tkTopRow.setAttribute('data-tt-tkv2-search-date-row', '1');
  tkTopRow.style.display = 'flex';
  tkTopRow.style.flexWrap = 'nowrap';
  tkTopRow.style.alignItems = 'flex-end';
  tkTopRow.style.gap = '8px';

  const tkSearchCol = el('div', undefined, 'tt-tkv2-search-col tt-tkv25-search-col');
  tkSearchCol.style.flex = '1.6 1 0';
  tkSearchCol.style.minWidth = '0';
  const tkSearchIn = el('input', undefined, 'tt-tkv2-search tt-ticket-search tt-tkv25-search');
  tkSearchIn.type = 'search';
  tkSearchIn.placeholder = 'Tìm khu vui chơi...';
  tkSearchIn.setAttribute('aria-label', 'Tìm tên khu vui chơi / vé cáp treo');
  tkSearchIn.value = ticketState.query || state.q || '';
  tkSearchCol.append(tkSearchIn);

  const tkDateCol = el('div', undefined, 'tt-tkv2-date-col tt-tkv25-date-col');
  tkDateCol.setAttribute('data-tt-tkv2-top-date-field', '1');
  tkDateCol.style.flex = '1 1 0';
  tkDateCol.style.minWidth = '124px';
  const tkDateBox = el('div', undefined, 'tt-tkv25-date-box');
  const tkDateLbl = el('label', undefined, 'tt-tkv2-top-date-lbl tt-tkv25-date-lbl');
  tkDateLbl.setAttribute('for', 'tt-tkv2-global-use-date');
  tkDateLbl.append(doc.createTextNode('Ngày sử dụng '), el('span', '*', 'tt-req-star'));

  const tkDateValueLine = el('div', undefined, 'tt-tkv25-date-val-line');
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

  tkDateBox.append(tkDateLbl, tkDateValueLine, tkGlobalDateIn);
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

  const syncGlobalTicketDate = (nextDateRaw) => {
    const nextDate = String(nextDateRaw || '').trim();
    ticketState.globalUseDate = nextDate;
    if (tkGlobalDateIn.value !== nextDate) tkGlobalDateIn.value = nextDate;
    updateAllDateDisplays(nextDate);
    for (const item of ticketState.cart.values()) {
      item.useDate = nextDate;
      if (item.parkId) ticketState.parkUseDate.set(item.parkId, nextDate);
    }
    if (ticketState.selectedId) ticketState.parkUseDate.set(ticketState.selectedId, nextDate);
    for (const parkDateIn of sec.querySelectorAll('[data-tt-tkv2-use-date]')) {
      if (parkDateIn.value !== nextDate) parkDateIn.value = nextDate;
    }
    if (nextDate) clearTicketDateRemind();
    renderCartBar();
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

  // 4. Pastel Pink Single-Row Markup Bar (Mobile: Mức popover; Desktop: 5 inline quick chips)
  const mkBar = el('div', undefined, 'tt-markup-bar tt-markup-compact tt-tkv2-markup tt-tkv25-markup');
  mkBar.setAttribute('data-tt-tkv25-markup-bar', '1');
  const mkRow = el('div', undefined, 'tt-markup-row tt-tkv25-markup-row');

  const mkLblGroup = el('span', undefined, 'tt-tkv25-markup-lbl-group');
  const mkLblEl = el('span', 'Cộng lãi:', 'tt-markup-lbl');
  mkLblEl.setAttribute('data-tt-ticket-markup-label', '1');
  const mkUnitEl = el('span', '/vé', 'tt-markup-unit');
  mkLblGroup.append(mkLblEl, mkUnitEl);

  const closeMarkupPopover = () => {
    mkBar.classList.remove('is-presets-open');
    mkPresetsToggleBtn.setAttribute('aria-expanded', 'false');
  };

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

  const mkPresetsToggleBtn = el('button', undefined, 'tt-tkv25-presets-btn');
  mkPresetsToggleBtn.type = 'button';
  mkPresetsToggleBtn.setAttribute('data-tt-tk-markup-presets-toggle', '1');
  mkPresetsToggleBtn.setAttribute('aria-expanded', 'false');
  mkPresetsToggleBtn.append(el('span', 'Mức'), el('span', '▾', 'tt-tkv25-presets-caret'));
  mkPresetsToggleBtn.onclick = (ev) => {
    ev.stopPropagation();
    const nextOpen = !mkBar.classList.contains('is-presets-open');
    mkBar.classList.toggle('is-presets-open', nextOpen);
    mkPresetsToggleBtn.setAttribute('aria-expanded', String(nextOpen));
  };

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
      closeMarkupPopover();
      refreshPricesInPlace();
    }
  });
  // Ensure clicking a preset chip inside the mobile popover closes it even if same value re-selected
  for (const chip of tkCmiHost.querySelectorAll('[data-cmi-chip]')) {
    chip.addEventListener('click', () => closeMarkupPopover());
  }
  const onDocClickClosePopover = (ev) => {
    if (mkBar.classList.contains('is-presets-open') && !mkBar.contains(ev.target)) {
      closeMarkupPopover();
    }
    for (const openMini of sec.querySelectorAll('.tt-tkv25-detail-markup-box.is-presets-open')) {
      if (!openMini.contains(ev.target)) {
        openMini.classList.remove('is-presets-open');
        const tBtn = openMini.querySelector('[data-tt-tkv25-detail-presets-toggle]');
        if (tBtn) tBtn.setAttribute('aria-expanded', 'false');
      }
    }
  };
  doc.addEventListener('click', onDocClickClosePopover);
  detachImg.push(() => {
    tkCmi.destroy();
    doc.removeEventListener('click', onDocClickClosePopover);
  });

  // Separate .tt-cmi-presets into an explicit popover/inline slot inside mkBar so stepper order is [-][input][+][Mức][presets]
  const cmiPresetsEl = tkCmiHost.querySelector('[data-tt-cmi-presets="1"]');
  const mkInputCluster = el('div', undefined, 'tt-tkv25-markup-cluster');
  mkInputCluster.append(mkDecBtn, tkCmiHost, mkIncBtn, mkPresetsToggleBtn);
  mkRow.append(mkLblGroup, mkInputCluster);
  if (cmiPresetsEl) {
    cmiPresetsEl.classList.add('tt-tkv25-presets-panel');
    cmiPresetsEl.setAttribute('data-tt-tkv25-presets-panel', '1');
    mkRow.append(cmiPresetsEl);
  }
  mkBar.append(mkRow);

  // 5. 4 Dynamic Group Chips (Tất cả / Sa Pa / Sun World / VinWonders) + Summary Count Row
  const chipsRow = el('div', undefined, 'tt-tkv25-chips-summary-row');
  const destBar = el('div', undefined, 'tt-tkv2-dest-bar tt-tkv25-chip-bar');
  destBar.setAttribute('data-tt-tkv2-dest-bar', '1');
  const renderDestPills = () => {
    destBar.replaceChildren();
    const chipSpecs = [
      { key: '', label: `Tất cả (${chipCounts.all})` },
      { key: 'Sa Pa', label: `Sa Pa (${chipCounts['Sa Pa']})` },
      { key: 'Sun World', label: `Sun World (${chipCounts['Sun World']})` },
      { key: 'VinWonders', label: `VinWonders (${chipCounts.VinWonders})` }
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
      fromEl.textContent = base > 0 ? `Giá CTV từ ${formatVndDot(base + mk)}` : '';
    }
    for (const miniVal of sec.querySelectorAll('[data-tt-tkv25-detail-markup-val]')) {
      miniVal.textContent = formatVndDot(mk);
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
      const norm = normalizeSheetMirrorPayload(mDoc?.sheetMirror || mDoc);
      const extracted = extractTicketPriceRowsFromMirror(norm, tk);
      if (extracted.length) {
        ticketState.mirrorRowsCache.set(tk.id, extracted);
        renderV2Content();
      }
    }).catch(() => {});
  };

  const addCurrentCartToSharedCart = (feedbackEl = null, feedbackBtn = null) => {
    if (!requireTicketUseDateOrFocus()) return false;
    const freshSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup });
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

  const buildParkActionButtons = (tk, rows, getParkMirrorNorm) => {
    const pActs = el('div', undefined, 'p4controls tt-tkv2-park-acts tt-tkv25-park-acts');
    const copyBtn = btn('Sao chép báo giá', () => {
      const parkSelected = [...ticketState.cart.values()].filter((x) => x.parkId === tk.id && x.qty > 0);
      const lines = [`BÁO GIÁ VÉ VUI CHƠI · ${tk.title}`, tk.destination ? `Địa điểm: ${tk.destination}` : ''];
      const parkDate = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || parkSelected.find((x) => x.useDate)?.useDate || '';
      if (parkDate) lines.push(`Ngày sử dụng vé: ${formatTicketDateDisplayVi(parkDate)}`);
      if (parkSelected.length) {
        const parkSum = computeTicketCartSummary(parkSelected, { markup: ticketState.markup });
        for (const ln of parkSum.lines) {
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
        for (const pr of rows) {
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

    const pdfBtn = btn('Xuất PDF', () => {
      const parkSelected = [...ticketState.cart.values()].filter((x) => x.parkId === tk.id && x.qty > 0);
      const sourceRows = parkSelected.length ? parkSelected : rows;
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

    const linkBtn = btn('Sao chép liên kết', () => {
      const shareUrl = buildCanonicalProductUrl('tickets', tk.id);
      if (shareUrl) opts.onCopy?.(shareUrl);
    }, 'action soft tt-tkv25-act-link');

    const askSalesParkBtn = btn('Hỏi vé với Sales', () => {
      opts.onAskSales?.(buildTicketAskPayload(tk));
    }, 'action soft tt-tkv25-act-sales');

    pActs.append(copyBtn, askSalesParkBtn, pdfBtn, linkBtn);
    return pActs;
  };

  const renderParkTicketRows = (tk, container, { isMobile = false } = {}) => {
    container.replaceChildren();
    ensureMirrorLoaded(tk);
    const rows = getTicketRowsForPark(tk);
    const parkNeedsDate = Boolean(tk.requiresUseDate) || rows.some((r) => Boolean(r.requiresUseDate) || detectTicketRequiresUseDate(r));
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
      ? `${String(tk.destination || 'VÉ VUI CHƠI').toUpperCase()}${rows.length ? ` · ${rows.length} loại vé` : ''}`
      : String(tk.destination || 'VÉ VUI CHƠI').toUpperCase();
    pInfo.append(
      el('span', parkEyebrowText, 'tt-eyebrow-dark tt-tkv25-park-eyebrow'),
      el('h3', tk.title || 'Bảng giá vé', 'tt-tkv2-park-title tt-tkv25-park-title')
    );

    const pCountRight = el('span', `${rows.length} loại vé`, 'tt-tkv25-park-head-count');
    pHead.append(pInfo);
    if (!isMobile) pHead.append(pCountRight);
    container.append(pHead);

    const pActs = buildParkActionButtons(tk, rows, getParkMirrorNorm);
    if (!isMobile) {
      container.append(pActs);
    }

    // Mobile Detail Compact 2-box bar: Ngày sử dụng * (left) + Pastel pink Cộng lãi/vé (right) — M02-02 / M02-04
    if (isMobile) {
      const mobControls = el('div', undefined, 'tt-tkv25-detail-controls');
      mobControls.setAttribute('data-tt-tkv25-detail-controls', '1');

      const dBox = el('div', undefined, 'tt-tkv25-date-box tt-tkv25-detail-date-box');
      const dLbl = el('span', undefined, 'tt-tkv25-date-lbl');
      dLbl.append(doc.createTextNode('Ngày sử dụng '), el('span', '*', 'tt-req-star'));
      const curDateVal = ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '';
      const dValLine = el('div', undefined, 'tt-tkv25-date-val-line');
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
      dBox.append(dLbl, dValLine, dIn);

      const mBox = el('div', undefined, 'tt-tkv25-detail-markup-box');
      mBox.append(el('span', 'Cộng lãi/vé', 'tt-tkv25-detail-markup-lbl'));
      const mLine = el('div', undefined, 'tt-tkv25-detail-markup-line');
      const mDec = btn('−', () => stepTicketMarkup(-1), 'tt-tkv25-mini-step');
      mDec.setAttribute('aria-label', 'Giảm cộng lãi');
      const mVal = el('strong', formatVndDot(ticketState.markup || 0), 'tt-tkv25-detail-markup-val');
      mVal.setAttribute('data-tt-tkv25-detail-markup-val', '1');
      const mInc = btn('+', () => stepTicketMarkup(1), 'tt-tkv25-mini-step');
      mInc.setAttribute('aria-label', 'Tăng cộng lãi');
      const mPopToggle = btn('▾', (ev) => {
        ev.stopPropagation();
        const nextOpen = !mBox.classList.contains('is-presets-open');
        mBox.classList.toggle('is-presets-open', nextOpen);
        mPopToggle.setAttribute('aria-expanded', String(nextOpen));
      }, 'tt-tkv25-mini-step');
      mPopToggle.setAttribute('data-tt-tkv25-detail-presets-toggle', '1');
      mPopToggle.setAttribute('aria-label', 'Chọn mức cộng lãi');
      mPopToggle.setAttribute('aria-expanded', 'false');
      mLine.append(mDec, mVal, mInc, mPopToggle);

      const mPop = el('div', undefined, 'tt-tkv25-detail-presets-popover');
      for (const pVal of MARKUP_PRESETS_TICKET) {
        const chip = btn(pVal === 0 ? '0đ' : `+${formatVndDot(pVal)}`, (ev) => {
          ev.stopPropagation();
          tkCmi.setValue(pVal, { silent: false });
          mBox.classList.remove('is-presets-open');
          mPopToggle.setAttribute('aria-expanded', 'false');
        }, 'tt-cmi-preset-chip' + (ticketState.markup === pVal ? ' is-active' : ''));
        chip.setAttribute('data-tt-tkv25-detail-preset', String(pVal));
        chip.setAttribute('aria-pressed', String(ticketState.markup === pVal));
        mPop.append(chip);
      }
      mBox.append(mLine, mPop);
      mobControls.append(dBox, mBox);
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
        // [2.2 A]: Verbatim GHI CHÚ resolved strictly per-row via Wave 0 helper
        const rowDetailText = resolveTicketRowDetailNote(pr);
        const isOpen = ticketState.expandedDetails.has(cartKey);

        const rowEl = el('div', undefined, 'tt-tkv2-row tt-tkv25-row' + (curQty > 0 ? ' selected' : ''));
        rowEl.setAttribute('data-tt-tkv2-row', cartKey);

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
        if (threshold) metaLine.append(el('span', threshold, 'tt-tkv2-tag'));
        if (pr.timeSlot) metaLine.append(el('span', pr.timeSlot, 'tt-tkv2-tag'));
        if (rowNeedsDate) metaLine.append(el('span', 'Theo ngày sử dụng', 'tt-tkv2-tag warn'));
        if (metaLine.childElementCount) infoCol.append(metaLine);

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
              ctvPrice: eff.ctvPrice,
              publicPrice: pubVal,
              priceStatus: eff.priceStatus,
              requiresUseDate: rowNeedsDate,
              useDate: ticketState.parkUseDate.get(tk.id) || ticketState.globalUseDate || '',
              qty: nextQty,
              note: prev?.note || ''
            });
          }
          qtyValEl.textContent = String(nextQty);
          minusBtn.disabled = nextQty <= 0;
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
              parkCardBadge.textContent = `${rows.length} loại vé`;
              parkCardBadge.className = 'tt-tkv2-park-count';
            }
          }
          renderCartBar();
        };
        const minusBtn = btn('−', () => updateQty(-1), 'tt-tkv2-qty-btn');
        minusBtn.setAttribute('aria-label', `Giảm số lượng ${pr.label}`);
        minusBtn.disabled = curQty <= 0;
        const qtyValEl = el('span', String(curQty), 'tt-tkv2-qty-val');
        qtyValEl.setAttribute('data-tt-tkv2-qty', cartKey);
        const plusBtn = btn('+', () => updateQty(1), 'tt-tkv2-qty-btn');
        plusBtn.setAttribute('aria-label', `Tăng số lượng ${pr.label}`);
        plusBtn.setAttribute('data-tt-tkv2-add', cartKey);
        qtyCol.append(minusBtn, qtyValEl, plusBtn);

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
    const { quickSummary, fullNotes } = extractParkQuickNotes(tk, mirrorNorm);
    const mirrorTextBlocks = Array.isArray(mirrorNorm?.blocks)
      ? mirrorNorm.blocks.filter((b) => b && b.type === 'text_block' && Array.isArray(b.lines) && b.lines.length)
      : [];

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
    if (fullNotes.length) {
      const ul = el('ul', undefined, 'tt-policy-list');
      for (const ln of fullNotes) {
        const li = el('li', ln);
        li.style.whiteSpace = 'pre-line';
        ul.append(li);
      }
      fullBox.append(ul);
    }
    for (const blk of mirrorTextBlocks) {
      fullBox.append(renderMirrorTextBlock(doc, blk.lines));
    }
    if (!fullNotes.length && !mirrorTextBlocks.length) {
      fullBox.append(el('p', 'Chưa có điều kiện chung riêng cho khu vui chơi này. Vui lòng liên hệ Sales khi cần xác nhận thêm.', 'p4note'));
    }

    const setParkNotesOpen = (nextOpen) => {
      if (nextOpen) ticketState.expandedQuickNotes.add(parkNotesKey);
      else ticketState.expandedQuickNotes.delete(parkNotesKey);
      fullBox.hidden = !nextOpen;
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

    if (quickSummary.length) {
      const previewBox = el('div', undefined, 'tt-tkv2-quick-notes-preview tt-tkv25-general-notes-preview');
      previewBox.setAttribute('data-tt-tkv2-park-notes-preview', parkNotesKey);
      for (const sLine of quickSummary) {
        previewBox.append(el('p', sLine, 'tt-tkv2-quick-notes-line'));
      }
      notesCard.append(previewBox);
    }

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
    const summary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup });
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
      const unitLabel = ln.priceStatus === 'FREE'
        ? 'Miễn phí (0đ)'
        : (ln.unitCtvPrice !== null ? `${formatVndDot(ln.unitCtvPrice)} × ${ln.qty}` : `Chờ Sales xác nhận × ${ln.qty}`);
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

    const totBox = el('div', undefined, 'tt-tkv2-prev-total');
    totBox.append(el('span', summary.summaryLabel, 'tt-tkv2-summary-lbl'));
    const totalAmtText = summary.missingUseDate
      ? 'Chưa chọn ngày sử dụng'
      : (summary.hasPriced ? formatVndDot(summary.confirmedTotal) : 'Chờ Sales xác nhận');
    totBox.append(el('strong', totalAmtText, 'tt-tkv2-summary-val'));
    prevWrap.append(totBox);

    const statusMsg = el('p', '', 'p4note tt-tkv2-submit-status');
    statusMsg.setAttribute('role', 'status');

    const submitBtn = btn('Gửi yêu cầu', async () => {
      if (ticketState.inquiryInFlight) return;
      const freshSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup });
      if (freshSummary.missingUseDate) {
        statusMsg.textContent = 'Vui lòng chọn ngày sử dụng cho các vé yêu cầu ngày trước khi gửi.';
        return;
      }
      for (const item of ticketState.cart.values()) {
        const park = normalizedTickets.find((t) => t.id === item.parkId);
        if (!park) continue;
        const rows = getTicketRowsForPark(park);
        const match = rows.find((r) => r.label === item.label && String(r.group || '') === String(item.group || ''));
        if (match) {
          const eff = resolveEffectiveCtv(match);
          item.ctvPrice = eff.ctvPrice;
          item.priceStatus = eff.priceStatus;
        }
      }
      const verifiedSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup });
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
    if (summary.missingUseDate) submitBtn.disabled = true;

    const footActs = el('div', undefined, 'p4controls tt-tkv2-prev-acts');
    const copyPrevBtn = btn('Sao chép báo giá', () => {
      const freshSummary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup });
      opts.onCopy?.(buildTicketInquiryMessage(freshSummary));
    }, 'action soft');
    copyPrevBtn.setAttribute('data-tt-tkv2-copy-preview', '1');
    const addTkPrevCartBtn = btn('+ Thêm vào giỏ hàng', () => {
      addCurrentCartToSharedCart(statusMsg);
    }, 'action soft tt-add-to-cart-btn');
    addTkPrevCartBtn.setAttribute('data-tt-add-to-cart', 'ticket');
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
      return;
    }
    const summary = computeTicketCartSummary([...ticketState.cart.values()], { markup: ticketState.markup });
    if (summary.totalQty <= 0) {
      sec.classList.remove('has-sticky-bar');
      return;
    }

    sec.classList.add('has-sticky-bar');
    const bar = el('div', undefined, 'tt-tkv2-cart-bar tt-ticket-sticky-bar tt-tkv25-cart-bar');
    bar.setAttribute('data-tt-tkv2-cart-bar', '1');
    bar.setAttribute('data-ticket-sticky-bar', '1');
    bar.style.position = 'fixed';
    bar.style.left = '0';
    bar.style.right = '0';
    bar.style.bottom = '0';
    bar.style.zIndex = '950';
    bar.style.paddingBottom = 'calc(10px + env(safe-area-inset-bottom, 0px))';

    const leftInfo = el('div', undefined, 'tt-tkv2-cart-info');
    leftInfo.append(
      el('span', `Đã chọn ${summary.totalQty} vé · ${summary.summaryLabel}`, 'tt-tkv2-cart-lbl'),
      el('strong', summary.missingUseDate
        ? 'Chọn ngày sử dụng'
        : (summary.hasPriced ? formatVndDot(summary.confirmedTotal) : 'Chờ Sales xác nhận'), 'tt-tkv2-cart-total')
    );

    const addTkBarCartBtn = btn('+ Thêm vào giỏ hàng', () => {
      addCurrentCartToSharedCart(null, addTkBarCartBtn);
    }, 'action p4primary tt-add-to-cart-btn tt-tkv25-add-cart-cta');
    addTkBarCartBtn.setAttribute('data-tt-add-to-cart', 'ticket');

    const previewBtn = btn('Xem trước & Hỏi Sales', () => {
      if (!requireTicketUseDateOrFocus()) return;
      ticketState.showPreview = true;
      renderV2Content();
    }, 'action soft tt-tkv2-open-preview tt-tkv25-preview-cta');
    previewBtn.setAttribute('data-tt-tkv2-open-preview', '1');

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
    const items = filterTicketsForV25(normalizedTickets, {
      query: ticketState.query || state.q || '',
      chipGroup: ticketState.chipGroup || '',
      getRowsForPark: getTicketRowsForPark,
      ticketMirrorCache: state.ticketMirrorCache
    });

    const hasFilter = Boolean(ticketState.chipGroup || normalize(ticketState.query || state.q || ''));
    filterSummary.textContent = hasFilter
      ? `Đang hiển thị ${items.length} / ${normalizedTickets.length} khu vui chơi${ticketState.chipGroup ? ` · Nhóm: ${ticketState.chipGroup}` : ''}`
      : `${normalizedTickets.length} khu vui chơi & cáp treo`;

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
      const parkRows = getTicketRowsForPark(tk);
      const selectedQtyInPark = [...ticketState.cart.values()]
        .filter((x) => x.parkId === tk.id)
        .reduce((acc, x) => acc + x.qty, 0);

      const parkItem = el('article', undefined, 'tt-tkv2-park-card tt-tkv25-park-card' + (isSelected ? ' active' : ''));
      parkItem.setAttribute('data-tt-entity-id', String(tk.id || ''));
      parkItem.setAttribute('data-tt-tkv2-park', String(tk.id || ''));

      const parkBtn = el('button', undefined, 'tt-tkv2-park-trigger tt-tkv25-park-trigger');
      parkBtn.type = 'button';
      parkBtn.setAttribute('aria-expanded', String(isSelected));
      const cardFrom = Number(tk.cardFromPrice || pickTicketCardFromPrice(tk) || 0);
      const groupBadgeLabel = classifyTicketChipGroup(tk) !== 'Khác'
        ? classifyTicketChipGroup(tk)
        : (tk.destination || 'Vé vui chơi');

      const topRow = el('div', undefined, 'tt-tkv2-park-top');
      const countBadge = selectedQtyInPark > 0
        ? el('span', `Đã chọn ${selectedQtyInPark}`, 'tt-tkv2-park-picked')
        : el('span', parkRows.length ? `${parkRows.length} loại vé` : '', 'tt-tkv2-park-count');
      countBadge.setAttribute('data-tt-tkv25-park-count-badge', '1');
      topRow.append(
        el('span', groupBadgeLabel, 'tt-tkv2-park-dest'),
        countBadge
      );

      const footRow = el('div', undefined, 'tt-tkv25-park-foot');
      const fromPriceEl = guardPrice(el(
        'span',
        cardFrom > 0 ? `Giá CTV từ ${formatVndDot(cardFrom + ticketState.markup)}` : '',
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
