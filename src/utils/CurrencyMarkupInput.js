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

/**
 * v6.8.6 (#24): Unified integer VND dot formatter WITHOUT trailing 'đ' (for live money input fields).
 * Preserves empty string `""` vs `"0"` distinctly.
 */
export function formatVndNumberDots(intVal) {
  if (intVal === null || intVal === undefined || intVal === '') return '';
  const n = typeof intVal === 'number' ? intVal : Number(String(intVal).replace(/\./g, ''));
  if (!Number.isFinite(n)) return '';
  const sign = n < 0 ? '-' : '';
  const absInt = Math.round(Math.abs(n));
  const grouped = String(absInt).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped}`;
}

/**
 * v6.8.6 (#24): Strict VND input parser that rejects ambiguous decimals/shorthand ('2.5', '1.500,50', '1.20.000', '2tr').
 */
export function parseStrictVndInput(raw, { allowEmpty = true, allowNegative = false } = {}) {
  if (raw === null || raw === undefined) {
    if (allowEmpty) return { ok: true, value: null, isEmpty: true, error: '', message: '' };
    return { ok: false, value: null, isEmpty: true, error: 'EMPTY_VND_VALUE', message: 'Vui lòng nhập số tiền VND.' };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      return { ok: false, value: null, isEmpty: false, error: 'AMBIGUOUS_VND_FORMAT', message: 'Số tiền VND phải là số nguyên.' };
    }
    if (!allowNegative && raw < 0) {
      return { ok: false, value: null, isEmpty: false, error: 'NEGATIVE_VND_NOT_ALLOWED', message: 'Số tiền không được âm.' };
    }
    return { ok: true, value: raw, isEmpty: false, error: '', message: '' };
  }

  let s = String(raw).trim();
  if (!s) {
    if (allowEmpty) return { ok: true, value: null, isEmpty: true, error: '', message: '' };
    return { ok: false, value: null, isEmpty: true, error: 'EMPTY_VND_VALUE', message: 'Vui lòng nhập số tiền VND.' };
  }
  // Strip optional trailing VND/đ unit and surrounding spaces
  s = s.replace(/\s*(?:vnđ|vnd|đ)\s*$/i, '').trim();
  let negative = false;
  if (s.startsWith('-')) {
    if (!allowNegative) {
      return { ok: false, value: null, isEmpty: false, error: 'NEGATIVE_VND_NOT_ALLOWED', message: 'Số tiền không được âm.' };
    }
    negative = true;
    s = s.slice(1).trim();
  }
  if (!s) {
    return { ok: false, value: null, isEmpty: false, error: 'AMBIGUOUS_VND_FORMAT', message: 'Định dạng số tiền không hợp lệ.' };
  }
  // Reject any letters or unsupported characters (e.g. '2tr', '500k', '2.5m')
  if (/[^0-9.,\s]/.test(s)) {
    return {
      ok: false,
      value: null,
      isEmpty: false,
      error: 'AMBIGUOUS_VND_FORMAT',
      message: 'Định dạng tiền không hợp lệ — vui lòng chỉ nhập số nguyên VND (vd 2.000.000).'
    };
  }
  const compact = s.replace(/\s+/g, '');
  const isPlainDigits = /^\d+$/.test(compact);
  const isDotGrouped = /^\d{1,3}(?:\.\d{3})+$/.test(compact);
  const isCommaGrouped = /^\d{1,3}(?:,\d{3})+$/.test(compact);
  if (!isPlainDigits && !isDotGrouped && !isCommaGrouped) {
    return {
      ok: false,
      value: null,
      isEmpty: false,
      error: 'AMBIGUOUS_VND_FORMAT',
      message: 'Số tiền chứa dấu chấm/phẩy không đúng chuẩn hàng nghìn — vui lòng kiểm tra lại (vd 2.000.000).'
    };
  }
  const digits = compact.replace(/[.,]/g, '');
  const n = Number(digits);
  if (!Number.isSafeInteger(n)) {
    return { ok: false, value: null, isEmpty: false, error: 'VND_OUT_OF_RANGE', message: 'Số tiền vượt quá giới hạn cho phép.' };
  }
  const signed = negative ? -n : n;
  return { ok: true, value: signed, isEmpty: false, error: '', message: '' };
}

/**
 * v6.8.6 (#24): Attach unified live dot-separator formatting to ANY VND text input across Ops & CTV Portal.
 * - Preserves cursor caret position across formatting edits & handles Backspace right after a dot.
 * - Supports `attachInputListener: false` so callers using `inp.oninput = ...` keep full backward compatibility.
 */
export function bindVndMoneyInput(inputEl, {
  allowEmpty = true,
  allowNegative = false,
  errorEl = null,
  attachInputListener = true,
  attachBlurListener = true,
  useOnInputProp = false,
  onValidChange = null,
  onError = null
} = {}) {
  if (!inputEl) {
    return { handleInput: () => null, handleBlur: () => null, getValue: () => null, setValue: () => {}, destroy: () => {} };
  }
  try {
    if (inputEl.type === 'number') inputEl.type = 'text';
  } catch (_) {}
  inputEl.inputMode = allowNegative ? 'text' : 'numeric';
  inputEl.autocomplete = 'off';
  inputEl.setAttribute('data-tt-vnd-input', '1');

  let lastValidValue = null;
  let hasError = false;
  let suppressNextInternalInput = false;

  const setErrState = (msg) => {
    hasError = Boolean(msg);
    if (inputEl.classList) inputEl.classList.toggle('is-vnd-error', hasError);
    if (hasError) inputEl.setAttribute('aria-invalid', 'true');
    else inputEl.removeAttribute('aria-invalid');
    if (errorEl) {
      errorEl.textContent = msg || '';
      errorEl.hidden = !msg;
    }
  };

  const formatPreservingCaret = (rawStr) => {
    const start = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : rawStr.length;
    const isNeg = allowNegative && rawStr.trim().startsWith('-');
    let digitsLeftOfCaret = 0;
    for (let i = 0; i < Math.min(start, rawStr.length); i++) {
      if (rawStr[i] >= '0' && rawStr[i] <= '9') digitsLeftOfCaret += 1;
    }
    const stripped = rawStr.replace(/[^\d]/g, '');
    if (!stripped) {
      inputEl.value = isNeg ? '-' : '';
      return;
    }
    const cleanDigits = stripped.length > 1 ? stripped.replace(/^0+(?=\d)/, '') : stripped;
    const leadingZerosDropped = stripped.length - cleanDigits.length;
    const targetDigits = Math.max(0, digitsLeftOfCaret - leadingZerosDropped);
    const formatted = `${isNeg ? '-' : ''}${cleanDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
    inputEl.value = formatted;
    if (typeof inputEl.setSelectionRange === 'function') {
      let seen = 0;
      let nextPos = isNeg ? 1 : 0;
      for (let i = isNeg ? 1 : 0; i < formatted.length; i++) {
        if (seen >= targetDigits) break;
        if (formatted[i] >= '0' && formatted[i] <= '9') seen += 1;
        nextPos = i + 1;
      }
      if (targetDigits === 0 && cleanDigits === '0' && digitsLeftOfCaret > 0) nextPos = formatted.length;
      try {
        inputEl.setSelectionRange(nextPos, nextPos);
      } catch (_) {}
    }
  };

  const handleInput = () => {
    if (suppressNextInternalInput) {
      suppressNextInternalInput = false;
      return lastValidValue;
    }
    const raw = String(inputEl.value ?? '');
    const trimmed = raw.trim();
    if (!trimmed) {
      if (allowEmpty) {
        lastValidValue = null;
        setErrState('');
        if (typeof onValidChange === 'function') onValidChange(null, { isEmpty: true });
      } else {
        setErrState('Vui lòng nhập số tiền VND.');
        if (typeof onError === 'function') onError({ error: 'EMPTY_VND_VALUE', message: 'Vui lòng nhập số tiền VND.' });
      }
      return lastValidValue;
    }
    if (allowNegative && trimmed === '-') {
      setErrState('');
      return lastValidValue;
    }
    // Check for ambiguous letters / decimal separators before auto-formatting
    const noUnit = trimmed.replace(/\s*(?:vnđ|vnd|đ)\s*$/i, '').trim();
    if (/[^0-9.,\-\s]/.test(noUnit)) {
      const errObj = { error: 'AMBIGUOUS_VND_FORMAT', message: 'Định dạng tiền không hợp lệ — chỉ nhập số nguyên VND (vd 2.000.000).' };
      setErrState(errObj.message);
      if (typeof onError === 'function') onError(errObj);
      return lastValidValue;
    }
    if (/,/.test(noUnit) && !/^-?\d{1,3}(?:,\d{3})+$/.test(noUnit.replace(/\s+/g, ''))) {
      const errObj = { error: 'AMBIGUOUS_VND_FORMAT', message: 'Số tiền chứa dấu phẩy không đúng chuẩn hàng nghìn — vui lòng kiểm tra lại.' };
      setErrState(errObj.message);
      if (typeof onError === 'function') onError(errObj);
      return lastValidValue;
    }
    formatPreservingCaret(noUnit);
    const parsed = parseStrictVndInput(inputEl.value, { allowEmpty, allowNegative });
    if (!parsed.ok) {
      setErrState(parsed.message);
      if (typeof onError === 'function') onError(parsed);
      return lastValidValue;
    }
    lastValidValue = parsed.value;
    setErrState('');
    if (typeof onValidChange === 'function') onValidChange(parsed.value, { isEmpty: parsed.isEmpty });
    return lastValidValue;
  };

  const handleBlur = () => {
    const parsed = parseStrictVndInput(inputEl.value, { allowEmpty, allowNegative });
    if (!parsed.ok) {
      setErrState(parsed.message);
      if (typeof onError === 'function') onError(parsed);
      return lastValidValue;
    }
    lastValidValue = parsed.value;
    inputEl.value = parsed.isEmpty ? '' : formatVndNumberDots(parsed.value);
    setErrState('');
    if (typeof onValidChange === 'function') onValidChange(parsed.value, { isEmpty: parsed.isEmpty });
    return lastValidValue;
  };

  const handleKeyDown = (ev) => {
    if (ev.key === 'Backspace' && typeof inputEl.selectionStart === 'number' && inputEl.selectionStart === inputEl.selectionEnd) {
      const pos = inputEl.selectionStart;
      if (pos > 1 && inputEl.value[pos - 1] === '.') {
        ev.preventDefault();
        const nextVal = inputEl.value.slice(0, pos - 2) + inputEl.value.slice(pos);
        inputEl.value = nextVal;
        try { inputEl.setSelectionRange(pos - 2, pos - 2); } catch (_) {}
        if (typeof inputEl.oninput === 'function' && !attachInputListener) {
          inputEl.oninput(ev);
        } else {
          handleInput();
        }
      }
    }
  };

  const handlePaste = (ev) => {
    const pasted = ev?.clipboardData?.getData?.('text');
    if (pasted === undefined || pasted === null) return;
    const parsed = parseStrictVndInput(pasted, { allowEmpty, allowNegative });
    if (!parsed.ok) {
      ev.preventDefault();
      inputEl.value = String(pasted).trim();
      setErrState(parsed.message);
      if (typeof onError === 'function') onError(parsed);
      return;
    }
    ev.preventDefault();
    lastValidValue = parsed.value;
    inputEl.value = parsed.isEmpty ? '' : formatVndNumberDots(parsed.value);
    setErrState('');
    if (typeof onValidChange === 'function') onValidChange(parsed.value, { isEmpty: parsed.isEmpty });
    if (typeof inputEl.dispatchEvent === 'function') {
      const EventCtor = inputEl.ownerDocument?.defaultView?.Event || globalThis.Event;
      if (typeof EventCtor === 'function') {
        if (attachInputListener || useOnInputProp) suppressNextInternalInput = true;
        try {
          inputEl.dispatchEvent(new EventCtor('input', { bubbles: true }));
        } finally {
          suppressNextInternalInput = false;
        }
      }
    } else if (typeof inputEl.oninput === 'function' && !attachInputListener) {
      inputEl.oninput(ev);
    }
  };

  const getValue = () => {
    const parsed = parseStrictVndInput(inputEl.value, { allowEmpty, allowNegative });
    return parsed.ok ? parsed.value : null;
  };

  const setValue = (val, { silent = true } = {}) => {
    const parsed = parseStrictVndInput(val, { allowEmpty, allowNegative });
    if (parsed.ok) {
      lastValidValue = parsed.value;
      inputEl.value = parsed.isEmpty ? '' : formatVndNumberDots(parsed.value);
      setErrState('');
      if (!silent && typeof onValidChange === 'function') onValidChange(parsed.value, { isEmpty: parsed.isEmpty });
    }
  };

  // Format initial value if present
  if (String(inputEl.value || '').trim() !== '') {
    const initParsed = parseStrictVndInput(inputEl.value, { allowEmpty, allowNegative });
    if (initParsed.ok) {
      lastValidValue = initParsed.value;
      inputEl.value = initParsed.isEmpty ? '' : formatVndNumberDots(initParsed.value);
    }
  }

  if (attachInputListener && !useOnInputProp) {
    inputEl.addEventListener('input', handleInput);
  } else if (useOnInputProp) {
    inputEl.oninput = handleInput;
  }
  if (attachBlurListener !== false) {
    inputEl.addEventListener('blur', handleBlur);
  }
  inputEl.addEventListener('keydown', handleKeyDown);
  inputEl.addEventListener('paste', handlePaste);

  const destroy = () => {
    if (attachInputListener && !useOnInputProp) inputEl.removeEventListener('input', handleInput);
    if (attachBlurListener !== false) inputEl.removeEventListener('blur', handleBlur);
    inputEl.removeEventListener('keydown', handleKeyDown);
    inputEl.removeEventListener('paste', handlePaste);
  };

  return { handleInput, handleBlur, getValue, setValue, get hasError() { return hasError; }, destroy };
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
  const showPresets = opts.showPresets !== false;
  const unitText = typeof opts.unit === 'string' ? opts.unit.trim() : '';
  const placeholder = String(opts.placeholder ?? (allowEmpty ? '' : '0đ'));
  const ariaLabel = String(opts.ariaLabel || 'Cộng lãi');
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

  let currentValue = parseVndInput(opts.value, { allowEmpty });
  let menuOpen = false;
  let destroyed = false;

  const root = doc.createElement('div');
  root.className = 'tt-cmi';
  root.setAttribute('data-tt-cmi', '1');

  const topWrap = doc.createElement('div');
  topWrap.className = 'tt-cmi-top';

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

  topWrap.append(field);
  if (unitText) {
    const unitEl = doc.createElement('span');
    unitEl.className = 'tt-cmi-unit';
    unitEl.setAttribute('data-tt-cmi-unit', '1');
    unitEl.textContent = unitText;
    topWrap.append(unitEl);
  }
  topWrap.append(menu);
  root.append(topWrap);

  const presetChipBtns = [];
  if (showPresets && presets.length) {
    const presetsBar = doc.createElement('div');
    presetsBar.className = 'tt-cmi-presets';
    presetsBar.setAttribute('data-tt-cmi-presets', '1');
    presetsBar.setAttribute('role', 'group');
    presetsBar.setAttribute('aria-label', 'Chọn nhanh mức cộng lãi');
    for (const presetVal of presets) {
      const chipBtn = doc.createElement('button');
      chipBtn.type = 'button';
      chipBtn.className = 'tt-cmi-preset-chip';
      chipBtn.setAttribute('data-cmi-preset', String(presetVal));
      chipBtn.setAttribute('data-cmi-chip', String(presetVal));
      chipBtn.setAttribute('aria-pressed', 'false');
      chipBtn.textContent = presetVal === 0 ? '0đ' : `+${formatVndDot(presetVal)}`;
      chipBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setValue(presetVal, { silent: false });
        closeMenu();
      });
      presetChipBtns.push(chipBtn);
      presetsBar.appendChild(chipBtn);
    }
    root.append(presetsBar);
  }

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
    for (const chipBtn of presetChipBtns) {
      const pVal = Number(chipBtn.getAttribute('data-cmi-preset'));
      const active = currentValue !== null && pVal === currentValue;
      chipBtn.classList.toggle('is-active', active);
      chipBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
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
