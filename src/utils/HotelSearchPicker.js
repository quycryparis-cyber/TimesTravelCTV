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
.tt-hsp-item-main { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tt-hsp-item-code {
  font-size: 0.72rem; font-weight: 700; color: #163A32; background: #E8F2EE;
  border: 1px solid #C6DDD3; border-radius: 999px; padding: 1px 7px; flex-shrink: 0;
}
.tt-hsp-item-region { font-size: 0.76rem; color: #64748b; font-weight: 400; }
.tt-hsp-empty { padding: 10px; text-align: center; font-size: 0.84rem; color: #64748b; }
.tt-hsp-combo-box { position: relative; display: flex; align-items: center; width: 100%; }
.tt-hsp-combo-input {
  width: 100%; min-height: 40px; padding: 7px 32px 7px 11px; border: 1px solid #C5D3CC;
  border-radius: 10px; background: #ffffff; color: #0f172a; font: inherit; font-size: 0.9rem;
  font-weight: 600; box-sizing: border-box;
}
.tt-hsp-combo-input:focus { outline: 2px solid #163A32; outline-offset: 1px; border-color: #163A32; }
.tt-hsp-combo-toggle {
  position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
  width: 28px; height: 28px; border: 0; background: transparent; color: #64748b;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  border-radius: 6px; padding: 0;
}
.tt-hsp-combo-toggle:hover { background: #f1f5f9; color: #0f172a; }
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

export function resolveHotelSupplierCode(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  return String(
    hotel.supplierCode
    || hotel.nccCode
    || hotel.hotelCode
    || hotel.shortCode
    || hotel.code
    || ''
  ).trim();
}

export function resolveHotelDisplayName(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  return String(
    hotel.fullHotelName
    || hotel.hotelName
    || hotel.name
    || hotel.title
    || hotel.id
    || ''
  ).trim();
}

export function formatHotelOptionLabel(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  const name = resolveHotelDisplayName(hotel);
  const region = resolveHotelRegionLabel(hotel);
  return region ? `${name} · ${region}` : name;
}

function buildHotelAcronym(normText) {
  return String(normText || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('');
}

export function filterHotelsByQuery(hotels = [], query = '') {
  const list = Array.isArray(hotels)
    ? hotels.filter((h) => h && (h.id || h.hotelId || h.code || h.supplierCode || h.hotelName || h.fullHotelName || h.name))
    : [];
  const normQ = normalizeHotelSearchText(query);
  if (!normQ) return list;
  const compactQ = normQ.replace(/\s+/g, '');
  const tokens = normQ.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const h of list) {
    const name = resolveHotelDisplayName(h);
    const shortName = String(h.hotelName || h.shortName || h.brand || '').trim();
    const region = resolveHotelRegionLabel(h);
    const area = String(h.area || '');
    const address = String(h.address || '');
    const code = resolveHotelSupplierCode(h);
    const idStr = String(h.id || h.hotelId || '');
    const gid = String(h.gid || '');
    const aliases = Array.isArray(h.aliases)
      ? h.aliases.join(' ')
      : String(h.aliases || h.keywords || h.tags || '');
    const hayName = normalizeHotelSearchText(`${name} ${shortName}`);
    const hayCode = normalizeHotelSearchText(`${code} ${gid} ${idStr}`);
    const hayAliases = normalizeHotelSearchText(aliases);
    const acronym = buildHotelAcronym(normalizeHotelSearchText(name));
    const shortAcronym = buildHotelAcronym(normalizeHotelSearchText(shortName));
    const hayFull = `${hayName} ${hayCode} ${hayAliases} ${normalizeHotelSearchText(`${region} ${area} ${address} ${h.tabName || ''}`)} ${acronym} ${shortAcronym}`;

    const tokenMatch = tokens.every((tk) => hayFull.includes(tk));
    const acronymMatch = compactQ.length >= 2 && (acronym.startsWith(compactQ) || shortAcronym.startsWith(compactQ));
    if (!tokenMatch && !acronymMatch) continue;

    let score = 0;
    const normCode = normalizeHotelSearchText(code);
    if (normCode && normCode === normQ) score += 60;
    else if (normCode && normCode.startsWith(normQ)) score += 45;
    if (hayName.startsWith(normQ)) score += 35;
    else if (hayName.split(/\s+/).some((w) => w.startsWith(normQ))) score += 28;
    else if (hayName.includes(normQ)) score += 20;
    if (acronymMatch || (hayAliases && hayAliases.includes(normQ))) score += 18;
    if (normalizeHotelSearchText(region).includes(normQ)) score += 12;
    scored.push({ h, score, name });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'vi'));
  return scored.map((x) => x.h);
}

export function mountHotelSearchPicker(container, {
  hotels = [],
  value = '',
  initialText = '',
  mode = 'select',
  emptyLabel = 'Không gắn khách sạn',
  placeholder = 'Gõ tên khách sạn hoặc khu vực (có dấu / không dấu)...',
  ariaLabel = 'Chọn khách sạn gắn vào banner',
  inputAttrs = null,
  onChange = null,
  onTextInput = null
} = {}) {
  const doc = container?.ownerDocument || globalThis.document;
  if (!container || !doc) throw new Error('HOTEL_PICKER_CONTAINER_REQUIRED');
  ensureHotelSearchPickerStyles(doc);

  let allHotels = Array.isArray(hotels) ? [...hotels] : [];
  let currentVal = String(value || '');
  let isOpen = false;
  let activeIdx = 0;
  const isCombobox = mode === 'combobox';

  const wrap = doc.createElement('div');
  wrap.className = 'tt-hsp-wrap';
  wrap.setAttribute('data-tt-hotel-picker', '1');
  if (isCombobox) wrap.setAttribute('data-tt-hotel-picker-mode', 'combobox');

  const hiddenInput = doc.createElement('input');
  hiddenInput.type = 'hidden';
  hiddenInput.className = 'tt-hsp-value';
  hiddenInput.value = currentVal;

  function getHotelId(h) {
    return String(h?.id || h?.hotelId || resolveHotelSupplierCode(h) || '');
  }

  let trigger = null;
  let triggerLabel = null;
  let comboInput = null;
  let comboToggleBtn = null;

  const dropdown = doc.createElement('div');
  dropdown.className = 'tt-hsp-dropdown';
  dropdown.hidden = true;

  let searchInput = null;

  if (isCombobox) {
    const comboBox = doc.createElement('div');
    comboBox.className = 'tt-hsp-combo-box';

    comboInput = doc.createElement('input');
    comboInput.type = 'text';
    comboInput.className = 'tt-hsp-combo-input';
    comboInput.placeholder = placeholder;
    comboInput.autocomplete = 'off';
    comboInput.setAttribute('role', 'combobox');
    comboInput.setAttribute('aria-autocomplete', 'list');
    comboInput.setAttribute('aria-expanded', 'false');
    comboInput.setAttribute('aria-label', ariaLabel);
    if (inputAttrs && typeof inputAttrs === 'object') {
      for (const [k, v] of Object.entries(inputAttrs)) {
        if (v !== undefined && v !== null) comboInput.setAttribute(k, String(v));
      }
    }
    const initFound = currentVal ? allHotels.find((h) => getHotelId(h) === currentVal) : null;
    comboInput.value = String(initialText || (initFound ? resolveHotelDisplayName(initFound) : ''));

    comboToggleBtn = doc.createElement('button');
    comboToggleBtn.type = 'button';
    comboToggleBtn.className = 'tt-hsp-combo-toggle';
    comboToggleBtn.setAttribute('aria-label', 'Mở danh sách khách sạn');
    comboToggleBtn.innerHTML = '<svg width="12" height="7" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l4 4 4-4"/></svg>';

    comboBox.append(comboInput, comboToggleBtn);
    searchInput = comboInput;
    wrap.append(hiddenInput, comboBox, dropdown);
  } else {
    trigger = doc.createElement('button');
    trigger.type = 'button';
    trigger.className = 'tt-hsp-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', ariaLabel);

    triggerLabel = doc.createElement('span');
    triggerLabel.className = 'tt-hsp-trigger-label';
    const triggerCaret = doc.createElement('span');
    triggerCaret.className = 'tt-hsp-trigger-caret';
    triggerCaret.setAttribute('aria-hidden', 'true');
    triggerCaret.innerHTML = '<svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l4 4 4-4"/></svg>';
    trigger.append(triggerLabel, triggerCaret);

    searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'tt-hsp-search';
    searchInput.placeholder = placeholder;
    searchInput.autocomplete = 'off';
    searchInput.setAttribute('aria-label', placeholder);
    dropdown.append(searchInput);
    wrap.append(hiddenInput, trigger, dropdown);
  }

  const listEl = doc.createElement('ul');
  listEl.className = 'tt-hsp-list';
  listEl.setAttribute('role', 'listbox');
  dropdown.append(listEl);

  container.innerHTML = '';
  container.appendChild(wrap);

  function updateTriggerText() {
    if (isCombobox) {
      if (currentVal) {
        const found = allHotels.find((h) => getHotelId(h) === currentVal);
        if (found) comboInput.value = resolveHotelDisplayName(found);
      }
      return;
    }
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
    if (isCombobox && comboInput) {
      comboInput.value = hotelObj ? resolveHotelDisplayName(hotelObj) : (currentVal ? comboInput.value : '');
    } else {
      updateTriggerText();
    }
    closeDropdown();
    if (notify && typeof onChange === 'function') {
      onChange(currentVal, hotelObj);
    }
  }

  function renderOptions() {
    const q = searchInput.value || '';
    const filtered = filterHotelsByQuery(allHotels, q);
    listEl.innerHTML = '';
    const entries = isCombobox ? [] : [{ id: '', hotel: null, title: emptyLabel, code: '', region: '' }];
    for (const h of filtered) {
      const id = getHotelId(h);
      if (!id) continue;
      entries.push({
        id,
        hotel: h,
        title: resolveHotelDisplayName(h) || id,
        code: resolveHotelSupplierCode(h),
        region: resolveHotelRegionLabel(h)
      });
    }

    if ((isCombobox && entries.length === 0) || (!isCombobox && entries.length === 1 && q.trim())) {
      if (!isCombobox) listEl.appendChild(buildOptionNode(entries[0], 0));
      const msg = doc.createElement('li');
      msg.className = 'tt-hsp-empty';
      msg.textContent = q.trim()
        ? 'Không thấy NCC khớp trong danh mục — giữ nguyên tên đang nhập'
        : 'Chưa có danh sách khách sạn trong danh mục';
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
      + (entry.id && entry.id === currentVal ? ' is-selected' : '')
      + (idx === activeIdx ? ' is-active' : '');
    li.setAttribute('role', 'option');
    li.setAttribute('data-hotel-id', entry.id);
    if (entry.code) li.setAttribute('data-hotel-code', entry.code);
    li.setAttribute('aria-selected', entry.id === currentVal ? 'true' : 'false');

    const mainRow = doc.createElement('div');
    mainRow.className = 'tt-hsp-item-main';
    const titleSpan = doc.createElement('span');
    titleSpan.className = 'tt-hsp-item-title';
    titleSpan.textContent = isCombobox
      ? entry.title
      : (entry.region ? `${entry.title} · ${entry.region}` : entry.title);
    mainRow.appendChild(titleSpan);
    if (entry.code) {
      const codeBadge = doc.createElement('span');
      codeBadge.className = 'tt-hsp-item-code';
      codeBadge.textContent = entry.code;
      mainRow.appendChild(codeBadge);
    }
    li.appendChild(mainRow);

    if (isCombobox && entry.region) {
      const regSpan = doc.createElement('span');
      regSpan.className = 'tt-hsp-item-region';
      regSpan.textContent = entry.region;
      li.appendChild(regSpan);
    }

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

  function openDropdown({ clearSearch = !isCombobox } = {}) {
    if (isOpen) {
      renderOptions();
      return;
    }
    isOpen = true;
    dropdown.hidden = false;
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    if (comboInput) comboInput.setAttribute('aria-expanded', 'true');
    if (clearSearch && searchInput) searchInput.value = '';
    activeIdx = 0;
    renderOptions();
    if (!isCombobox) {
      try { searchInput.focus(); } catch (_) {}
    }
  }

  function closeDropdown() {
    if (!isOpen) return;
    isOpen = false;
    dropdown.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (comboInput) comboInput.setAttribute('aria-expanded', 'false');
  }

  if (trigger) {
    trigger.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (isOpen) closeDropdown();
      else openDropdown();
    });
  }

  if (comboToggleBtn) {
    comboToggleBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (isOpen) closeDropdown();
      else {
        openDropdown({ clearSearch: false });
        try { comboInput.focus(); } catch (_) {}
      }
    });
  }

  if (comboInput) {
    comboInput.addEventListener('focus', () => {
      if (allHotels.length > 0) openDropdown({ clearSearch: false });
    });
    comboInput.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (allHotels.length > 0) openDropdown({ clearSearch: false });
    });
  }

  searchInput.addEventListener('input', () => {
    activeIdx = 0;
    if (isCombobox) {
      currentVal = '';
      hiddenInput.value = '';
      if (allHotels.length > 0) {
        if (!isOpen) {
          isOpen = true;
          dropdown.hidden = false;
          comboInput.setAttribute('aria-expanded', 'true');
        }
        renderOptions();
      }
      if (typeof onTextInput === 'function') {
        onTextInput(comboInput.value);
      }
    } else {
      renderOptions();
    }
  });

  searchInput.addEventListener('keydown', (ev) => {
    const items = Array.from(listEl.querySelectorAll('.tt-hsp-item'));
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeDropdown();
      try { (trigger || comboInput)?.focus(); } catch (_) {}
      return;
    }
    if (ev.key === 'ArrowDown') {
      if (!isOpen && isCombobox && allHotels.length > 0) {
        ev.preventDefault();
        openDropdown({ clearSearch: false });
        return;
      }
      if (items.length) {
        ev.preventDefault();
        activeIdx = (activeIdx + 1) % items.length;
        renderOptions();
      }
      return;
    }
    if (ev.key === 'ArrowUp' && items.length) {
      ev.preventDefault();
      activeIdx = (activeIdx - 1 + items.length) % items.length;
      renderOptions();
      return;
    }
    if (ev.key === 'Enter' && isOpen && items.length) {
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
    input: isCombobox ? comboInput : searchInput,
    dropdown,
    listEl,
    getValue() {
      return currentVal;
    },
    getText() {
      return isCombobox ? String(comboInput?.value || '') : String(triggerLabel?.textContent || '');
    },
    setText(nextText = '') {
      if (isCombobox && comboInput) comboInput.value = String(nextText || '');
    },
    setValue(nextId, { silent = true } = {}) {
      const id = String(nextId || '');
      const hotelObj = id ? allHotels.find((h) => getHotelId(h) === id) || null : null;
      selectValue(id, hotelObj, !silent);
    },
    setHotels(nextHotels = []) {
      allHotels = Array.isArray(nextHotels) ? [...nextHotels] : [];
      if (!isCombobox) updateTriggerText();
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
