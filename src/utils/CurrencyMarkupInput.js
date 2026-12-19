/* TimesTravelCTV v6.8.0 — Unified VND Dot Formatter & Markup Stepper/Dropdown Input (Mục 9)
 * - Canonical format: '1.000.000đ' (dot thousands separator, tight 'đ', 0 spaces)
 * - Single input with live dot formatting, dropdown preset list, inner up/down buttons stopping at bounds (no wrap)
 * - Preserves arbitrary custom typed amounts (e.g. '700.000đ') without snapping to presets
 * - Zero-Emoji, Zero-CDN, ESLint clean
 */

export const MARKUP_PRESETS_ROOM = Object.freeze([0, 50000, 100000, 200000, 300000, 500000]);
export const MARKUP_PRESETS_TICKET = Object.freeze([0, 20000, 50000, 100000, 200000]);

export function parseVndInput(raw, { allowEmpty = false } = {}) {
  if (raw === null || raw === undefined) return allowEmpty ? null : 0;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return allowEmpty ? null : 0;
    return Math.max(0, Math.round(raw));
  }
  const s = String(raw).trim();
  if (!s) return allowEmpty ? null : 0;
  const digits = s.replace(/[^\d]/g, '');
  if (!digits) return allowEmpty ? null : 0;
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n < 0) return allowEmpty ? null : 0;
  return n;
}

export function formatVndDot(amount) {
  if (amount === null || amount === undefined || amount === '') return '0đ';
  const n = typeof amount === 'number'
    ? (Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0)
    : parseVndInput(amount, { allowEmpty: false });
  const grouped = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${grouped}đ`;
}

function normalizePresets(presets) {
  const arr = Array.isArray(presets) ? presets : MARKUP_PRESETS_ROOM;
  const uniq = new Set();
  for (const item of arr) {
    const n = parseVndInput(item, { allowEmpty: true });
    if (n !== null) uniq.add(n);
  }
  const sorted = Array.from(uniq).sort((a, b) => a - b);
  return sorted.length ? sorted : [0];
}

function stepPresetValue(currentVal, presets, direction) {
  const cur = currentVal === null ? 0 : currentVal;
  const minP = presets[0];
  const maxP = presets[presets.length - 1];
  if (direction > 0) {
    if (cur >= maxP) return maxP;
    for (let i = 0; i < presets.length; i++) {
      if (presets[i] > cur) return presets[i];
    }
    return maxP;
  }
  if (direction < 0) {
    if (cur <= minP) return minP;
    for (let i = presets.length - 1; i >= 0; i--) {
      if (presets[i] < cur) return presets[i];
    }
    return minP;
  }
  return cur;
}

function applyInputAttrs(input, attrs) {
  if (!input || !attrs || typeof attrs !== 'object') return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === 'className' || k === 'class') {
      const extra = String(v).trim();
      if (extra) input.className = `${input.className} ${extra}`.trim();
    } else {
      input.setAttribute(k, String(v));
    }
  }
}

export function mountCurrencyMarkupInput(hostEl, opts = {}) {
  const doc = opts.doc || hostEl?.ownerDocument || globalThis.document;
  if (!hostEl || !doc) throw new Error('CURRENCY_MARKUP_HOST_REQUIRED');

  const allowEmpty = opts.allowEmpty === true;
  const presets = normalizePresets(opts.presets || MARKUP_PRESETS_ROOM);
  const placeholder = String(opts.placeholder ?? (allowEmpty ? '' : '0đ'));
  const ariaLabel = String(opts.ariaLabel || 'Cộng lãi');
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

  let currentValue = parseVndInput(opts.value, { allowEmpty });
  let menuOpen = false;
  let destroyed = false;

  const root = doc.createElement('div');
  root.className = 'tt-cmi';
  root.setAttribute('data-tt-cmi', '1');

  const field = doc.createElement('div');
  field.className = 'tt-cmi-field';

  const input = doc.createElement('input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.className = 'tt-cmi-input';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', ariaLabel);
  applyInputAttrs(input, opts.inputAttrs);

  const steppers = doc.createElement('div');
  steppers.className = 'tt-cmi-steppers';

  const upBtn = doc.createElement('button');
  upBtn.type = 'button';
  upBtn.className = 'tt-cmi-step tt-cmi-up';
  upBtn.setAttribute('aria-label', 'Tăng bậc cộng lãi');
  upBtn.setAttribute('data-cmi-step', 'up');
  upBtn.textContent = '▲';

  const downBtn = doc.createElement('button');
  downBtn.type = 'button';
  downBtn.className = 'tt-cmi-step tt-cmi-down';
  downBtn.setAttribute('aria-label', 'Giảm bậc cộng lãi');
  downBtn.setAttribute('data-cmi-step', 'down');
  downBtn.textContent = '▼';

  steppers.append(upBtn, downBtn);
  field.append(input, steppers);

  const menu = doc.createElement('div');
  menu.className = 'tt-cmi-menu';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;

  const optionBtns = [];
  for (const presetVal of presets) {
    const optBtn = doc.createElement('button');
    optBtn.type = 'button';
    optBtn.className = 'tt-cmi-option';
    optBtn.setAttribute('role', 'option');
    optBtn.setAttribute('data-cmi-preset', String(presetVal));
    optBtn.textContent = formatVndDot(presetVal);
    optBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setValue(presetVal, { silent: false });
      closeMenu();
    });
    optionBtns.push(optBtn);
    menu.appendChild(optBtn);
  }

  root.append(field, menu);
  hostEl.appendChild(root);

  function renderDisplay() {
    input.value = currentValue === null ? '' : formatVndDot(currentValue);
    const num = currentValue === null ? 0 : currentValue;
    upBtn.disabled = num >= presets[presets.length - 1];
    downBtn.disabled = num <= presets[0];
    for (const btn of optionBtns) {
      const pVal = Number(btn.getAttribute('data-cmi-preset'));
      const active = currentValue !== null && pVal === currentValue;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  function openMenu() {
    if (destroyed) return;
    menuOpen = true;
    menu.hidden = false;
  }

  function closeMenu() {
    if (!menuOpen) return;
    menuOpen = false;
    menu.hidden = true;
  }

  function setValue(n, { silent = false } = {}) {
    const parsed = parseVndInput(n, { allowEmpty });
    const changed = parsed !== currentValue;
    currentValue = parsed;
    renderDisplay();
    if (!silent && changed && onChange) {
      onChange(currentValue);
    }
  }

  function getValue() {
    return currentValue;
  }

  function handleStep(direction) {
    const next = stepPresetValue(currentValue, presets, direction);
    if (next === currentValue) {
      renderDisplay();
      return;
    }
    setValue(next, { silent: false });
  }

  const onInput = () => {
    const parsed = parseVndInput(input.value, { allowEmpty });
    const changed = parsed !== currentValue;
    currentValue = parsed;
    renderDisplay();
    if (changed && onChange) {
      onChange(currentValue);
    }
  };

  const onFocusOrClick = (ev) => {
    ev.stopPropagation();
    openMenu();
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      handleStep(1);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      handleStep(-1);
    } else if (ev.key === 'Escape') {
      closeMenu();
    } else if (ev.key === 'Enter') {
      closeMenu();
    }
  };

  const onUpClick = (ev) => {
    ev.stopPropagation();
    handleStep(1);
  };

  const onDownClick = (ev) => {
    ev.stopPropagation();
    handleStep(-1);
  };

  const onDocClick = (ev) => {
    if (!menuOpen) return;
    if (root.contains(ev.target)) return;
    closeMenu();
  };

  input.addEventListener('input', onInput);
  input.addEventListener('focus', onFocusOrClick);
  input.addEventListener('click', onFocusOrClick);
  input.addEventListener('keydown', onKeyDown);
  upBtn.addEventListener('click', onUpClick);
  downBtn.addEventListener('click', onDownClick);
  doc.addEventListener('click', onDocClick);

  renderDisplay();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    input.removeEventListener('input', onInput);
    input.removeEventListener('focus', onFocusOrClick);
    input.removeEventListener('click', onFocusOrClick);
    input.removeEventListener('keydown', onKeyDown);
    upBtn.removeEventListener('click', onUpClick);
    downBtn.removeEventListener('click', onDownClick);
    doc.removeEventListener('click', onDocClick);
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  return {
    el: root,
    input,
    getValue,
    setValue,
    destroy
  };
}
