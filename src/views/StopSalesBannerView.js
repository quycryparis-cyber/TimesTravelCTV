/* TimesTravelCTV v6.8.28 | Compact Stop Sales Banner View (#12)
 * - Preserves full container width and 100% of original alert data
 * - Desktop: single compact horizontal row (40-48px tall), soft blush cream background (#fff7f5), 1px soft pink border,
 *   compact deep-red STOP SALES badge, hotel name, stop dates, and 'Xem khách sạn →' link
 * - Mobile: 2 compact lines (50-56px tall), full-row tap opens hotel, natural wrapping without clipping/overflow
 * - When >= 3 active alerts: shows first 2 rows + 'Xem thêm (+N)' button to expand all in-place (0 active events dropped)
 * - Zero Unicode Emoji
 */

function el(tag, text, cls) {
  const n = globalThis.document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}

function formatStopDatesText(alert) {
  const rawDates = String(alert?.stopDates || '').normalize('NFC').trim();
  if (rawDates) {
    if (/^(?:Đặt\s+phòng|Lưu\s+trú|Ngày|Áp\s+dụng|Dừng\s+bán)/i.test(rawDates)) {
      return rawDates;
    }
    return `Đặt phòng/lưu trú: ${rawDates}`;
  }
  return String(alert?.summary || alert?.description || '').normalize('NFC').trim();
}

function resolveHotelTitle(alert) {
  return String(alert?.title || alert?.hotelName || 'Thông báo Stop Sales')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pure helper partitioning active Stop Sales alerts according to [12.1] A:
 * - Always filters out inactive entries (`active === false`).
 * - When active count <= maxCollapsed (default 2): shows all, no toggle button.
 * - When active count >= 3 and not expanded: shows first 2 rows + hiddenCount = total - 2.
 */
export function partitionStopSalesAlerts(stopAlerts = [], { maxCollapsed = 2, expanded = false } = {}) {
  const active = (Array.isArray(stopAlerts) ? stopAlerts : []).filter((a) => a && a.active !== false);
  const cap = Math.max(1, Number(maxCollapsed) || 2);
  const canToggle = active.length > cap;
  const visible = (canToggle && !expanded) ? active.slice(0, cap) : active;
  const hiddenCount = Math.max(0, active.length - visible.length);
  return {
    total: active.length,
    visible,
    hiddenCount,
    canToggle,
    expanded: Boolean(canToggle && expanded)
  };
}

/**
 * Renders the compact Stop Sales alert banner into `container` (or returns the <section> directly
 * if called as `renderStopSalesBannerCompact(stopAlerts, opts)`).
 */
export function renderStopSalesBannerCompact(container, stopAlerts, opts = {}) {
  let hostEl = container;
  let alerts = stopAlerts;
  let options = opts;
  if (Array.isArray(container)) {
    hostEl = null;
    alerts = container;
    options = stopAlerts && typeof stopAlerts === 'object' ? stopAlerts : {};
  }

  const maxCollapsed = Math.max(1, Number(options.maxCollapsed) || 2);
  let isExpanded = Boolean(options.initialExpanded);
  const onSelectHotel = typeof options.onSelectHotel === 'function' ? options.onSelectHotel : null;

  const initialPart = partitionStopSalesAlerts(alerts, { maxCollapsed, expanded: isExpanded });
  if (!initialPart.total) {
    if (hostEl && options.clearContainer) hostEl.replaceChildren();
    return null;
  }

  const section = el('section', undefined, 'tt-stopv2-strip');
  section.setAttribute('data-tt-slot', 'stop-strip');
  section.setAttribute('data-tt-stop-banner', 'compact-v2');
  section.setAttribute('data-tt-stop-total', String(initialPart.total));
  section.setAttribute('aria-label', 'Cảnh báo Stop Sales mới nhất');

  const listWrap = el('div', undefined, 'tt-stopv2-list');
  const toggleBtn = el('button', '', 'tt-stopv2-toggle');
  toggleBtn.type = 'button';
  toggleBtn.setAttribute('data-tt-stop-toggle', '1');

  const drawRows = () => {
    const part = partitionStopSalesAlerts(alerts, { maxCollapsed, expanded: isExpanded });
    listWrap.replaceChildren();
    section.setAttribute('data-tt-stop-expanded', part.expanded ? '1' : '0');

    for (const st of part.visible) {
      const hasHotelLink = Boolean(st.hotelId);
      const rowTag = hasHotelLink ? 'button' : 'div';
      const row = el(rowTag, undefined, 'tt-stopv2-row' + (hasHotelLink ? ' is-clickable' : ''));
      if (hasHotelLink) row.type = 'button';
      row.setAttribute('data-tt-slot', 'stop-row');
      row.setAttribute('data-tt-entity-id', String(st.id || st.hotelId || ''));

      const main = el('div', undefined, 'tt-stopv2-main');
      const head = el('div', undefined, 'tt-stopv2-head');
      const badge = el('span', 'STOP SALES', 'tt-stopv2-badge');
      const hotel = el('strong', resolveHotelTitle(st), 'tt-stopv2-hotel');
      hotel.setAttribute('data-tt-slot', 'stop-title');
      head.append(badge, hotel);

      const dateStr = formatStopDatesText(st);
      main.append(head);
      if (dateStr) {
        const sep = el('span', '|', 'tt-stopv2-sep');
        sep.setAttribute('aria-hidden', 'true');
        const dates = el('span', dateStr, 'tt-stopv2-dates');
        dates.setAttribute('data-tt-slot', 'stop-desc');
        main.append(sep, dates);
      }

      row.append(main);

      if (hasHotelLink) {
        const cta = el('span', 'Xem khách sạn →', 'tt-stopv2-cta');
        cta.setAttribute('data-tt-slot', 'deal-cta');
        const chev = el('span', '›', 'tt-stopv2-chevron');
        chev.setAttribute('aria-hidden', 'true');
        row.append(cta, chev);
        row.onclick = () => {
          onSelectHotel?.(st.hotelId, st);
        };
      }

      listWrap.append(row);
    }

    if (part.canToggle) {
      toggleBtn.hidden = false;
      toggleBtn.setAttribute('aria-expanded', part.expanded ? 'true' : 'false');
      toggleBtn.textContent = part.expanded ? 'Thu gọn' : `Xem thêm (+${part.hiddenCount})`;
    } else {
      toggleBtn.hidden = true;
    }
  };

  toggleBtn.onclick = () => {
    isExpanded = !isExpanded;
    drawRows();
    options.onToggle?.(isExpanded);
  };

  section.append(listWrap, toggleBtn);
  drawRows();

  if (hostEl && typeof hostEl.append === 'function') {
    if (options.clearContainer) hostEl.replaceChildren(section);
    else hostEl.append(section);
  }
  return section;
}
