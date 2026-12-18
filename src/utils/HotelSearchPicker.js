/* Times Travel CTV v6.6.0 — Reusable Diacritic-Insensitive Searchable Hotel Picker (Mục 12 Thẻ 8)
 * Zero-Emoji, Zero-CDN, 0-KB CTV bundle safe.
 */

const HSP_STYLE_ID = 'tt-hsp-styles';

const HSP_CSS = `
.tt-hsp-wrap { position: relative; width: 100%; font-family: inherit; }
.tt-hsp-trigger {
  width: 100%; min-height: 38px; padding: 7px 10px; border: 1px solid #cbd5e1;
  border-radius: 8px; background: #ffffff; color: #0f172a; font: inherit; font-size: 0.88rem;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  cursor: pointer; text-align: left;
}
.tt-hsp-trigger:focus-visible { outline: 2px solid #133c31; outline-offset: 1px; }
.tt-hsp-trigger-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.tt-hsp-trigger-caret { font-size: 0.72rem; color: #64748b; flex-shrink: 0; }
.tt-hsp-dropdown {
  position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 12000;
  background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px;
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.16); padding: 8px;
}
.tt-hsp-dropdown[hidden] { display: none !important; }
.tt-hsp-search {
  width: 100%; min-height: 36px; padding: 6px 10px; border: 1px solid #94a3b8;
  border-radius: 7px; font: inherit; font-size: 0.86rem; color: #0f172a; background: #f8fafc;
  box-sizing: border-box; margin-bottom: 6px;
}
.tt-hsp-search:focus { outline: 2px solid #133c31; background: #ffffff; }
.tt-hsp-list {
  max-height: 230px; overflow-y: auto; margin: 0; padding: 0; list-style: none;
}
.tt-hsp-item {
  padding: 8px 10px; border-radius: 6px; cursor: pointer; display: flex;
  flex-direction: column; gap: 2px; font-size: 0.86rem; color: #0f172a;
}
.tt-hsp-item:hover, .tt-hsp-item.is-active { background: #f1f5f9; }
.tt-hsp-item.is-selected { background: #ecfdf5; color: #064e3b; font-weight: 600; }
.tt-hsp-item-region { font-size: 0.76rem; color: #64748b; font-weight: 400; }
.tt-hsp-empty { padding: 10px; text-align: center; font-size: 0.84rem; color: #64748b; }
`;

export function ensureHotelSearchPickerStyles(doc = globalThis.document) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(HSP_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = HSP_STYLE_ID;
  st.textContent = HSP_CSS;
  doc.head.appendChild(st);
}

export function normalizeHotelSearchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function resolveHotelRegionLabel(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  const parts = [];
  const cityOrSub = String(hotel.city || hotel.subArea || hotel.district || '').trim();
  const province = String(hotel.province || hotel.location || '').trim();
  const area = String(hotel.area || '').trim();
  if (cityOrSub) parts.push(cityOrSub);
  if (province && normalizeHotelSearchText(province) !== normalizeHotelSearchText(cityOrSub)) {
    parts.push(province);
  }
  if (!parts.length && area) parts.push(area);
  return parts.join(', ');
}

export function formatHotelOptionLabel(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  const name = String(hotel.hotelName || hotel.name || hotel.title || hotel.id || '').trim();
  const region = resolveHotelRegionLabel(hotel);
  return region ? `${name} · ${region}` : name;
}

export function filterHotelsByQuery(hotels = [], query = '') {
  const list = Array.isArray(hotels) ? hotels.filter((h) => h && (h.id || h.hotelId)) : [];
  const normQ = normalizeHotelSearchText(query);
  if (!normQ) return list;
  const tokens = normQ.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const h of list) {
    const name = String(h.hotelName || h.name || h.title || '');
    const region = resolveHotelRegionLabel(h);
    const area = String(h.area || '');
    const gid = String(h.gid || '');
    const hayName = normalizeHotelSearchText(name);
    const hayFull = normalizeHotelSearchText(`${name} ${region} ${area} ${h.tabName || ''} ${gid}`);
    if (!tokens.every((tk) => hayFull.includes(tk))) continue;
    let score = 0;
    if (hayName.startsWith(normQ)) score += 30;
    else if (hayName.includes(normQ)) score += 20;
    if (normalizeHotelSearchText(region).includes(normQ)) score += 12;
    scored.push({ h, score, name });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'vi'));
  return scored.map((x) => x.h);
}

export function mountHotelSearchPicker(container, {
  hotels = [],
  value = '',
  emptyLabel = 'Không gắn khách sạn',
  placeholder = 'Gõ tên khách sạn hoặc khu vực (có dấu / không dấu)...',
  ariaLabel = 'Chọn khách sạn gắn vào banner',
  onChange = null
} = {}) {
  const doc = container?.ownerDocument || globalThis.document;
  if (!container || !doc) throw new Error('HOTEL_PICKER_CONTAINER_REQUIRED');
  ensureHotelSearchPickerStyles(doc);

  let allHotels = Array.isArray(hotels) ? [...hotels] : [];
  let currentVal = String(value || '');
  let isOpen = false;
  let activeIdx = 0;

  const wrap = doc.createElement('div');
  wrap.className = 'tt-hsp-wrap';
  wrap.setAttribute('data-tt-hotel-picker', '1');

  const hiddenInput = doc.createElement('input');
  hiddenInput.type = 'hidden';
  hiddenInput.className = 'tt-hsp-value';
  hiddenInput.value = currentVal;

  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'tt-hsp-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', ariaLabel);

  const triggerLabel = doc.createElement('span');
  triggerLabel.className = 'tt-hsp-trigger-label';
  const triggerCaret = doc.createElement('span');
  triggerCaret.className = 'tt-hsp-trigger-caret';
  triggerCaret.setAttribute('aria-hidden', 'true');
  triggerCaret.innerHTML = '<svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l4 4 4-4"/></svg>';
  trigger.append(triggerLabel, triggerCaret);

  const dropdown = doc.createElement('div');
  dropdown.className = 'tt-hsp-dropdown';
  dropdown.hidden = true;

  const searchInput = doc.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tt-hsp-search';
  searchInput.placeholder = placeholder;
  searchInput.autocomplete = 'off';
  searchInput.setAttribute('aria-label', placeholder);

  const listEl = doc.createElement('ul');
  listEl.className = 'tt-hsp-list';
  listEl.setAttribute('role', 'listbox');

  dropdown.append(searchInput, listEl);
  wrap.append(hiddenInput, trigger, dropdown);
  container.innerHTML = '';
  container.appendChild(wrap);

  function getHotelId(h) {
    return String(h?.id || h?.hotelId || '');
  }

  function updateTriggerText() {
    if (!currentVal) {
      triggerLabel.textContent = emptyLabel;
      return;
    }
    const found = allHotels.find((h) => getHotelId(h) === currentVal);
    triggerLabel.textContent = found ? formatHotelOptionLabel(found) : `${currentVal}`;
  }

  function selectValue(nextId, hotelObj = null, notify = true) {
    currentVal = String(nextId || '');
    hiddenInput.value = currentVal;
    updateTriggerText();
    closeDropdown();
    if (notify && typeof onChange === 'function') {
      onChange(currentVal, hotelObj);
    }
  }

  function renderOptions() {
    const q = searchInput.value || '';
    const filtered = filterHotelsByQuery(allHotels, q);
    listEl.innerHTML = '';
    const entries = [{ id: '', hotel: null, title: emptyLabel, region: '' }];
    for (const h of filtered) {
      const id = getHotelId(h);
      if (!id) continue;
      entries.push({
        id,
        hotel: h,
        title: String(h.hotelName || h.name || h.title || id).trim(),
        region: resolveHotelRegionLabel(h)
      });
    }

    if (entries.length === 1 && q.trim()) {
      // Keep "Không gắn khách sạn" + show no match notice
      const liEmpty = buildOptionNode(entries[0], 0);
      listEl.appendChild(liEmpty);
      const msg = doc.createElement('li');
      msg.className = 'tt-hsp-empty';
      msg.textContent = 'Không tìm thấy khách sạn phù hợp';
      listEl.appendChild(msg);
      return;
    }

    if (activeIdx >= entries.length) activeIdx = 0;
    entries.forEach((entry, idx) => {
      listEl.appendChild(buildOptionNode(entry, idx));
    });
  }

  function buildOptionNode(entry, idx) {
    const li = doc.createElement('li');
    li.className = 'tt-hsp-item'
      + (entry.id === currentVal ? ' is-selected' : '')
      + (idx === activeIdx ? ' is-active' : '');
    li.setAttribute('role', 'option');
    li.setAttribute('data-hotel-id', entry.id);
    li.setAttribute('aria-selected', entry.id === currentVal ? 'true' : 'false');

    const titleSpan = doc.createElement('span');
    titleSpan.className = 'tt-hsp-item-title';
    titleSpan.textContent = entry.region ? `${entry.title} · ${entry.region}` : entry.title;
    li.appendChild(titleSpan);

    li.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      selectValue(entry.id, entry.hotel, true);
    });
    li.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      selectValue(entry.id, entry.hotel, true);
    });
    return li;
  }

  function openDropdown() {
    if (isOpen) return;
    isOpen = true;
    dropdown.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    searchInput.value = '';
    activeIdx = 0;
    renderOptions();
    try { searchInput.focus(); } catch (_) {}
  }

  function closeDropdown() {
    if (!isOpen) return;
    isOpen = false;
    dropdown.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }

  trigger.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (isOpen) closeDropdown();
    else openDropdown();
  });

  searchInput.addEventListener('input', () => {
    activeIdx = 0;
    renderOptions();
  });

  searchInput.addEventListener('keydown', (ev) => {
    const items = Array.from(listEl.querySelectorAll('.tt-hsp-item'));
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeDropdown();
      try { trigger.focus(); } catch (_) {}
      return;
    }
    if (ev.key === 'ArrowDown' && items.length) {
      ev.preventDefault();
      activeIdx = (activeIdx + 1) % items.length;
      renderOptions();
      return;
    }
    if (ev.key === 'ArrowUp' && items.length) {
      ev.preventDefault();
      activeIdx = (activeIdx - 1 + items.length) % items.length;
      renderOptions();
      return;
    }
    if (ev.key === 'Enter' && items.length) {
      ev.preventDefault();
      const target = items[activeIdx] || items[0];
      const chosenId = target?.getAttribute('data-hotel-id') ?? '';
      const hotelObj = chosenId ? allHotels.find((h) => getHotelId(h) === chosenId) || null : null;
      selectValue(chosenId, hotelObj, true);
    }
  });

  const onDocClick = (ev) => {
    if (!isOpen) return;
    if (!wrap.contains(ev.target)) closeDropdown();
  };
  doc.addEventListener('click', onDocClick);

  updateTriggerText();

  return {
    root: wrap,
    getValue() {
      return currentVal;
    },
    setValue(nextId, { silent = true } = {}) {
      const id = String(nextId || '');
      const hotelObj = id ? allHotels.find((h) => getHotelId(h) === id) || null : null;
      selectValue(id, hotelObj, !silent);
    },
    setHotels(nextHotels = []) {
      allHotels = Array.isArray(nextHotels) ? [...nextHotels] : [];
      updateTriggerText();
      if (isOpen) renderOptions();
    },
    open: openDropdown,
    close: closeDropdown,
    destroy() {
      doc.removeEventListener('click', onDocClick);
      container.innerHTML = '';
    }
  };
}
