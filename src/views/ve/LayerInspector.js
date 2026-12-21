/* TimesTravelCTV v6.5 | iLovePDF-Style 1-Click Auto Layer Scanner & 5-Tab Full Inspector
 * - Recognizes all explicit [data-tt-slot] elements AND deterministically auto-discovers
 *   any un-slotted button, link, heading, paragraph, span, image, or card in <header>/<main>/<footer>.
 * - Strict Price Guard: highlights [data-tt-sheet-locked] / .tt-price-cell as 'Khóa giá Sheet' without mutating/hiding.
 * - Meta Bar: 1-tap Scope Switch ('Chỉ mục này' <-> 'Cả nhóm (N)') + Format Painter ('Chép kiểu') + Instant Reset ('Khôi phục gốc').
 * - 5 Crisp SVG Tabs: 1. Chữ | 2. Màu & Khung | 3. Ảnh | 4. Hiệu ứng | 5. Liên kết (9 destinations).
 * - Mobile Live-Scrub Peek (.is-scrubbing) while dragging range sliders or color pickers.
 */
import { normalizeMediaUrl } from '../../FirestoreCatalog.js';
import { compressAndUploadMedia } from '../../utils/MediaUploader.js';
import { mountHotelSearchPicker } from '../../utils/HotelSearchPicker.js';
import {
  FONT_FAMILY_TOKENS,
  GRADIENT_PRESETS,
  SHADOW_PRESETS,
  TEXT_SHADOW_PRESETS,
  resolveLayerFontToken,
  safeCssColor,
  isPriceProtectedElement,
  makeGroupKey,
  makeItemKey,
  cssEscapeIdent,
  resetElementStructuralOriginal,
  ensureStableLandmarkSlots
} from '../../utils/LayerOverrides.js';
import { MEDIA_BLOCK_TEMPLATES } from '../../utils/MediaZoneRuntime.js';
import {
  VN_FONT_CATALOG,
  resolveFontFamilyStack,
  ensureFontsLoaded
} from '../../utils/FontRegistry.js';
import { buildActionPickerControl, uploadAnimatedMediaFile } from './MediaBlockModal.js';

export const QUICK_SWATCH_8 = Object.freeze([
  ['#EA580C', 'Cam nổi bật'],
  ['#133C31', 'Xanh Times'],
  ['#A65E42', 'Đồng'],
  ['#DC2626', 'Đỏ'],
  ['#D97706', 'Vàng hổ phách'],
  ['#14284B', 'Xanh Navy'],
  ['#FFFFFF', 'Trắng'],
  ['#0F172A', 'Đen than']
]);

export const BADGE_BG_SWATCH_8 = Object.freeze([
  ['#133C31', 'Xanh Times'],
  ['#15803D', 'Xanh lá nổi bật'],
  ['#DC2626', 'Đỏ nổi bật'],
  ['#EA580C', 'Cam nổi bật'],
  ['#D97706', 'Vàng hổ phách'],
  ['#14284B', 'Xanh Navy'],
  ['#A65E42', 'Đồng'],
  ['#0F172A', 'Đen than']
]);

/* ===== Pure Color Math Helpers (HEX <-> RGB <-> HSV) for Precision Custom Color Picker (Mục 7) ===== */
export function hexToRgbObj(raw) {
  const s = String(raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) {
    return {
      r: parseInt(s[0] + s[0], 16),
      g: parseInt(s[1] + s[1], 16),
      b: parseInt(s[2] + s[2], 16)
    };
  }
  if (/^[0-9a-f]{6}$/i.test(s)) {
    const n = parseInt(s, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  return null;
}

export function rgbToHex(r, g, b) {
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
  const to2 = (v) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

export function parseCssColorToHex(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const fromHex = hexToRgbObj(s);
  if (fromHex) return rgbToHex(fromHex.r, fromHex.g, fromHex.b);
  const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(s);
  if (m) return rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
  return '';
}

export function rgbToHsv(r, g, b) {
  const rn = Math.max(0, Math.min(255, Number(r) || 0)) / 255;
  const gn = Math.max(0, Math.min(255, Number(g) || 0)) / 255;
  const bn = Math.max(0, Math.min(255, Number(b) || 0)) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : Math.round((d / max) * 100);
  const v = Math.round(max * 100);
  return { h: Math.min(360, Math.max(0, h)), s, v };
}

export function hsvToRgb(h, s, v) {
  const hh = ((Number(h) % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, Number(s) || 0)) / 100;
  const vn = Math.max(0, Math.min(100, Number(v) || 0)) / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vn - c;
  let r1 = 0; let g1 = 0; let b1 = 0;
  if (hh < 60) { r1 = c; g1 = x; }
  else if (hh < 120) { r1 = x; g1 = c; }
  else if (hh < 180) { g1 = c; b1 = x; }
  else if (hh < 240) { g1 = x; b1 = c; }
  else if (hh < 300) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  };
}

/**
 * Pure Vanilla JS Precision Custom Color Picker Popover (0 CDN, 0 Emoji):
 * - 2D SV Square (Saturation x Value/Brightness pointer drag & click)
 * - Hue Bar (0-360 range slider)
 * - Direct HEX (#RRGGBB) & RGB (R, G, B) numeric inputs + Live Preview swatch
 * - Strictly mutates only its own target property (never auto-flips contrast or other fields).
 */
export function createCustomColorPickerPanel({
  doc = globalThis.document,
  propKey = 'col',
  value = '',
  defaultHex = '#133C31',
  onChange = null,
  onClear = null,
  onClose = null,
  attachScrubPeek = null
} = {}) {
  const mkNode = (tag, txt, cls) => {
    const n = doc.createElement(tag);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };

  let curHex = parseCssColorToHex(value) || parseCssColorToHex(defaultHex) || '#133C31';
  let hsv = (() => {
    const rgb = hexToRgbObj(curHex) || { r: 19, g: 60, b: 49 };
    return rgbToHsv(rgb.r, rgb.g, rgb.b);
  })();

  const panel = mkNode('div', null, 'tt-ve-cp-panel');
  panel.setAttribute('data-ve-cp-panel', propKey);

  // 1. 2D Saturation / Brightness (Value) Square
  const svBox = mkNode('div', null, 'tt-ve-cp-sv');
  svBox.setAttribute('data-ve-cp-sv', propKey);
  svBox.setAttribute('role', 'slider');
  svBox.setAttribute('aria-label', 'Chỉnh độ bão hòa và đậm nhạt màu');
  const svWhite = mkNode('div', null, 'tt-ve-cp-sv-white');
  const svBlack = mkNode('div', null, 'tt-ve-cp-sv-black');
  const svThumb = mkNode('span', '', 'tt-ve-cp-sv-thumb');
  svBox.append(svWhite, svBlack, svThumb);

  // 2. Hue Bar (0..360)
  const hueWrap = mkNode('div', null, 'tt-ve-cp-hue-wrap');
  const hueRange = mkNode('input', null, 'tt-ve-cp-hue');
  hueRange.type = 'range';
  hueRange.min = '0';
  hueRange.max = '360';
  hueRange.step = '1';
  hueRange.setAttribute('data-ve-cp-hue', propKey);
  hueRange.setAttribute('aria-label', 'Thanh sắc độ Hue 0 đến 360');
  if (typeof attachScrubPeek === 'function') {
    attachScrubPeek(hueRange);
    attachScrubPeek(svBox);
  }
  hueWrap.append(hueRange);

  // 3. Preview + HEX input row
  const hexRow = mkNode('div', null, 'tt-ve-cp-hex-row');
  const previewSwatch = mkNode('span', '', 'tt-ve-cp-preview');
  previewSwatch.setAttribute('data-ve-cp-preview', propKey);
  const hexLbl = mkNode('label', null, 'tt-ve-cp-input-lbl tt-ve-cp-hex-lbl');
  hexLbl.append(mkNode('span', 'HEX', 'tt-ve-cp-tag'));
  const hexInp = mkNode('input', null, 'tt-ve-cp-hex-input');
  hexInp.type = 'text';
  hexInp.maxLength = 7;
  hexInp.spellcheck = false;
  hexInp.placeholder = '#RRGGBB';
  hexInp.setAttribute('data-ve-cp-hex', propKey);
  hexLbl.append(hexInp);
  hexRow.append(previewSwatch, hexLbl);

  // 4. Direct RGB (R, G, B) inputs
  const rgbRow = mkNode('div', null, 'tt-ve-cp-rgb-row');
  const mkRgbInp = (ch, attr) => {
    const l = mkNode('label', null, 'tt-ve-cp-input-lbl');
    l.append(mkNode('span', ch, 'tt-ve-cp-tag'));
    const inp = mkNode('input', null, 'tt-ve-cp-rgb-input');
    inp.type = 'number';
    inp.min = '0';
    inp.max = '255';
    inp.step = '1';
    inp.inputMode = 'numeric';
    inp.setAttribute(attr, propKey);
    l.append(inp);
    return { wrap: l, inp };
  };
  const rCtrl = mkRgbInp('R', 'data-ve-cp-r');
  const gCtrl = mkRgbInp('G', 'data-ve-cp-g');
  const bCtrl = mkRgbInp('B', 'data-ve-cp-b');
  rgbRow.append(rCtrl.wrap, gCtrl.wrap, bCtrl.wrap);

  // 5. Actions footer (Clear / Done)
  const foot = mkNode('div', null, 'tt-ve-cp-foot');
  if (typeof onClear === 'function') {
    const clrB = mkNode('button', 'Mặc định', 'tt-ve-mini-clear');
    clrB.type = 'button';
    clrB.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onClear();
    };
    foot.append(clrB);
  }
  if (typeof onClose === 'function') {
    const doneB = mkNode('button', 'Xong', 'tt-ve-mini-clear tt-ve-cp-done');
    doneB.type = 'button';
    doneB.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onClose();
    };
    foot.append(doneB);
  }

  const renderFromState = ({ exactRgb = null, skipHexText = false } = {}) => {
    const rgb = exactRgb || hsvToRgb(hsv.h, hsv.s, hsv.v);
    curHex = rgbToHex(rgb.r, rgb.g, rgb.b);
    svBox.style.backgroundColor = `hsl(${hsv.h}, 100%, 50%)`;
    svThumb.style.left = `${hsv.s}%`;
    svThumb.style.top = `${100 - hsv.v}%`;
    hueRange.value = String(hsv.h);
    previewSwatch.style.backgroundColor = curHex;
    previewSwatch.title = curHex;
    if (!skipHexText) hexInp.value = curHex;
    rCtrl.inp.value = String(rgb.r);
    gCtrl.inp.value = String(rgb.g);
    bCtrl.inp.value = String(rgb.b);
  };

  const applyFromHsv = (immediate = false) => {
    renderFromState();
    onChange?.(curHex, { immediate });
  };

  const updateSvFromPointer = (ev, immediate = false) => {
    const rect = svBox.getBoundingClientRect?.() || { left: 0, top: 0, width: 220, height: 120 };
    const w = rect.width > 0 ? rect.width : 220;
    const h = rect.height > 0 ? rect.height : 120;
    const relX = Math.max(0, Math.min(1, (Number(ev.clientX || 0) - (rect.left || 0)) / w));
    const relY = Math.max(0, Math.min(1, (Number(ev.clientY || 0) - (rect.top || 0)) / h));
    hsv = { ...hsv, s: Math.round(relX * 100), v: Math.round((1 - relY) * 100) };
    applyFromHsv(immediate);
  };

  let svDragging = false;
  svBox.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    svDragging = true;
    try { svBox.setPointerCapture?.(ev.pointerId); } catch (_) {}
    updateSvFromPointer(ev, false);
  });
  svBox.addEventListener('pointermove', (ev) => {
    if (!svDragging) return;
    ev.preventDefault();
    updateSvFromPointer(ev, false);
  });
  const endSvDrag = (ev) => {
    if (!svDragging) return;
    svDragging = false;
    updateSvFromPointer(ev, true);
  };
  svBox.addEventListener('pointerup', endSvDrag);
  svBox.addEventListener('pointercancel', endSvDrag);
  svBox.addEventListener('click', (ev) => {
    ev.stopPropagation();
    updateSvFromPointer(ev, true);
  });

  hueRange.oninput = () => {
    hsv = { ...hsv, h: Math.max(0, Math.min(360, Number(hueRange.value) || 0)) };
    applyFromHsv(false);
  };
  hueRange.onchange = () => {
    hsv = { ...hsv, h: Math.max(0, Math.min(360, Number(hueRange.value) || 0)) };
    applyFromHsv(true);
  };

  const handleHexEntry = (immediate) => {
    const raw = hexInp.value.trim();
    const candidate = raw.startsWith('#') ? raw : `#${raw}`;
    const rgb = hexToRgbObj(candidate);
    if (!rgb) return;
    hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    renderFromState({ exactRgb: rgb, skipHexText: !immediate });
    onChange?.(curHex, { immediate });
  };
  hexInp.oninput = () => handleHexEntry(false);
  hexInp.onchange = () => handleHexEntry(true);

  const handleRgbEntry = (immediate) => {
    const r = Math.max(0, Math.min(255, Math.round(Number(rCtrl.inp.value) || 0)));
    const g = Math.max(0, Math.min(255, Math.round(Number(gCtrl.inp.value) || 0)));
    const b = Math.max(0, Math.min(255, Math.round(Number(bCtrl.inp.value) || 0)));
    const rgb = { r, g, b };
    hsv = rgbToHsv(r, g, b);
    renderFromState({ exactRgb: rgb });
    onChange?.(curHex, { immediate });
  };
  for (const c of [rCtrl.inp, gCtrl.inp, bCtrl.inp]) {
    c.oninput = () => handleRgbEntry(false);
    c.onchange = () => handleRgbEntry(true);
  }

  panel.append(svBox, hueWrap, hexRow, rgbRow);
  if (foot.childElementCount) panel.append(foot);
  renderFromState({ exactRgb: hexToRgbObj(curHex) });

  return {
    el: panel,
    getHex: () => curHex,
    sync(nextColor) {
      const parsed = parseCssColorToHex(nextColor);
      if (!parsed) return;
      const rgb = hexToRgbObj(parsed);
      if (!rgb) return;
      hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      renderFromState({ exactRgb: rgb });
    }
  };
}

/**
 * Reusable inline text field with embedded compact tools inside the same field:
 * - Button 1: Text Color (quick swatches + native color picker)
 * - Optional Button (for Nhãn góc trái): Background Color (green/red/custom swatches + picker)
 * - Button 2: 10 Vietnamese Fonts selector (self-hosted WOFF2 0-CDN via FontRegistry.ensureFontsLoaded)
 */
export function createInlineStyledTextField({
  doc = globalThis.document,
  label = '',
  fieldKey = 'txt',
  value = '',
  placeholder = '',
  disabled = false,
  title = '',
  inputAttrs = {},
  color = '',
  fontFamily = '',
  allowBg = false,
  bgColor = '',
  defaultColor = '#0F172A',
  defaultBg = '#133C31',
  onInput = null,
  onChange = null,
  onColorChange = null,
  onBgChange = null,
  onFontChange = null,
  attachScrubPeek = null
} = {}) {
  const mkNode = (tag, txt, cls) => {
    const n = doc.createElement(tag);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };

  let curColor = safeCssColor(color);
  let curBg = safeCssColor(bgColor);
  let curFont = resolveLayerFontToken(fontFamily);

  if (curFont) {
    ensureFontsLoaded([curFont], doc);
  }

  const wrap = mkNode('div', null, 'tt-ve-field-block tt-ve-inline-field');
  wrap.setAttribute('data-ve-styled-field', fieldKey);

  if (label) {
    wrap.append(mkNode('span', label, 'tt-ve-field-lbl'));
  }

  const shell = mkNode('div', null, 'tt-ve-inline-input-shell');
  const inp = mkNode('input', null, 'tt-ve-inline-text-input');
  inp.type = 'text';
  inp.value = String(value ?? '');
  if (placeholder) inp.placeholder = placeholder;
  if (title) inp.title = title;
  inp.disabled = Boolean(disabled);
  inp.setAttribute('data-ve-field-input', fieldKey);
  for (const [attrK, attrV] of Object.entries(inputAttrs || {})) {
    if (attrV !== undefined && attrV !== null) inp.setAttribute(attrK, String(attrV));
  }
  if (curFont) {
    inp.style.fontFamily = resolveFontFamilyStack(curFont);
  }
  if (typeof onInput === 'function') {
    inp.oninput = () => onInput(inp.value, inp);
  }
  if (typeof onChange === 'function') {
    inp.onchange = () => onChange(inp.value, inp);
  }

  const tools = mkNode('div', null, 'tt-ve-inline-tools');
  tools.setAttribute('data-ve-inline-tools', fieldKey);

  const popovers = {};
  const toggleButtons = {};
  const setOpenPopover = (kind) => {
    for (const [k, pop] of Object.entries(popovers)) {
      const open = k === kind && pop.hidden;
      pop.hidden = !open;
      toggleButtons[k]?.classList.toggle('active', open);
      toggleButtons[k]?.setAttribute('aria-expanded', String(open));
    }
  };
  const closeAllPopovers = () => {
    for (const [k, pop] of Object.entries(popovers)) {
      pop.hidden = true;
      toggleButtons[k]?.classList.remove('active');
      toggleButtons[k]?.setAttribute('aria-expanded', 'false');
    }
  };

  // --- Button 1: Text Color ---
  const colorBtn = mkNode('button', null, `tt-ve-inline-btn tt-ve-inline-btn-color${curColor ? ' has-value' : ''}`);
  colorBtn.type = 'button';
  colorBtn.disabled = Boolean(disabled);
  colorBtn.setAttribute('data-ve-inline-action', 'color');
  colorBtn.setAttribute('data-ve-inline-field', fieldKey);
  colorBtn.setAttribute('aria-expanded', 'false');
  colorBtn.setAttribute('aria-label', `Màu chữ ${label || fieldKey}`);
  colorBtn.title = curColor ? `Màu chữ: ${curColor}` : 'Chỉnh màu chữ';
  const colorA = mkNode('span', 'A', 'tt-ve-inline-a');
  const colorBar = mkNode('span', '', 'tt-ve-inline-swatch-bar');
  colorBar.style.background = curColor || defaultColor;
  colorBtn.append(colorA, colorBar);
  colorBtn.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    setOpenPopover('color');
    colorBtn.focus?.();
  };
  toggleButtons.color = colorBtn;
  tools.append(colorBtn);

  // --- Optional Button (Nhãn góc trái): Background Color ---
  let bgBtn = null;
  let bgDot = null;
  if (allowBg) {
    bgBtn = mkNode('button', null, `tt-ve-inline-btn tt-ve-inline-btn-bg${curBg ? ' has-value' : ''}`);
    bgBtn.type = 'button';
    bgBtn.disabled = Boolean(disabled);
    bgBtn.setAttribute('data-ve-inline-action', 'bg');
    bgBtn.setAttribute('data-ve-inline-field', fieldKey);
    bgBtn.setAttribute('aria-expanded', 'false');
    bgBtn.setAttribute('aria-label', `Màu nền ${label || fieldKey}`);
    bgBtn.title = curBg ? `Màu nền: ${curBg}` : 'Chỉnh màu nền nhãn';
    bgDot = mkNode('span', '', 'tt-ve-inline-bg-dot');
    bgDot.style.background = curBg || defaultBg;
    bgBtn.append(bgDot, mkNode('span', 'Nền', 'tt-ve-inline-btn-lbl'));
    bgBtn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      setOpenPopover('bg');
      bgBtn.focus?.();
    };
    toggleButtons.bg = bgBtn;
    tools.append(bgBtn);
  }

  // --- Button 2: 10 Vietnamese Fonts ---
  const curFontEntry = VN_FONT_CATALOG.find((f) => f.id === curFont) || null;
  const fontBtn = mkNode('button', null, `tt-ve-inline-btn tt-ve-inline-btn-font${curFont ? ' has-value' : ''}`);
  fontBtn.type = 'button';
  fontBtn.disabled = Boolean(disabled);
  fontBtn.setAttribute('data-ve-inline-action', 'font');
  fontBtn.setAttribute('data-ve-inline-field', fieldKey);
  fontBtn.setAttribute('aria-expanded', 'false');
  fontBtn.setAttribute('aria-label', `Chọn 10 Font tiếng Việt cho ${label || fieldKey}`);
  fontBtn.title = curFontEntry ? `Phông chữ: ${curFontEntry.label}` : 'Chọn 10 Font tiếng Việt';
  fontBtn.append(mkNode('span', 'Aa', 'tt-ve-inline-font-tag'));
  fontBtn.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    setOpenPopover('font');
    fontBtn.focus?.();
  };
  toggleButtons.font = fontBtn;
  tools.append(fontBtn);

  shell.append(inp, tools);
  wrap.append(shell);

  // --- Popover 1: Text Color ---
  const colorPop = mkNode('div', null, 'tt-ve-inline-popover');
  colorPop.setAttribute('data-ve-inline-popover', 'color');
  colorPop.hidden = true;
  const cHead = mkNode('div', null, 'tt-ve-inline-pop-head');
  cHead.append(mkNode('span', 'Màu chữ', 'tt-ve-li-sublabel'));
  const cReset = mkNode('button', 'Mặc định', 'tt-ve-mini-clear');
  cReset.type = 'button';
  cHead.append(cReset);

  const cRow = mkNode('div', null, 'tt-ve-swatch-strip');
  const cPicker = mkNode('input', null, 'tt-ve-native-color');
  cPicker.type = 'color';
  cPicker.setAttribute('data-ve-color-picker', fieldKey);
  cPicker.value = /^#[0-9a-f]{6}$/i.test(curColor) ? curColor : defaultColor;
  cPicker.title = 'Chọn màu chữ tùy ý';
  if (typeof attachScrubPeek === 'function') attachScrubPeek(cPicker);

  let colorCustomPanel = null;
  const syncColorUi = (nextHex) => {
    curColor = safeCssColor(nextHex);
    colorBar.style.background = curColor || defaultColor;
    colorBtn.classList.toggle('has-value', Boolean(curColor));
    colorBtn.title = curColor ? `Màu chữ: ${curColor}` : 'Chỉnh màu chữ';
    if (/^#[0-9a-f]{6}$/i.test(curColor)) cPicker.value = curColor;
    colorCustomPanel?.sync(curColor || defaultColor);
    cRow.querySelectorAll('.tt-ve-color-dot').forEach((d) => {
      d.classList.toggle('active', d.getAttribute('data-swatch-hex')?.toUpperCase() === curColor.toUpperCase());
    });
  };

  for (const [hex, name] of QUICK_SWATCH_8) {
    const dot = mkNode('button', '', `tt-ve-color-dot${curColor.toUpperCase() === hex ? ' active' : ''}`);
    dot.type = 'button';
    dot.style.background = hex;
    dot.title = `${name} (${hex})`;
    dot.setAttribute('data-swatch-hex', hex);
    dot.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      syncColorUi(hex);
      onColorChange?.(hex, { immediate: true });
      closeAllPopovers();
      colorBtn.focus?.();
    };
    cRow.append(dot);
  }
  cPicker.oninput = () => {
    syncColorUi(cPicker.value);
    onColorChange?.(cPicker.value, { immediate: false });
  };
  cPicker.onchange = () => {
    syncColorUi(cPicker.value);
    onColorChange?.(cPicker.value, { immediate: true });
  };
  cReset.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    syncColorUi('');
    onColorChange?.('', { immediate: true });
    closeAllPopovers();
    colorBtn.focus?.();
  };
  cRow.append(cPicker);
  colorCustomPanel = createCustomColorPickerPanel({
    doc,
    propKey: `${fieldKey}-col`,
    value: curColor || defaultColor,
    defaultHex: defaultColor,
    attachScrubPeek,
    onChange: (hex, { immediate } = {}) => {
      syncColorUi(hex);
      onColorChange?.(hex, { immediate });
    },
    onClose: () => { closeAllPopovers(); colorBtn.focus?.(); }
  });
  colorPop.append(cHead, cRow, colorCustomPanel.el);
  popovers.color = colorPop;
  wrap.append(colorPop);

  // --- Popover 1b (Optional): Badge Background Color ---
  if (allowBg && bgBtn && bgDot) {
    const bgPop = mkNode('div', null, 'tt-ve-inline-popover');
    bgPop.setAttribute('data-ve-inline-popover', 'bg');
    bgPop.hidden = true;
    const bHead = mkNode('div', null, 'tt-ve-inline-pop-head');
    bHead.append(mkNode('span', 'Màu nền nhãn (Xanh / Đỏ / Tùy chọn)', 'tt-ve-li-sublabel'));
    const bReset = mkNode('button', 'Mặc định', 'tt-ve-mini-clear');
    bReset.type = 'button';
    bHead.append(bReset);

    const bRow = mkNode('div', null, 'tt-ve-swatch-strip');
    const bPicker = mkNode('input', null, 'tt-ve-native-color');
    bPicker.type = 'color';
    bPicker.setAttribute('data-ve-bg-picker', fieldKey);
    bPicker.value = /^#[0-9a-f]{6}$/i.test(curBg) ? curBg : defaultBg;
    bPicker.title = 'Chọn màu nền tùy ý';
    if (typeof attachScrubPeek === 'function') attachScrubPeek(bPicker);

    let bgCustomPanel = null;
    const syncBgUi = (nextHex) => {
      curBg = safeCssColor(nextHex);
      bgDot.style.background = curBg || defaultBg;
      bgBtn.classList.toggle('has-value', Boolean(curBg));
      bgBtn.title = curBg ? `Màu nền: ${curBg}` : 'Chỉnh màu nền nhãn';
      if (/^#[0-9a-f]{6}$/i.test(curBg)) bPicker.value = curBg;
      bgCustomPanel?.sync(curBg || defaultBg);
      bRow.querySelectorAll('.tt-ve-color-dot').forEach((d) => {
        d.classList.toggle('active', d.getAttribute('data-bg-swatch-hex')?.toUpperCase() === curBg.toUpperCase());
      });
    };

    for (const [hex, name] of BADGE_BG_SWATCH_8) {
      const dot = mkNode('button', '', `tt-ve-color-dot${curBg.toUpperCase() === hex ? ' active' : ''}`);
      dot.type = 'button';
      dot.style.background = hex;
      dot.title = `${name} (${hex})`;
      dot.setAttribute('data-bg-swatch-hex', hex);
      dot.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        syncBgUi(hex);
        onBgChange?.(hex, { immediate: true });
        closeAllPopovers();
        bgBtn.focus?.();
      };
      bRow.append(dot);
    }
    bPicker.oninput = () => {
      syncBgUi(bPicker.value);
      onBgChange?.(bPicker.value, { immediate: false });
    };
    bPicker.onchange = () => {
      syncBgUi(bPicker.value);
      onBgChange?.(bPicker.value, { immediate: true });
    };
    bReset.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      syncBgUi('');
      onBgChange?.('', { immediate: true });
      closeAllPopovers();
      bgBtn.focus?.();
    };
    bRow.append(bPicker);
    bgCustomPanel = createCustomColorPickerPanel({
      doc,
      propKey: `${fieldKey}-bg`,
      value: curBg || defaultBg,
      defaultHex: defaultBg,
      attachScrubPeek,
      onChange: (hex, { immediate } = {}) => {
        syncBgUi(hex);
        onBgChange?.(hex, { immediate });
      },
      onClose: () => { closeAllPopovers(); bgBtn.focus?.(); }
    });
    bgPop.append(bHead, bRow, bgCustomPanel.el);
    popovers.bg = bgPop;
    wrap.append(bgPop);
  }

  // --- Popover 2: 10 Vietnamese Fonts ---
  const fontPop = mkNode('div', null, 'tt-ve-inline-popover tt-ve-inline-font-pop');
  fontPop.setAttribute('data-ve-inline-popover', 'font');
  fontPop.hidden = true;
  const fHead = mkNode('div', null, 'tt-ve-inline-pop-head');
  fHead.append(mkNode('span', '10 Font tiếng Việt (0-CDN)', 'tt-ve-li-sublabel'));
  const fReset = mkNode('button', 'Mặc định', 'tt-ve-mini-clear');
  fReset.type = 'button';
  fHead.append(fReset);

  const fGrid = mkNode('div', null, 'tt-ve-font-grid');
  const syncFontUi = (nextFontId) => {
    curFont = resolveLayerFontToken(nextFontId);
    const entry = VN_FONT_CATALOG.find((f) => f.id === curFont) || null;
    if (curFont) {
      ensureFontsLoaded([curFont], doc);
      inp.style.fontFamily = resolveFontFamilyStack(curFont);
    } else {
      inp.style.fontFamily = '';
    }
    fontBtn.classList.toggle('has-value', Boolean(curFont));
    fontBtn.title = entry ? `Phông chữ: ${entry.label}` : 'Chọn 10 Font tiếng Việt';
    fGrid.querySelectorAll('.tt-ve-font-opt').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-font-id') === curFont);
    });
  };

  for (const f of VN_FONT_CATALOG) {
    const fb = mkNode('button', f.label, `tt-ve-font-opt${curFont === f.id ? ' active' : ''}`);
    fb.type = 'button';
    fb.setAttribute('data-font-id', f.id);
    fb.style.fontFamily = f.family;
    fb.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      syncFontUi(f.id);
      onFontChange?.(f.id);
      closeAllPopovers();
      fontBtn.focus?.();
    };
    fGrid.append(fb);
  }
  fReset.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    syncFontUi('');
    onFontChange?.('');
    closeAllPopovers();
    fontBtn.focus?.();
  };
  fontPop.append(fHead, fGrid);
  popovers.font = fontPop;
  wrap.append(fontPop);

  return {
    el: wrap,
    input: inp,
    colorBtn,
    bgBtn,
    fontBtn,
    syncColorUi,
    syncFontUi,
    closeAllPopovers
  };
}

const GRADIENT_LABELS = Object.freeze([
  ['emerald_gold', 'Xanh - Đồng'],
  ['sunset_amber', 'Cam Hoàng hôn'],
  ['ocean_teal', 'Xanh Đại dương'],
  ['royal_navy', 'Navy Hoàng gia'],
  ['crimson_velvet', 'Đỏ Nhung'],
  ['obsidian_copper', 'Đen Ánh đồng']
]);

const SPRITE_ICON_CHOICES = Object.freeze([
  ['', 'Không gắn'],
  ['icon-arrow-right', 'Mũi tên →'],
  ['icon-check', 'Dấu tích'],
  ['icon-star', 'Ngôi sao'],
  ['icon-sparkle', 'Nổi bật'],
  ['icon-tag', 'Nhãn giá'],
  ['icon-phone', 'Điện thoại'],
  ['icon-calendar', 'Lịch'],
  ['icon-search', 'Tìm kiếm'],
  ['icon-link', 'Liên kết'],
  ['icon-edit', 'Bút sửa']
]);

export const VISUAL_PAINTER_KEYS = Object.freeze([
  'ff', 'fsD', 'fsM', 'fw', 'it', 'dec', 'case', 'ta', 'lh', 'ls', 'clamp', 'ws',
  'col', 'gradTxt', 'tShd', 'bg', 'hBg', 'hCol', 'actScale',
  'bdW', 'bdSt', 'bdCol', 'rad', 'pX', 'pY', 'pad', 'gap', 'mY', 'shd',
  'accSide', 'accCol', 'ribbonTxt', 'ribbonCol', 'ico', 'icoPos',
  'wMob', 'dirMob', 'fit', 'fpX', 'fpY', 'ratio', 'fltB', 'fltC', 'fltS',
  'in', 'dur', 'dly', 'loop', 'hov'
]);

const TAB_SVGS = Object.freeze({
  typo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>',
  box: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.5"/><circle cx="15.5" cy="8.5" r="1.5"/><circle cx="15.5" cy="15.5" r="1.5"/></svg>',
  media: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
  motion: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  action: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>'
});

function cleanClasses(node, limit = 2) {
  if (!node || !node.classList) return [];
  const out = [];
  for (const c of node.classList) {
    if (!c) continue;
    if (/^(?:active|open|selected|hidden|tt-ve-|tt-lo-|is-|has-|js-)/.test(c)) continue;
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

export function inferScopeForNode(el) {
  const doc = el?.ownerDocument || globalThis.document;
  ensureStableLandmarkSlots(doc);
  const explicit = el?.closest?.('[data-tt-scope]');
  if (explicit) {
    return { scope: explicit.getAttribute('data-tt-scope') || 'auto', host: explicit };
  }
  const landmark = el?.closest?.('#tt-benchmark-hub, #p4-detail, #p4-quote, #p4-filters, header.mast, footer.company-footer')
    || el?.closest?.('header, footer, main');
  if (!landmark) return { scope: 'auto', host: doc?.body || null };
  const id = landmark.id || '';
  const tag = landmark.tagName?.toLowerCase() || '';
  let scope = 'auto';
  if (id === 'p4-detail') scope = 'hotel-detail';
  else if (id === 'p4-quote') scope = 'stay';
  else if (id === 'p4-filters') scope = 'catalog';
  else if (id === 'tt-benchmark-hub') scope = 'hub';
  else if (tag === 'header') scope = 'header';
  else if (tag === 'footer') scope = 'footer';
  landmark.setAttribute('data-tt-scope', scope);
  return { scope, host: landmark };
}

export function computeDeterministicAutoSlot(el) {
  const tag = (el.tagName || 'div').toLowerCase();
  const ownCls = cleanClasses(el, 2);
  const parent = el.parentElement;
  const pCls = cleanClasses(parent, 1)[0] || (parent?.tagName || 'root').toLowerCase();
  const sig = `${tag}:${ownCls.join('.')}`;
  let idx = 1;
  if (parent && parent.children) {
    let pos = 0;
    for (const sib of parent.children) {
      if (sib.hasAttribute?.('data-tt-ve-chrome')) continue;
      const sibSig = `${(sib.tagName || '').toLowerCase()}:${cleanClasses(sib, 2).join('.')}`;
      if (sibSig === sig) {
        pos++;
        if (sib === el) {
          idx = pos;
          break;
        }
      }
    }
  }
  const raw = ['auto', pCls, tag, ...ownCls, String(idx)].join('-');
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 64);
}

export function ensureAutoSlotWithPeers(el) {
  if (!el || el.nodeType !== 1) return null;
  const { scope, host } = inferScopeForNode(el);
  let slot = el.getAttribute('data-tt-slot') || '';
  if (!slot) {
    slot = computeDeterministicAutoSlot(el);
    el.setAttribute('data-tt-slot', slot);
    if (host && typeof host.querySelectorAll === 'function') {
      const tag = el.tagName.toLowerCase();
      for (const peer of host.querySelectorAll(tag)) {
        if (peer === el) continue;
        if (peer.hasAttribute('data-tt-slot') || peer.closest('[data-tt-ve-chrome]')) continue;
        if (isPriceProtectedElement(peer)) continue;
        const peerScope = inferScopeForNode(peer).scope;
        if (peerScope === scope && computeDeterministicAutoSlot(peer) === slot) {
          peer.setAttribute('data-tt-slot', slot);
        }
      }
    }
  }
  const entNode = el.closest('[data-tt-entity-id], [data-tt-hotel-card]');
  let entityId = '';
  if (entNode) {
    entityId = entNode.getAttribute('data-tt-entity-id') || entNode.getAttribute('data-tt-hotel-card') || '';
    if (entityId && !entNode.hasAttribute('data-tt-entity-id')) {
      entNode.setAttribute('data-tt-entity-id', entityId);
    }
  }
  return { el, scope, slot, entityId };
}

export function classifyLayerKind(el, slot = '', priceLocked = false) {
  if (priceLocked) return 'Khóa giá Sheet';
  const tag = (el?.tagName || '').toUpperCase();
  if (tag === 'IMG' || /thumb|img|photo|logo|avatar/i.test(slot)) return 'Ảnh';
  if (
    tag === 'BUTTON'
    || (tag === 'A' && (el?.classList?.contains('action') || /cta|btn|zalo|phone|ask/i.test(slot)))
    || /cta|btn|ask|zalo|phone|action/i.test(slot)
  ) {
    return 'Nút';
  }
  if (['ARTICLE', 'SECTION', 'ASIDE', 'DIV'].includes(tag) || /card|bar|box|wrap/i.test(slot)) {
    return 'Khung';
  }
  return 'Chữ';
}

const AUTO_DISCOVERABLE_TAGS = new Set(['IMG', 'BUTTON', 'A', 'H1', 'H2', 'H3', 'H4', 'P', 'SPAN', 'ARTICLE']);

/**
 * Resolves hovered or clicked DOM target into an inspectable Layer descriptor.
 * - assignIfMissing = true assigns deterministic data-tt-slot & peer slots on click/hover.
 */
export function resolveInspectableLayer(rawTarget, { assignIfMissing = true } = {}) {
  if (!rawTarget || rawTarget.nodeType !== 1) return null;
  ensureStableLandmarkSlots(rawTarget.ownerDocument || globalThis.document);
  if (rawTarget.closest('[data-tt-ve-chrome]')) return null;
  if (rawTarget.closest('[data-banner-ctrl]')) return null;
  if (rawTarget.closest('.tt-zb, .tt-mzb, .tt-slider, [data-tt-banner-slot]')) return null;
  if (!rawTarget.closest('main, header, footer, [data-tt-scope]')) return null;

  if (isPriceProtectedElement(rawTarget)) {
    const lockNode = rawTarget.closest('[data-tt-sheet-locked], .tt-price-cell, [data-base-price], .tt-sheet-mirror-wrap') || rawTarget;
    return {
      el: lockNode,
      priceLocked: true,
      scope: '',
      slot: '',
      entityId: lockNode.getAttribute?.('data-tt-sheet-locked') || '',
      kindLabel: 'Khóa giá Sheet'
    };
  }

  // Walk up from rawTarget to <main>/<header>/<footer>/[data-tt-scope] to pick the most natural leaf or slotted node
  let cur = rawTarget;
  let picked = null;
  while (cur && cur.nodeType === 1 && cur.tagName !== 'BODY' && cur.tagName !== 'HTML') {
    if (cur.hasAttribute('data-tt-ve-chrome')) return null;
    if (cur.hasAttribute('data-tt-slot')) {
      picked = cur;
      break;
    }
    const tag = cur.tagName;
    if (AUTO_DISCOVERABLE_TAGS.has(tag)) {
      if (tag === 'SPAN') {
        const pTag = cur.parentElement?.tagName;
        // Clicking text span inside a <button> or <a> should select the button/link as a whole
        if (pTag === 'BUTTON' || pTag === 'A') {
          cur = cur.parentElement;
          continue;
        }
        if (!String(cur.textContent || '').trim()) {
          cur = cur.parentElement;
          continue;
        }
      }
      if (tag === 'A' && !cur.classList.contains('action') && !String(cur.textContent || '').trim() && cur.querySelector('img')) {
        picked = cur.querySelector('img');
        break;
      }
      picked = cur;
      break;
    }
    if (['MAIN', 'HEADER', 'FOOTER'].includes(tag)) break;
    cur = cur.parentElement;
  }

  if (!picked) return null;

  if (!picked.hasAttribute('data-tt-slot') && !assignIfMissing) {
    const { scope } = inferScopeForNode(picked);
    const previewSlot = computeDeterministicAutoSlot(picked);
    const entNode = picked.closest('[data-tt-entity-id], [data-tt-hotel-card]');
    const entityId = entNode?.getAttribute('data-tt-entity-id') || entNode?.getAttribute('data-tt-hotel-card') || '';
    return {
      el: picked,
      priceLocked: false,
      scope,
      slot: previewSlot,
      entityId,
      kindLabel: classifyLayerKind(picked, previewSlot, false)
    };
  }

  const info = ensureAutoSlotWithPeers(picked);
  if (!info) return null;
  return {
    ...info,
    priceLocked: false,
    kindLabel: classifyLayerKind(info.el, info.slot, false)
  };
}

const SKIP_CONTAINER_CLASSES = new Set(['wrap', 'tt-lt-grid', 'catalog-grid', 'tt-hb-grid', 'tt-split', 'p4route']);
const VISUAL_WRAPPER_CLASSES = [
  'entry-home', 'tt-hero-banner', 'tt-desk-callout', 'tt-company-strip',
  'tt-mode-switch-bar', 'p4block', 'property-cover', 'section-head', 'tt-card'
];
const TEXT_LEAF_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'SPAN', 'STRONG', 'SMALL', 'LABEL', 'EM', 'B']);

function isVisualWrapperNode(node) {
  if (!node || node.nodeType !== 1) return false;
  const tag = (node.tagName || '').toUpperCase();
  if (['BODY', 'HTML', 'MAIN', 'NAV'].includes(tag)) return false;
  if (node.hasAttribute?.('data-tt-ve-chrome') || isPriceProtectedElement(node)) return false;
  if (node.classList) {
    for (const c of SKIP_CONTAINER_CLASSES) {
      if (node.classList.contains(c)) return false;
    }
  }
  if (node.hasAttribute?.('data-tt-slot')) return true;
  if (['HEADER', 'ARTICLE', 'ASIDE'].includes(tag)) return true;
  if (VISUAL_WRAPPER_CLASSES.some((c) => node.classList?.contains?.(c))) return true;
  try {
    const cs = globalThis.getComputedStyle?.(node);
    const bg = String(cs?.backgroundColor || '');
    const bgImg = String(cs?.backgroundImage || '');
    const bdW = parseFloat(cs?.borderTopWidth || '0') || 0;
    if ((bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') || (bgImg && bgImg !== 'none') || bdW > 0) {
      return true;
    }
  } catch (_) {}
  return false;
}

export function isWrapperElementWithBlockChildren(node) {
  if (!node || node.nodeType !== 1) return false;
  const tag = (node.tagName || '').toUpperCase();
  if (tag === 'BUTTON' || tag === 'A' || TEXT_LEAF_TAGS.has(tag)) return false;
  return Boolean(node.querySelector?.('h1, h2, h3, h4, p, div, article, section, button, a, img, ul, ol, table'));
}

/**
 * Discovers independent editable layers (Chữ | Nền | Viền | Ảnh) for any clicked element
 * using stable data-tt-slot attributes (never text content).
 */
export function discoverLayerStack(clickedEl) {
  if (!clickedEl || clickedEl.nodeType !== 1) return [];
  ensureStableLandmarkSlots(clickedEl.ownerDocument || globalThis.document);
  const tag = (clickedEl.tagName || '').toUpperCase();
  const clickedScope = inferScopeForNode(clickedEl).scope;
  const clickedEnt = clickedEl.closest?.('[data-tt-entity-id]')?.getAttribute('data-tt-entity-id') || '';

  let textEl = null;
  let bgEl = null;
  let borderEl = null;
  let imgEl = null;

  const findNearestWrapper = (startNode) => {
    let cur = startNode.parentElement;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 4) {
      if (['BODY', 'HTML', 'MAIN'].includes(cur.tagName)) break;
      if (cur.hasAttribute?.('data-tt-scope') && !cur.hasAttribute?.('data-tt-slot')) break;
      const curScope = inferScopeForNode(cur).scope;
      if (curScope !== clickedScope) break;
      const curEnt = cur.closest?.('[data-tt-entity-id]')?.getAttribute('data-tt-entity-id') || '';
      if (clickedEnt && curEnt && curEnt !== clickedEnt) break;
      if (isVisualWrapperNode(cur)) return cur;
      cur = cur.parentElement;
      depth++;
    }
    return null;
  };

  if (tag === 'IMG') {
    imgEl = clickedEl;
    borderEl = clickedEl;
    const wrap = findNearestWrapper(clickedEl);
    if (wrap) {
      bgEl = wrap;
      const innerTxt = wrap.querySelector?.('h1, h2, h3, h4, p, button, a, span');
      if (innerTxt && !isPriceProtectedElement(innerTxt) && String(innerTxt.textContent || '').trim()) {
        textEl = innerTxt;
      }
    }
  } else if (tag === 'BUTTON' || tag === 'A') {
    textEl = clickedEl;
    bgEl = clickedEl;
    borderEl = clickedEl;
    imgEl = clickedEl.querySelector?.('img') || null;
  } else if (TEXT_LEAF_TAGS.has(tag)) {
    textEl = clickedEl;
    const wrap = findNearestWrapper(clickedEl);
    bgEl = wrap || clickedEl;
    borderEl = wrap || clickedEl;
    if (wrap) imgEl = wrap.querySelector?.('img') || null;
  } else {
    bgEl = clickedEl;
    borderEl = clickedEl;
    imgEl = clickedEl.querySelector?.('img') || null;
    const innerTxt = clickedEl.querySelector?.('h1, h2, h3, h4, p, [data-tt-slot*="title"], [data-tt-slot*="desc"], button, a, span');
    if (innerTxt && !isPriceProtectedElement(innerTxt) && !innerTxt.closest?.('[data-tt-ve-chrome]') && String(innerTxt.textContent || '').trim()) {
      textEl = innerTxt;
    } else if (!isWrapperElementWithBlockChildren(clickedEl) && String(clickedEl.textContent || '').trim()) {
      textEl = clickedEl;
    }
  }

  const stack = [];
  const pushLayer = (role, label, node) => {
    if (!node || isPriceProtectedElement(node)) return;
    const info = ensureAutoSlotWithPeers(node);
    if (!info) return;
    stack.push({
      role,
      label,
      el: node,
      layerInfo: {
        ...info,
        priceLocked: false,
        kindLabel: classifyLayerKind(info.el, info.slot, false)
      }
    });
  };

  if (textEl) pushLayer('text', 'Chữ', textEl);
  if (bgEl) pushLayer('bg', 'Nền', bgEl);
  if (borderEl) pushLayer('border', 'Viền', borderEl);
  if (imgEl) pushLayer('image', 'Ảnh', imgEl);
  return stack;
}

export function countMatchingGroupElements(doc, scope, slot) {
  if (!doc || !scope || !slot) return 1;
  const sc = cssEscapeIdent(scope);
  const sl = cssEscapeIdent(slot);
  try {
    const list = doc.querySelectorAll(`[data-tt-scope="${sc}"][data-tt-slot="${sl}"], [data-tt-scope="${sc}"] [data-tt-slot="${sl}"]`);
    return Math.max(1, list.length);
  } catch (_) {
    let n = 0;
    for (const node of doc.querySelectorAll('[data-tt-slot]')) {
      if (node.getAttribute('data-tt-slot') !== slot) continue;
      const sHost = node.closest('[data-tt-scope]');
      if ((sHost?.getAttribute('data-tt-scope') || 'global') === scope) n++;
    }
    return Math.max(1, n);
  }
}

export function extractPainterStyle(ov = {}) {
  const out = {};
  for (const k of VISUAL_PAINTER_KEYS) {
    if (ov[k] !== undefined && ov[k] !== '') {
      out[k] = structuredClone(ov[k]);
    }
  }
  return out;
}

/**
 * Hover Ring Controller (.tt-ve-hover-ring) with layer badge ('Nút' | 'Chữ' | 'Ảnh' | 'Khung' | 'Khóa giá Sheet')
 */
export function mountLayerHoverRing({
  doc = globalThis.document,
  isEnabled = () => false,
  isPainterArmed = () => false
} = {}) {
  const ring = doc.createElement('div');
  ring.className = 'tt-ve-hover-ring';
  ring.setAttribute('data-tt-ve-chrome', '1');
  ring.hidden = true;
  const badge = doc.createElement('span');
  badge.className = 'tt-ve-hover-badge';
  ring.appendChild(badge);
  doc.body.appendChild(ring);

  let currentEl = null;

  const hide = () => {
    ring.hidden = true;
    currentEl = null;
  };

  const onPointerMove = (ev) => {
    if (!isEnabled()) {
      if (!ring.hidden) hide();
      return;
    }
    const info = resolveInspectableLayer(ev.target, { assignIfMissing: false });
    if (!info || !info.el) {
      if (!ring.hidden) hide();
      return;
    }
    const r = info.el.getBoundingClientRect?.();
    if (!r || (r.width <= 0 && r.height <= 0)) {
      hide();
      return;
    }
    currentEl = info.el;
    ring.hidden = false;
    ring.classList.toggle('is-locked', Boolean(info.priceLocked));
    ring.classList.toggle('is-painter', Boolean(isPainterArmed() && !info.priceLocked));
    ring.style.left = `${Math.round(r.left - 2)}px`;
    ring.style.top = `${Math.round(r.top - 2)}px`;
    ring.style.width = `${Math.round(r.width + 4)}px`;
    ring.style.height = `${Math.round(r.height + 4)}px`;
    badge.textContent = isPainterArmed() && !info.priceLocked
      ? `${info.kindLabel} · Bấm dán kiểu`
      : info.kindLabel;
  };

  const onScroll = () => {
    if (!ring.hidden && currentEl) {
      const r = currentEl.getBoundingClientRect?.();
      if (!r || (r.width <= 0 && r.height <= 0)) hide();
      else {
        ring.style.left = `${Math.round(r.left - 2)}px`;
        ring.style.top = `${Math.round(r.top - 2)}px`;
      }
    }
  };

  doc.addEventListener('pointermove', onPointerMove, { passive: true });
  doc.addEventListener('scroll', onScroll, { passive: true, capture: true });

  return {
    el: ring,
    hide,
    destroy() {
      doc.removeEventListener('pointermove', onPointerMove);
      doc.removeEventListener('scroll', onScroll, true);
      ring.remove();
    }
  };
}

/**
 * Renders the 5-Tab Layer Inspector inside a Drawer body.
 */
export function renderLayerInspectorDrawer({
  doc = globalThis.document,
  win = globalThis.window,
  drawerEl,
  bodyEl,
  layerInfo,
  workingDesign,
  initialTab = '',
  initialRole = '',
  ctx = {},
  computeWcagContrast,
  openCropModal = null,
  onArmFormatPainter = null,
  onOpenHotelQuickBadges = null,
  onSwitchLayer = null,
  onInsertAtSlot = null,
  onLivePreview = null,
  onCommitHistory = null,
  onStatus = null
} = {}) {
  if (!bodyEl || !layerInfo || !layerInfo.el) return;

  const mk = (tag, txt, cls) => {
    const n = doc.createElement(tag);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };
  const btn = (lbl, fn, cls = 'tt-ve-btn') => {
    const b = mk('button', lbl, cls);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };

  workingDesign.layerOverrides ||= { groups: {}, items: {} };
  workingDesign.layerOverrides.groups ||= {};
  workingDesign.layerOverrides.items ||= {};

  // Build independent layer stack (Chữ | Nền | Viền | Ảnh) for the clicked element cluster (Mục 9)
  const layerStack = discoverLayerStack(layerInfo.el);
  const inferDefaultRole = (info) => {
    if (initialRole && layerStack.some((x) => x.role === initialRole)) return initialRole;
    if (info.el.tagName === 'IMG') return 'image';
    if (isWrapperElementWithBlockChildren(info.el) || info.kindLabel === 'Khung') return 'bg';
    return 'text';
  };

  let activeRole = inferDefaultRole(layerInfo);
  let currentLayer = layerStack.find((x) => x.role === activeRole)?.layerInfo || layerInfo;
  let scope = currentLayer.scope;
  let slot = currentLayer.slot;
  let entityId = currentLayer.entityId;
  let priceProtected = isPriceProtectedElement(currentLayer.el);
  let groupKey = makeGroupKey(scope, slot);
  let itemKey = entityId ? makeItemKey(scope, slot, entityId) : '';
  let groupCount = countMatchingGroupElements(doc, scope, slot);
  let targetKind = entityId ? 'item' : 'group';
  let targetImgEl = currentLayer.el.tagName === 'IMG' ? currentLayer.el : currentLayer.el.querySelector?.('img');
  let isImgTarget = currentLayer.el.tagName === 'IMG';
  let isContainerWithChildren = isWrapperElementWithBlockChildren(currentLayer.el);
  const knownHotels = ctx.getHotels?.() || [];
  let hotelMatch = entityId ? knownHotels.find((h) => h.id === entityId) : null;
  let isHotelEntity = Boolean(hotelMatch || scope === 'left-list');
  let activeTab = initialTab || (activeRole === 'image' || isImgTarget ? 'media' : (activeRole === 'bg' || activeRole === 'border' || currentLayer.kindLabel === 'Khung' ? 'box' : 'typo'));
  let openSlotInsertPos = '';

  const applySelectionHighlight = () => {
    doc.querySelectorAll('[data-tt-ve-selected]').forEach((n) => {
      n.removeAttribute('data-tt-ve-selected');
      n.removeAttribute('data-tt-ve-selected-role');
    });
    if (currentLayer?.el) {
      currentLayer.el.setAttribute('data-tt-ve-selected', '1');
      currentLayer.el.setAttribute('data-tt-ve-selected-role', activeRole || 'text');
    }
  };
  applySelectionHighlight();

  const switchToLayerEntry = (entry) => {
    if (!entry || !entry.layerInfo?.el) return;
    activeRole = entry.role;
    currentLayer = entry.layerInfo;
    scope = currentLayer.scope;
    slot = currentLayer.slot;
    entityId = currentLayer.entityId;
    priceProtected = isPriceProtectedElement(currentLayer.el);
    groupKey = makeGroupKey(scope, slot);
    itemKey = entityId ? makeItemKey(scope, slot, entityId) : '';
    groupCount = countMatchingGroupElements(doc, scope, slot);
    targetKind = entityId ? 'item' : 'group';
    targetImgEl = currentLayer.el.tagName === 'IMG' ? currentLayer.el : currentLayer.el.querySelector?.('img');
    isImgTarget = currentLayer.el.tagName === 'IMG';
    isContainerWithChildren = isWrapperElementWithBlockChildren(currentLayer.el);
    hotelMatch = entityId ? knownHotels.find((h) => h.id === entityId) : null;
    isHotelEntity = Boolean(hotelMatch || scope === 'left-list');
    if (entry.role === 'text') activeTab = 'typo';
    else if (entry.role === 'bg' || entry.role === 'border') activeTab = 'box';
    else if (entry.role === 'image') activeTab = 'media';
    applySelectionHighlight();
    onSwitchLayer?.(currentLayer, activeRole);
    renderAll();
  };

  let scrubCommitTimer = null;

  const getActiveBucketAndKey = (forImage = false) => {
    if (forImage && !isImgTarget && targetImgEl) {
      const imgInfo = ensureAutoSlotWithPeers(targetImgEl);
      if (imgInfo) {
        if (targetKind === 'item' && imgInfo.entityId) {
          return {
            bucket: workingDesign.layerOverrides.items,
            key: makeItemKey(imgInfo.scope, imgInfo.slot, imgInfo.entityId),
            imgInfo
          };
        }
        return {
          bucket: workingDesign.layerOverrides.groups,
          key: makeGroupKey(imgInfo.scope, imgInfo.slot),
          imgInfo
        };
      }
    }
    if (targetKind === 'item' && itemKey) {
      return { bucket: workingDesign.layerOverrides.items, key: itemKey, imgInfo: null };
    }
    return { bucket: workingDesign.layerOverrides.groups, key: groupKey, imgInfo: null };
  };

  const readEffectiveOv = (forImage = false) => {
    if (forImage && !isImgTarget && targetImgEl) {
      const imgInfo = ensureAutoSlotWithPeers(targetImgEl);
      if (imgInfo) {
        const g = workingDesign.layerOverrides.groups[makeGroupKey(imgInfo.scope, imgInfo.slot)] || {};
        const i = imgInfo.entityId ? (workingDesign.layerOverrides.items[makeItemKey(imgInfo.scope, imgInfo.slot, imgInfo.entityId)] || {}) : {};
        return targetKind === 'item' && imgInfo.entityId ? { ...g, ...i } : { ...g };
      }
    }
    const gOv = workingDesign.layerOverrides.groups[groupKey] || {};
    const iOv = itemKey ? (workingDesign.layerOverrides.items[itemKey] || {}) : {};
    return targetKind === 'item' && itemKey ? { ...gOv, ...iOv } : { ...gOv };
  };

  const mutateProp = (propKey, val, { immediateCommit = true, statusMsg = '', forImage = false } = {}) => {
    const { bucket, key } = getActiveBucketAndKey(forImage);
    const cur = (bucket[key] && typeof bucket[key] === 'object') ? bucket[key] : {};
    if (val === undefined || val === null || val === '') {
      delete cur[propKey];
    } else {
      cur[propKey] = val;
    }
    if (Object.keys(cur).length === 0) {
      delete bucket[key];
    } else {
      bucket[key] = cur;
    }

    onLivePreview?.();

    clearTimeout(scrubCommitTimer);
    if (immediateCommit) {
      onCommitHistory?.(statusMsg || `Đã cập nhật ${currentLayer.kindLabel}`);
    } else {
      scrubCommitTimer = setTimeout(() => {
        onCommitHistory?.(statusMsg || `Đã tinh chỉnh ${currentLayer.kindLabel}`);
      }, 250);
    }
  };

  // Mobile Live-Scrub Peek helper
  const attachScrubPeek = (inputEl) => {
    if (!drawerEl || !inputEl) return inputEl;
    const isNarrow = () => Number(win?.innerWidth || 1280) <= 768 || Boolean(doc.body?.classList?.contains('tt-ve-preview-mobile'));
    const startScrub = () => {
      if (isNarrow()) drawerEl.classList.add('is-scrubbing');
    };
    const endScrub = () => {
      drawerEl.classList.remove('is-scrubbing');
    };
    inputEl.addEventListener('pointerdown', startScrub, { passive: true });
    inputEl.addEventListener('touchstart', startScrub, { passive: true });
    inputEl.addEventListener('pointerup', endScrub, { passive: true });
    inputEl.addEventListener('pointercancel', endScrub, { passive: true });
    inputEl.addEventListener('touchend', endScrub, { passive: true });
    inputEl.addEventListener('change', endScrub, { passive: true });
    inputEl.addEventListener('blur', endScrub, { passive: true });
    return inputEl;
  };

  const mkRangeControl = (labelTxt, propKey, min, max, step, fallbackVal, unit = 'px', { forImage = false } = {}) => {
    const ov = readEffectiveOv(forImage);
    const hasVal = ov[propKey] !== undefined && ov[propKey] !== null;
    const curVal = hasVal ? Number(ov[propKey]) : fallbackVal;

    const wrap = mk('div', null, 'tt-ve-li-range');
    const top = mk('div', null, 'tt-ve-li-range-head');
    const lbl = mk('span', labelTxt);
    const readout = mk('strong', hasVal ? `${curVal}${unit}` : 'Mặc định');
    top.append(lbl, readout);

    const row = mk('div', null, 'tt-ve-li-range-row');
    const inp = mk('input');
    inp.type = 'range';
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(curVal);
    attachScrubPeek(inp);

    inp.oninput = () => {
      const v = Number(inp.value);
      readout.textContent = `${v}${unit}`;
      mutateProp(propKey, v, { immediateCommit: false, forImage });
    };

    const clearB = btn('×', () => {
      inp.value = String(fallbackVal);
      readout.textContent = 'Mặc định';
      mutateProp(propKey, undefined, { immediateCommit: true, forImage });
    }, 'tt-ve-mini-clear');
    clearB.title = 'Trả về mặc định';

    row.append(inp, clearB);
    wrap.append(top, row);
    return wrap;
  };

  const mkSwatchColorControl = (labelTxt, propKey, fallbackHex = '#133C31', { onColorChanged = null } = {}) => {
    const ov = readEffectiveOv();
    const curVal = String(ov[propKey] || '');
    const wrap = mk('div', null, 'tt-ve-li-color-block');
    wrap.append(mk('span', labelTxt, 'tt-ve-li-sublabel'));

    const swRow = mk('div', null, 'tt-ve-swatch-strip');
    const colorInp = mk('input', null, 'tt-ve-native-color');
    colorInp.type = 'color';
    colorInp.value = /^#[0-9a-f]{6}$/i.test(curVal) ? curVal : fallbackHex;
    colorInp.title = 'Chọn mã màu tùy ý';
    attachScrubPeek(colorInp);

    let cpPanelCtrl = null;
    const syncSw = (hex) => {
      if (/^#[0-9a-f]{6}$/i.test(hex || '')) colorInp.value = hex;
      swRow.querySelectorAll('.tt-ve-color-dot').forEach((d) => {
        d.classList.toggle('active', Boolean(hex) && d.getAttribute('data-swatch-hex')?.toUpperCase() === hex.toUpperCase());
      });
      if (hex) cpPanelCtrl?.sync(hex);
    };

    for (const [hex, name] of QUICK_SWATCH_8) {
      const sb = mk('button', '', `tt-ve-color-dot${curVal.toUpperCase() === hex ? ' active' : ''}`);
      sb.type = 'button';
      sb.style.background = hex;
      sb.title = `${name} (${hex})`;
      sb.setAttribute('data-swatch-hex', hex);
      sb.onclick = () => {
        syncSw(hex);
        mutateProp(propKey, hex, { immediateCommit: true });
        onColorChanged?.(hex);
      };
      swRow.append(sb);
    }

    colorInp.oninput = () => {
      syncSw(colorInp.value);
      mutateProp(propKey, colorInp.value, { immediateCommit: false });
      onColorChanged?.(colorInp.value);
    };

    const cpPop = mk('div', null, 'tt-ve-cp-popover');
    cpPop.setAttribute('data-ve-color-popover', propKey);
    cpPop.hidden = true;

    const cpToggle = btn('Bảng màu', () => {
      const willOpen = cpPop.hidden;
      cpPop.hidden = !willOpen;
      cpToggle.classList.toggle('active', willOpen);
      cpToggle.setAttribute('aria-expanded', String(willOpen));
    }, 'tt-ve-mini-clear tt-ve-cp-trigger');
    cpToggle.setAttribute('data-ve-open-cp', propKey);
    cpToggle.setAttribute('aria-expanded', 'false');

    const clrBtn = btn('Bỏ', () => {
      syncSw('');
      mutateProp(propKey, undefined, { immediateCommit: true });
      onColorChanged?.('');
    }, 'tt-ve-mini-clear');

    cpPanelCtrl = createCustomColorPickerPanel({
      doc,
      propKey,
      value: curVal || fallbackHex,
      defaultHex: fallbackHex,
      attachScrubPeek,
      onChange: (hex, { immediate } = {}) => {
        syncSw(hex);
        mutateProp(propKey, hex, { immediateCommit: Boolean(immediate) });
        onColorChanged?.(hex);
      },
      onClear: () => {
        syncSw('');
        mutateProp(propKey, undefined, { immediateCommit: true });
        onColorChanged?.('');
      },
      onClose: () => {
        cpPop.hidden = true;
        cpToggle.classList.remove('active');
        cpToggle.setAttribute('aria-expanded', 'false');
      }
    });
    cpPop.append(cpPanelCtrl.el);

    swRow.append(colorInp, cpToggle, clrBtn);
    wrap.append(swRow, cpPop);
    return wrap;
  };

  const renderAll = () => {
    bodyEl.replaceChildren();
    applySelectionHighlight();

    // 0a. Independent Layer Stack Bar (Chữ | Nền | Viền | Ảnh) at the very top of Inspector (Mục 9)
    if (layerStack.length > 0 && !priceProtected) {
      const stackBar = mk('section', null, 'tt-ve-layer-stack-bar');
      stackBar.setAttribute('data-ve-layer-stack', '1');
      const sHead = mk('div', null, 'tt-ve-ls-head');
      sHead.append(
        mk('strong', 'Lớp đang chọn'),
        mk('code', `${scope}:${slot}`, 'tt-ve-ls-slot-tag')
      );
      const sRow = mk('div', null, 'tt-ve-ls-pills');
      sRow.setAttribute('role', 'tablist');
      sRow.setAttribute('aria-label', 'Danh sách lớp Chữ, Nền, Viền, Ảnh');
      for (const entry of layerStack) {
        const isActive = entry.role === activeRole;
        const pb = btn(entry.label, () => switchToLayerEntry(entry), `tt-ve-ls-pill${isActive ? ' active' : ''}`);
        pb.setAttribute('role', 'tab');
        pb.setAttribute('data-ve-layer-role', entry.role);
        pb.setAttribute('data-ve-layer-slot', entry.layerInfo.slot);
        pb.setAttribute('aria-selected', String(isActive));
        sRow.append(pb);
      }
      stackBar.append(sHead, sRow);
      bodyEl.append(stackBar);
    }

    // 0. Hotel Quick Jump Bar if selected layer belongs to a Hotel card
    if (hotelMatch) {
      const hBar = mk('div', null, 'tt-ve-li-hotel-bar');
      hBar.append(
        mk('strong', hotelMatch.hotelName),
        btn('Nhãn KS / Stop Sales', () => onOpenHotelQuickBadges?.(hotelMatch.id), 'action soft'),
        btn('Mở trang KS →', () => ctx.onSelectHotel?.(hotelMatch.id), 'action p4primary')
      );
      bodyEl.append(hBar);
    }

    // 0b. Sửa nhanh 1 chạm (1-Click Quick Inline Edit Bar right at top of drawer — Mục 7, 9 & Mục 12)
    if (!priceProtected) {
      const curOv = readEffectiveOv();
      const quickBox = mk('section', null, 'tt-ve-quick-1click');
      quickBox.setAttribute('data-ve-quick-bar', '1');
      const qHead = mk('div', null, 'tt-ve-q1c-head');
      const roleLabels = { text: 'Lớp Chữ', bg: 'Lớp Nền', border: 'Lớp Viền', image: 'Lớp Ảnh' };
      qHead.append(
        mk('strong', 'Sửa nhanh 1 chạm'),
        mk('span', roleLabels[activeRole] || currentLayer.kindLabel, 'tt-ve-q1c-badge')
      );
      quickBox.append(qHead);

      if (!isImgTarget && !isContainerWithChildren) {
        const origPlainQuick = currentLayer.el._ttOrig?.hasHtml
          ? (() => { const tmp = doc.createElement('div'); tmp.innerHTML = currentLayer.el._ttOrig.html; return tmp.textContent || ''; })()
          : (currentLayer.el.textContent || '');
        const isBadgeLayer = /badge/i.test(slot)
          || Boolean(currentLayer.el.classList?.contains?.('tt-hb-badge'))
          || Boolean(currentLayer.el.classList?.contains?.('tt-lt-kind'));
        const qField = createInlineStyledTextField({
          doc,
          label: 'Chữ',
          fieldKey: 'txt',
          value: curOv.txt !== undefined ? String(curOv.txt) : origPlainQuick.trim(),
          placeholder: 'Nhập chữ hiển thị...',
          inputAttrs: { 'data-quick-field': 'txt' },
          color: curOv.col || '',
          fontFamily: curOv.ff || curOv.fontFamily || '',
          allowBg: isBadgeLayer,
          bgColor: curOv.bg || curOv.badgeBg || '',
          attachScrubPeek,
          onInput: (nextVal) => {
            mutateProp('txt', nextVal, { immediateCommit: false, statusMsg: 'Đã sửa nhanh chữ' });
            const tabTxt = bodyEl.querySelector('[data-li-field="txt"]');
            if (tabTxt && tabTxt !== qField.input) tabTxt.value = nextVal;
          },
          onColorChange: (hex, { immediate = true } = {}) => {
            mutateProp('col', hex || undefined, { immediateCommit: immediate, statusMsg: 'Đã đổi màu chữ' });
            const qColInpSync = bodyEl.querySelector('[data-quick-field="col"]');
            if (qColInpSync && /^#[0-9a-f]{6}$/i.test(hex || '')) qColInpSync.value = hex;
          },
          onBgChange: (hex, { immediate = true } = {}) => {
            mutateProp('bg', hex || undefined, { immediateCommit: immediate, statusMsg: 'Đã đổi màu nền nhãn' });
          },
          onFontChange: (fid) => {
            if (fid) ensureFontsLoaded([fid], doc);
            mutateProp('ff', fid || undefined, { immediateCommit: true, statusMsg: 'Đã đổi phông chữ' });
            const tabFf = bodyEl.querySelector('[data-li-field="ff"]');
            if (tabFf) tabFf.value = fid || 'default';
          }
        });
        quickBox.append(qField.el);
      } else if (isContainerWithChildren && !isImgTarget) {
        const textEntry = layerStack.find((x) => x.role === 'text' && x.el !== currentLayer.el);
        if (textEntry) {
          const hintRow = mk('div', null, 'tt-ve-ls-hint');
          hintRow.append(
            mk('span', 'Đang chọn khung nền bọc ngoài (đổi nền/viền sẽ không tác động chữ bên trong).'),
            btn('Sửa lớp Chữ', () => switchToLayerEntry(textEntry), 'tt-ve-mini-clear')
          );
          quickBox.append(hintRow);
        }
      }

      const qStyleRow = mk('div', null, 'tt-ve-q1c-style-row');
      const qCpPopHost = mk('div', null, 'tt-ve-q1c-cp-host');
      const quickColorPops = {};
      const toggleQuickCp = (key, triggerBtn) => {
        for (const [k, obj] of Object.entries(quickColorPops)) {
          const open = k === key && obj.pop.hidden;
          obj.pop.hidden = !open;
          obj.btn.classList.toggle('active', open);
          obj.btn.setAttribute('aria-expanded', String(open));
        }
        if (triggerBtn) triggerBtn.focus?.();
      };

      // Quick Background color + 4 instant swatches + Custom Color Picker Popover (independent bg!)
      const qBgCell = mk('div', null, 'tt-ve-q1c-cell');
      qBgCell.append(mk('span', 'Màu nền', 'tt-ve-li-sublabel'));
      const qBgCtrl = mk('div', null, 'tt-ve-q1c-inline');
      const qBgInp = mk('input', null, 'tt-ve-native-color');
      qBgInp.type = 'color';
      qBgInp.setAttribute('data-quick-field', 'bg');
      qBgInp.value = /^#[0-9a-f]{6}$/i.test(curOv.bg || '') ? curOv.bg : '#133C31';
      attachScrubPeek(qBgInp);
      const qBgPop = mk('div', null, 'tt-ve-cp-popover');
      qBgPop.setAttribute('data-ve-color-popover', 'bg');
      qBgPop.hidden = true;
      const qBgCpBtn = btn('Bảng màu', () => toggleQuickCp('bg', qBgCpBtn), 'tt-ve-mini-clear tt-ve-cp-trigger');
      qBgCpBtn.setAttribute('data-ve-open-cp', 'bg');
      qBgCpBtn.setAttribute('aria-expanded', 'false');
      quickColorPops.bg = { pop: qBgPop, btn: qBgCpBtn };

      const qBgPanel = createCustomColorPickerPanel({
        doc,
        propKey: 'bg',
        value: curOv.bg || '#133C31',
        defaultHex: '#133C31',
        attachScrubPeek,
        onChange: (hex, { immediate } = {}) => {
          qBgInp.value = hex;
          mutateProp('bg', hex, { immediateCommit: Boolean(immediate), statusMsg: 'Đã đổi màu nền' });
        },
        onClear: () => {
          mutateProp('bg', undefined, { immediateCommit: true, statusMsg: 'Đã bỏ màu nền' });
          renderAll();
        },
        onClose: () => toggleQuickCp('', null)
      });
      qBgPop.append(qBgPanel.el);
      qCpPopHost.append(qBgPop);

      qBgInp.oninput = () => {
        qBgPanel.sync(qBgInp.value);
        mutateProp('bg', qBgInp.value, { immediateCommit: false, statusMsg: 'Đã đổi màu nền' });
      };
      qBgCtrl.append(qBgInp);
      for (const hex of ['#133C31', '#A65E42', '#EA580C', '#FFFFFF']) {
        const dot = mk('button', '', `tt-ve-color-dot tt-ve-q1c-dot${String(curOv.bg || '').toUpperCase() === hex ? ' active' : ''}`);
        dot.type = 'button';
        dot.style.background = hex;
        dot.title = hex;
        dot.onclick = () => {
          qBgInp.value = hex;
          qBgPanel.sync(hex);
          mutateProp('bg', hex, { immediateCommit: true, statusMsg: 'Đã đổi màu nền' });
          renderAll();
        };
        qBgCtrl.append(dot);
      }
      qBgCtrl.append(qBgCpBtn, btn('×', () => {
        mutateProp('bg', undefined, { immediateCommit: true });
        renderAll();
      }, 'tt-ve-mini-clear'));
      qBgCell.append(qBgCtrl);
      qStyleRow.append(qBgCell);

      if (!isImgTarget && !isContainerWithChildren) {
        const qColCell = mk('div', null, 'tt-ve-q1c-cell');
        qColCell.append(mk('span', 'Màu chữ', 'tt-ve-li-sublabel'));
        const qColCtrl = mk('div', null, 'tt-ve-q1c-inline');
        const qColInp = mk('input', null, 'tt-ve-native-color');
        qColInp.type = 'color';
        qColInp.setAttribute('data-quick-field', 'col');
        qColInp.value = /^#[0-9a-f]{6}$/i.test(curOv.col || '') ? curOv.col : '#0F172A';
        attachScrubPeek(qColInp);

        const qColPop = mk('div', null, 'tt-ve-cp-popover');
        qColPop.setAttribute('data-ve-color-popover', 'col');
        qColPop.hidden = true;
        const qColCpBtn = btn('Bảng màu', () => toggleQuickCp('col', qColCpBtn), 'tt-ve-mini-clear tt-ve-cp-trigger');
        qColCpBtn.setAttribute('data-ve-open-cp', 'col');
        qColCpBtn.setAttribute('aria-expanded', 'false');
        quickColorPops.col = { pop: qColPop, btn: qColCpBtn };

        const qColPanel = createCustomColorPickerPanel({
          doc,
          propKey: 'col',
          value: curOv.col || '#0F172A',
          defaultHex: '#0F172A',
          attachScrubPeek,
          onChange: (hex, { immediate } = {}) => {
            qColInp.value = hex;
            mutateProp('col', hex, { immediateCommit: Boolean(immediate), statusMsg: 'Đã đổi màu chữ' });
          },
          onClear: () => {
            mutateProp('col', undefined, { immediateCommit: true, statusMsg: 'Đã bỏ màu chữ' });
            renderAll();
          },
          onClose: () => toggleQuickCp('', null)
        });
        qColPop.append(qColPanel.el);
        qCpPopHost.append(qColPop);

        qColInp.oninput = () => {
          qColPanel.sync(qColInp.value);
          mutateProp('col', qColInp.value, { immediateCommit: false, statusMsg: 'Đã đổi màu chữ' });
        };
        qColCtrl.append(qColInp, qColCpBtn, btn('×', () => {
          mutateProp('col', undefined, { immediateCommit: true });
          renderAll();
        }, 'tt-ve-mini-clear'));
        qColCell.append(qColCtrl);

        const qFsCell = mk('div', null, 'tt-ve-q1c-cell');
        qFsCell.append(mk('span', 'Cỡ chữ', 'tt-ve-li-sublabel'));
        const qFsCtrl = mk('div', null, 'tt-ve-q1c-inline');
        const qFsInp = mk('input', null, 'tt-ve-q1c-fs');
        qFsInp.type = 'number';
        qFsInp.min = '11';
        qFsInp.max = '56';
        qFsInp.step = '1';
        qFsInp.setAttribute('data-quick-field', 'fsD');
        qFsInp.placeholder = 'px';
        qFsInp.value = curOv.fsD !== undefined && curOv.fsD !== null ? String(curOv.fsD) : '';
        qFsInp.oninput = () => {
          const n = Number(qFsInp.value);
          if (Number.isFinite(n) && n >= 10 && n <= 64) {
            mutateProp('fsD', n, { immediateCommit: false, statusMsg: 'Đã đổi cỡ chữ' });
          }
        };
        qFsCtrl.append(qFsInp, btn('×', () => {
          qFsInp.value = '';
          mutateProp('fsD', undefined, { immediateCommit: true });
        }, 'tt-ve-mini-clear'));
        qFsCell.append(qFsCtrl);

        qStyleRow.append(qColCell, qFsCell);
      }
      quickBox.append(qStyleRow, qCpPopHost);

      // Quick Thumbnail / Image replacement when element is or contains <img>
      if (targetImgEl) {
        const qImgOv = readEffectiveOv(true);
        const qImgRow = mk('div', null, 'tt-ve-field-block');
        qImgRow.append(mk('span', 'Ảnh', 'tt-ve-li-sublabel'));
        const qImgInline = mk('div', null, 'tt-ve-q1c-inline');
        const qImgInp = mk('input');
        qImgInp.type = 'text';
        qImgInp.setAttribute('data-quick-field', 'src');
        qImgInp.placeholder = 'Link ảnh hoặc tải WebP...';
        qImgInp.value = qImgOv.src || targetImgEl.getAttribute('src') || '';
        const applyQuickImg = (rawUrl) => {
          const u = normalizeMediaUrl(rawUrl) || String(rawUrl || '').trim();
          qImgInp.value = u;
          if (isHotelEntity && entityId && targetKind === 'item' && u) {
            workingDesign.hotelMedia ||= {};
            workingDesign.hotelMedia[entityId] ||= { thumbnail: '', gallery: [], videoUrl: '', bestSeller: false, isNew: false, stopNote: '' };
            workingDesign.hotelMedia[entityId].thumbnail = u;
          }
          mutateProp('src', u || undefined, { forImage: true, statusMsg: 'Đã cập nhật ảnh' });
        };
        qImgInp.onchange = () => applyQuickImg(qImgInp.value);

        const qFile = mk('input');
        qFile.type = 'file';
        qFile.accept = 'image/*';
        qFile.hidden = true;
        const qImgErr = mk('small', '', 'tt-ve-field-hint');
        qImgErr.style.color = '#b91c1c';
        qImgErr.hidden = true;
        qFile.onchange = () => {
          const f = qFile.files?.[0];
          qFile.value = '';
          if (!f) return;
          qImgErr.hidden = true;
          qImgErr.textContent = '';
          const runUp = async ({ cropRect = null, aspectRatio = 16 / 10 } = {}) => {
            try {
              const uploaded = await compressAndUploadMedia(f, {
                preset: isHotelEntity ? 'hotel' : 'block',
                cropRect,
                aspectRatio,
                getAdminToken: ctx.getAdminToken,
                webhookUrl: ctx.webhookUrl || '',
                firestore: ctx.firestore || null,
                allowTinyInlineFallback: false
              });
              if (!uploaded?.url || /^data:/i.test(String(uploaded.url))) {
                throw new Error('Không cho phép nhúng ảnh Base64 vào dữ liệu giao diện.');
              }
              applyQuickImg(uploaded.url);
            } catch (err) {
              qImgErr.textContent = 'Lỗi tải ảnh: ' + (err?.message || 'Không tải được ảnh lên máy chủ. Vui lòng thử lại.');
              qImgErr.hidden = false;
              onStatus?.(qImgErr.textContent);
              throw err;
            }
          };
          if (typeof openCropModal === 'function') openCropModal(f, { defaultRatio: 16 / 10, onConfirm: runUp });
          else runUp().catch(() => {});
        };
        qImgInline.append(qImgInp, btn('Tải WebP', () => qFile.click(), 'action soft tt-ve-q1c-upbtn'), qFile);
        qImgRow.append(qImgInline, qImgErr);
        quickBox.append(qImgRow);
      }

      // Quick Hotel Link Picker via reusable HotelSearchPicker (Mục 12)
      const qHotelWrap = mk('div', null, 'tt-ve-field-block');
      qHotelWrap.append(mk('span', 'Liên kết khách sạn', 'tt-ve-li-sublabel'));
      const qHotelHost = mk('div', null, 'tt-ve-hsp-host');
      qHotelHost.setAttribute('data-quick-field', 'hotel');
      const curActQuick = (curOv.act && typeof curOv.act === 'object') ? curOv.act : null;
      const curHotelVal = (curActQuick?.mode === 'override' && curActQuick?.type === 'hotel')
        ? String(curActQuick.target || '')
        : '';
      mountHotelSearchPicker(qHotelHost, {
        hotels: knownHotels,
        value: curHotelVal,
        emptyLabel: 'Không gắn khách sạn',
        ariaLabel: 'Chọn khách sạn gắn vào mục đang sửa',
        onChange: (nextHotelId) => {
          const hid = String(nextHotelId || '');
          if (hid) {
            mutateProp('act', {
              mode: 'override',
              type: 'hotel',
              target: hid,
              blank: false
            }, { statusMsg: 'Đã gắn liên kết khách sạn' });
          } else if (readEffectiveOv().act?.type === 'hotel') {
            mutateProp('act', undefined, { statusMsg: 'Đã gỡ liên kết khách sạn' });
          }
          if (activeTab === 'action') renderAll();
        }
      });
      qHotelWrap.append(qHotelHost);
      quickBox.append(qHotelWrap);
      bodyEl.append(quickBox);
    }

    // 1. Meta Bar: Scope Toggle ('Chỉ mục này' <-> 'Cả nhóm (N)') + Format Painter + Reset
    const metaBox = mk('div', null, 'tt-ve-li-meta');
    const scopeToggle = mk('div', null, 'tt-ve-scope-switch');

    const btnItemScope = btn('Chỉ mục này', () => {
      if (!itemKey) return;
      targetKind = 'item';
      renderAll();
    }, `tt-ve-scope-pill${targetKind === 'item' ? ' active' : ''}`);
    btnItemScope.setAttribute('data-scope-mode', 'item');
    if (!itemKey) {
      btnItemScope.disabled = true;
      btnItemScope.title = 'Phần tử đơn lẻ (áp dụng trực tiếp trên vùng)';
    }

    const btnGroupScope = btn(`Cả nhóm (${groupCount})`, () => {
      targetKind = 'group';
      renderAll();
    }, `tt-ve-scope-pill${targetKind === 'group' ? ' active' : ''}`);
    btnGroupScope.setAttribute('data-scope-mode', 'group');

    scopeToggle.append(btnItemScope, btnGroupScope);

    // Promote 1-tap button if user styled 'item' and wants to apply it across 'group'
    const existingItemOv = itemKey ? workingDesign.layerOverrides.items[itemKey] : null;
    let promoteRow = null;
    if (targetKind === 'group' && existingItemOv && Object.keys(extractPainterStyle(existingItemOv)).length > 0) {
      promoteRow = mk('div', null, 'tt-ve-promote-bar');
      promoteRow.append(
        btn(`Đồng bộ kiểu mục vừa sửa cho cả ${groupCount} mục`, () => {
          const styleProps = extractPainterStyle(existingItemOv);
          workingDesign.layerOverrides.groups[groupKey] = {
            ...(workingDesign.layerOverrides.groups[groupKey] || {}),
            ...styleProps
          };
          for (const k of Object.keys(styleProps)) delete existingItemOv[k];
          if (Object.keys(existingItemOv).length === 0) delete workingDesign.layerOverrides.items[itemKey];
          onLivePreview?.();
          onCommitHistory?.(`Đã đồng bộ kiểu cho cả nhóm (${groupCount} mục)`);
          renderAll();
        }, 'action soft')
      );
    }

    const actRow = mk('div', null, 'tt-ve-li-meta-actions');
    const btnCopyStyle = btn('Chép kiểu', () => {
      const mergedStyle = extractPainterStyle({
        ...(workingDesign.layerOverrides.groups[groupKey] || {}),
        ...(itemKey ? (workingDesign.layerOverrides.items[itemKey] || {}) : {})
      });
      onArmFormatPainter?.(mergedStyle, currentLayer);
    }, 'tt-ve-meta-btn');
    btnCopyStyle.setAttribute('data-ve-meta-action', 'copy-style');

    const btnReset = btn('Khôi phục gốc', () => {
      if (targetKind === 'item' && itemKey) {
        delete workingDesign.layerOverrides.items[itemKey];
      } else {
        delete workingDesign.layerOverrides.groups[groupKey];
        if (itemKey) delete workingDesign.layerOverrides.items[itemKey];
      }
      if (targetImgEl && !isImgTarget) {
        const imgInfo = ensureAutoSlotWithPeers(targetImgEl);
        if (imgInfo) {
          if (targetKind === 'item' && imgInfo.entityId) {
            delete workingDesign.layerOverrides.items[makeItemKey(imgInfo.scope, imgInfo.slot, imgInfo.entityId)];
          } else {
            delete workingDesign.layerOverrides.groups[makeGroupKey(imgInfo.scope, imgInfo.slot)];
          }
        }
      }
      // Reset DOM nodes that no longer have structural overrides
      const sc = cssEscapeIdent(scope);
      const sl = cssEscapeIdent(slot);
      let peers = [currentLayer.el];
      try {
        peers = [...doc.querySelectorAll(`[data-tt-scope="${sc}"][data-tt-slot="${sl}"], [data-tt-scope="${sc}"] [data-tt-slot="${sl}"]`)];
      } catch (_) {}
      for (const node of peers) {
        resetElementStructuralOriginal(node);
      }
      if (targetImgEl) resetElementStructuralOriginal(targetImgEl);
      onLivePreview?.();
      onCommitHistory?.('Đã khôi phục mặc định gốc');
      renderAll();
    }, 'tt-ve-meta-btn danger');
    btnReset.setAttribute('data-ve-meta-action', 'reset-layer');

    actRow.append(btnCopyStyle, btnReset);
    metaBox.append(scopeToggle, actRow);
    if (promoteRow) metaBox.append(promoteRow);
    bodyEl.append(metaBox);

    // 1b. Mobile/Desktop 1-Tap Free Slot Insertion Bar (Chèn trước / Chèn sau — Mục 8)
    if (!priceProtected && typeof onInsertAtSlot === 'function' && slot) {
      const slotInsBox = mk('div', null, 'tt-ve-slot-insert-bar');
      slotInsBox.setAttribute('data-ve-slot-insert-bar', '1');
      const sInsHead = mk('span', 'Chèn Slider, Ảnh & Video tại vị trí này', 'tt-ve-li-sublabel');
      const sInsBtns = mk('div', null, 'tt-ve-li-meta-actions');
      const bBefore = btn('+ Chèn trước', () => {
        openSlotInsertPos = openSlotInsertPos === 'before' ? '' : 'before';
        renderAll();
      }, `tt-ve-meta-btn${openSlotInsertPos === 'before' ? ' active' : ''}`);
      bBefore.setAttribute('data-ve-slot-insert', 'before');
      const bAfter = btn('+ Chèn sau', () => {
        openSlotInsertPos = openSlotInsertPos === 'after' ? '' : 'after';
        renderAll();
      }, `tt-ve-meta-btn${openSlotInsertPos === 'after' ? ' active' : ''}`);
      bAfter.setAttribute('data-ve-slot-insert', 'after');
      sInsBtns.append(bBefore, bAfter);
      slotInsBox.append(sInsHead, sInsBtns);

      if (openSlotInsertPos === 'before' || openSlotInsertPos === 'after') {
        const pos = openSlotInsertPos;
        const pickGrid = mk('div', null, 'tt-ve-slot-insert-grid');
        pickGrid.setAttribute('data-ve-slot-insert-picker', pos);
        const prioritized = [
          ['media_slider', 'Slider ảnh ngang'],
          ['static_image', 'Ảnh tĩnh sắc nét'],
          ['embed_video', 'Video YouTube / MP4'],
          ['anim_image', 'Ảnh động GIF/WebP'],
          ['ambient_video', 'Video nền lặp'],
          ['promo_banner', 'Banner đa lớp'],
          ['infinite_marquee', 'Băng chuyền ngang'],
          ['video_slider_combo', 'Video + Slider']
        ];
        for (const [mType, mLabel] of prioritized) {
          if (!MEDIA_BLOCK_TEMPLATES.some((t) => t.type === mType)) continue;
          const mb = btn(mLabel, () => {
            openSlotInsertPos = '';
            onInsertAtSlot({
              type: mType,
              scope,
              slot,
              position: pos,
              label: `${pos === 'before' ? 'Trước' : 'Sau'} ${scope}:${slot}`
            });
          }, 'tt-ve-slot-ins-opt');
          mb.setAttribute('data-ve-slot-media-type', mType);
          pickGrid.append(mb);
        }
        slotInsBox.append(pickGrid);
      }
      bodyEl.append(slotInsBox);
    }

    // 2. 5-Tab Bar
    const tabDefs = [
      ['typo', 'Chữ'],
      ['box', 'Màu & Khung'],
      ['media', 'Ảnh'],
      ['motion', 'Hiệu ứng'],
      ['action', 'Liên kết']
    ];
    const tabBar = mk('div', null, 'tt-ve-li-tabs');
    tabBar.setAttribute('role', 'tablist');
    for (const [tid, tLabel] of tabDefs) {
      const tb = mk('button', null, `tt-ve-li-tab${activeTab === tid ? ' active' : ''}`);
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.setAttribute('data-li-tab', tid);
      tb.setAttribute('aria-selected', String(activeTab === tid));
      const ic = mk('span', null, 'tt-ve-li-tab-ico');
      ic.innerHTML = TAB_SVGS[tid];
      const lb = mk('span', tLabel, 'tt-ve-li-tab-lbl');
      tb.append(ic, lb);
      tb.onclick = () => {
        activeTab = tid;
        renderAll();
      };
      tabBar.append(tb);
    }
    bodyEl.append(tabBar);

    const pane = mk('div', null, 'tt-ve-li-pane');
    const ov = readEffectiveOv();

    // ==================== TAB 1: CHỮ ====================
    if (activeTab === 'typo') {
      const wcagBadge = mk('div', '', 'tt-ve-wcag-badge ok');
      const refreshWcag = (fgHex) => {
        if (typeof computeWcagContrast !== 'function') return;
        const latestOv = readEffectiveOv();
        const bgHex = /^#[0-9a-f]{6}$/i.test(latestOv.bg || '') ? latestOv.bg : '#FFFFFF';
        const fg = /^#[0-9a-f]{6}$/i.test(fgHex || latestOv.col || '') ? (fgHex || latestOv.col) : '#0F172A';
        const res = computeWcagContrast(bgHex, fg);
        wcagBadge.textContent = `Tương phản: ${res.label}`;
        wcagBadge.className = `tt-ve-wcag-badge ${res.passAA ? 'ok' : 'warn'}`;
      };

      const lFf = mk('label', 'Kiểu phông chữ (10 Font tiếng Việt)');
      const sFf = mk('select');
      sFf.setAttribute('data-li-field', 'ff');
      const defOpt = mk('option', 'Mặc định hệ thống');
      defOpt.value = 'default';
      sFf.append(defOpt);
      for (const f of VN_FONT_CATALOG) {
        const o = mk('option', f.label);
        o.value = f.id;
        sFf.append(o);
      }
      const normCurFf = resolveLayerFontToken(ov.ff || ov.fontFamily || '');
      sFf.value = normCurFf && FONT_FAMILY_TOKENS[normCurFf] ? normCurFf : 'default';

      if (!isImgTarget && !isContainerWithChildren) {
        const origPlain = currentLayer.el._ttOrig?.hasHtml
          ? (() => { const tmp = doc.createElement('div'); tmp.innerHTML = currentLayer.el._ttOrig.html; return tmp.textContent || ''; })()
          : (currentLayer.el.textContent || '');
        const isBadgeLayer = /badge/i.test(slot)
          || Boolean(currentLayer.el.classList?.contains?.('tt-hb-badge'))
          || Boolean(currentLayer.el.classList?.contains?.('tt-lt-kind'));
        const tField = createInlineStyledTextField({
          doc,
          label: 'Nội dung chữ hiển thị',
          fieldKey: 'txt',
          value: ov.txt !== undefined ? String(ov.txt) : origPlain.trim(),
          disabled: priceProtected,
          title: priceProtected ? 'Ô giá đồng bộ từ Google Sheet 1 được khóa bảo vệ' : '',
          inputAttrs: { 'data-li-field': 'txt' },
          color: ov.col || '',
          fontFamily: ov.ff || ov.fontFamily || '',
          allowBg: isBadgeLayer,
          bgColor: ov.bg || ov.badgeBg || '',
          attachScrubPeek,
          onInput: (nextVal) => {
            mutateProp('txt', nextVal, { immediateCommit: false, statusMsg: 'Đã sửa nội dung chữ' });
            const qTxt = bodyEl.querySelector('[data-quick-field="txt"]');
            if (qTxt && qTxt !== tField.input) qTxt.value = nextVal;
          },
          onColorChange: (hex, { immediate = true } = {}) => {
            mutateProp('col', hex || undefined, { immediateCommit: immediate, statusMsg: 'Đã đổi màu chữ' });
            refreshWcag(hex);
          },
          onBgChange: (hex, { immediate = true } = {}) => {
            mutateProp('bg', hex || undefined, { immediateCommit: immediate, statusMsg: 'Đã đổi màu nền nhãn' });
          },
          onFontChange: (fid) => {
            if (fid) ensureFontsLoaded([fid], doc);
            sFf.value = fid || 'default';
            mutateProp('ff', fid || undefined, { immediateCommit: true, statusMsg: 'Đã đổi phông chữ' });
          }
        });
        pane.append(tField.el);
      }

      // Font family dropdown (all 10 Vietnamese fonts + default)
      sFf.onchange = () => {
        const nextFf = sFf.value === 'default' ? undefined : sFf.value;
        if (nextFf) ensureFontsLoaded([nextFf], doc);
        mutateProp('ff', nextFf, { immediateCommit: true, statusMsg: 'Đã đổi phông chữ' });
      };
      lFf.append(sFf);
      pane.append(lFf);

      // Font size Desktop & Mobile
      pane.append(
        mkRangeControl('Cỡ chữ Máy tính', 'fsD', 11, 56, 1, 15, 'px'),
        mkRangeControl('Cỡ chữ Điện thoại', 'fsM', 11, 32, 1, 14, 'px')
      );

      // Style Toggles: B | I | U | AA + Align
      const toggleRow = mk('div', null, 'tt-ve-seg-row');
      const isBold = Number(ov.fw || 0) >= 700;
      const bBold = btn('B', () => mutateProp('fw', isBold ? 400 : 700), `tt-ve-seg-btn${isBold ? ' active' : ''}`);
      bBold.style.fontWeight = '800';
      bBold.title = 'In đậm';

      const bItal = btn('I', () => mutateProp('it', ov.it === true ? false : true), `tt-ve-seg-btn${ov.it === true ? ' active' : ''}`);
      bItal.style.fontStyle = 'italic';
      bItal.title = 'In nghiêng';

      const bUnder = btn('U', () => mutateProp('dec', ov.dec === 'underline' ? 'none' : 'underline'), `tt-ve-seg-btn${ov.dec === 'underline' ? ' active' : ''}`);
      bUnder.style.textDecoration = 'underline';
      bUnder.title = 'Gạch chân';

      const caseOrder = ['none', 'uppercase', 'capitalize', 'lowercase'];
      const caseLabels = { none: 'Aa', uppercase: 'AA', capitalize: 'Ab', lowercase: 'aa' };
      const curCase = caseOrder.includes(ov.case) ? ov.case : 'none';
      const bCase = btn(caseLabels[curCase], () => {
        const next = caseOrder[(caseOrder.indexOf(curCase) + 1) % caseOrder.length];
        mutateProp('case', next === 'none' ? undefined : next);
        renderAll();
      }, `tt-ve-seg-btn${curCase !== 'none' ? ' active' : ''}`);
      bCase.title = 'Đổi kiểu chữ Hoa / Thường';

      toggleRow.append(bBold, bItal, bUnder, bCase);

      // Text Align
      const alignRow = mk('div', null, 'tt-ve-seg-row');
      for (const [al, lbl] of [['left', 'Trái'], ['center', 'Giữa'], ['right', 'Phải'], ['justify', 'Đều']]) {
        const ab = btn(lbl, () => {
          mutateProp('ta', ov.ta === al ? undefined : al);
          renderAll();
        }, `tt-ve-seg-btn${ov.ta === al ? ' active' : ''}`);
        alignRow.append(ab);
      }
      pane.append(toggleRow, alignRow);

      // Text color + live WCAG contrast checker
      refreshWcag(ov.col);

      pane.append(
        mkSwatchColorControl('Màu chữ', 'col', '#0F172A', { onColorChanged: refreshWcag }),
        wcagBadge
      );

      // Gradient Text & Text Shadow
      const rowGradShd = mk('div', null, 'tt-ve-grid-2');
      const lGradT = mk('label', 'Chữ chuyển sắc');
      const sGradT = mk('select');
      sGradT.append(Object.assign(mk('option', 'Tắt'), { value: '' }));
      for (const [gk, gl] of GRADIENT_LABELS) {
        const o = mk('option', gl); o.value = gk; sGradT.append(o);
      }
      sGradT.value = ov.gradTxt || '';
      sGradT.onchange = () => mutateProp('gradTxt', sGradT.value || undefined);
      lGradT.append(sGradT);

      const lTshd = mk('label', 'Bóng chữ');
      const sTshd = mk('select');
      for (const [sk, sl] of [['none', 'Không bóng'], ['subtle', 'Nhẹ tinh tế'], ['crisp', 'Rõ trên nền ảnh'], ['hero', 'Đậm nổi khối']]) {
        const o = mk('option', sl); o.value = sk; sTshd.append(o);
      }
      sTshd.value = ov.tShd && TEXT_SHADOW_PRESETS[ov.tShd] ? ov.tShd : 'none';
      sTshd.onchange = () => mutateProp('tShd', sTshd.value === 'none' ? undefined : sTshd.value);
      lTshd.append(sTshd);
      rowGradShd.append(lGradT, lTshd);
      pane.append(rowGradShd);

      // Line height, letter spacing, line clamp
      pane.append(
        mkRangeControl('Giãn dòng', 'lh', 1.0, 2.4, 0.05, 1.4, ''),
        mkRangeControl('Giãn chữ', 'ls', -0.04, 0.3, 0.01, 0, 'em'),
        mkRangeControl('Giới hạn số dòng', 'clamp', 1, 6, 1, 2, ' dòng')
      );
    }

    // ==================== TAB 2: MÀU & KHUNG ====================
    if (activeTab === 'box') {
      const bgSection = mk('div', null, 'tt-ve-li-pane');
      bgSection.append(mkSwatchColorControl('Màu nền (1 chạm)', 'bg', '#133C31'));

      // 6 Gradient Presets
      const gradWrap = mk('div', null, 'tt-ve-li-color-block');
      gradWrap.append(mk('span', 'Nền chuyển sắc (Gradient)', 'tt-ve-li-sublabel'));
      const gradGrid = mk('div', null, 'tt-ve-grad-grid');
      for (const [gk, gl] of GRADIENT_LABELS) {
        const gb = mk('button', gl, `tt-ve-grad-chip${ov.bg === gk ? ' active' : ''}`);
        gb.type = 'button';
        gb.style.background = GRADIENT_PRESETS[gk];
        gb.onclick = () => {
          mutateProp('bg', ov.bg === gk ? undefined : gk);
          renderAll();
        };
        gradGrid.append(gb);
      }
      gradWrap.append(gradGrid);
      bgSection.append(gradWrap);

      // Border Radius + Quick Presets + Border width, style, color
      const borderSection = mk('div', null, `tt-ve-li-pane${activeRole === 'border' ? ' tt-ve-li-focus-box' : ''}`);
      borderSection.setAttribute('data-ve-border-section', '1');
      const radPresetRow = mk('div', null, 'tt-ve-seg-row');
      for (const [rv, rLbl] of [[0, 'Vuông'], [10, 'Bo nhẹ'], [999, 'Viên thuốc']]) {
        const rb = btn(rLbl, () => {
          mutateProp('rad', rv);
          renderAll();
        }, `tt-ve-seg-btn${Number(ov.rad) === rv ? ' active' : ''}`);
        radPresetRow.append(rb);
      }
      const bdGrid = mk('div', null, 'tt-ve-grid-2');
      const lBdSt = mk('label', 'Kiểu đường viền');
      const sBdSt = mk('select');
      for (const [v, l] of [['solid', 'Nét liền'], ['dashed', 'Nét đứt'], ['double', 'Viền đôi'], ['none', 'Không viền']]) {
        const o = mk('option', l); o.value = v; sBdSt.append(o);
      }
      sBdSt.value = ov.bdSt || 'solid';
      sBdSt.onchange = () => mutateProp('bdSt', sBdSt.value);
      lBdSt.append(sBdSt);

      const lShd = mk('label', 'Đổ bóng nổi');
      const sShd = mk('select');
      for (const [v, l] of [['none', 'Không bóng'], ['soft', 'Bóng dịu'], ['elevated', 'Nổi rõ'], ['dramatic', 'Sâu sang trọng'], ['glow', 'Phát sáng viền cam']]) {
        const o = mk('option', l); o.value = v; sShd.append(o);
      }
      sShd.value = ov.shd && SHADOW_PRESETS[ov.shd] ? ov.shd : 'none';
      sShd.onchange = () => mutateProp('shd', sShd.value === 'none' ? undefined : sShd.value);
      lShd.append(sShd);
      bdGrid.append(lBdSt, lShd);

      borderSection.append(
        mkRangeControl('Độ dày viền', 'bdW', 0, 6, 1, 1, 'px'),
        bdGrid,
        mkSwatchColorControl('Màu viền', 'bdCol', '#CBD5E1'),
        radPresetRow,
        mkRangeControl('Độ bo góc tùy chỉnh', 'rad', 0, 48, 1, 10, 'px')
      );

      if (activeRole === 'border') {
        pane.append(borderSection, bgSection);
      } else {
        pane.append(bgSection, borderSection);
      }

      // Hover Bg & Hover Text Color + Active Press Scale
      pane.append(
        mkSwatchColorControl('Màu nền khi rê chuột', 'hBg', '#EA580C'),
        mkSwatchColorControl('Màu chữ khi rê chuột', 'hCol', '#FFFFFF')
      );
      const chkScale = mk('label', null, 'tt-check-row');
      const cbScale = mk('input');
      cbScale.type = 'checkbox';
      cbScale.checked = Boolean(ov.actScale);
      cbScale.onchange = () => mutateProp('actScale', cbScale.checked ? true : undefined);
      chkScale.append(cbScale, mk('span', 'Hiệu ứng lún nhẹ khi nhấn nút'));
      pane.append(chkScale);

      // Padding & Spacing
      pane.append(
        mkRangeControl('Đệm ngang (Trái - Phải)', 'pX', 4, 48, 1, 14, 'px'),
        mkRangeControl('Đệm dọc (Trên - Dưới)', 'pY', 2, 28, 1, 8, 'px'),
        mkRangeControl('Đệm khung thẻ', 'pad', 6, 40, 1, 14, 'px'),
        mkRangeControl('Khoảng cách bên trong (Gap)', 'gap', 2, 32, 1, 8, 'px'),
        mkRangeControl('Khoảng cách ngoài (Trên/Dưới)', 'mY', 0, 56, 2, 0, 'px')
      );

      // Accent bar, Ribbon badge & SVG Icon
      const accGrid = mk('div', null, 'tt-ve-grid-2');
      const lAccS = mk('label', 'Vạch màu nhấn cạnh');
      const sAccS = mk('select');
      for (const [v, l] of [['', 'Không'], ['left', 'Vạch cạnh trái'], ['top', 'Vạch cạnh trên']]) {
        const o = mk('option', l); o.value = v; sAccS.append(o);
      }
      sAccS.value = ov.accSide || '';
      sAccS.onchange = () => {
        if (sAccS.value && !ov.accCol) mutateProp('accCol', '#EA580C', { immediateCommit: false });
        mutateProp('accSide', sAccS.value || undefined);
      };
      lAccS.append(sAccS);

      const lAccC = mk('label', 'Màu vạch nhấn');
      const iAccC = mk('input');
      iAccC.type = 'color';
      iAccC.value = /^#[0-9a-f]{6}$/i.test(ov.accCol || '') ? ov.accCol : '#EA580C';
      iAccC.oninput = () => mutateProp('accCol', iAccC.value, { immediateCommit: false });
      lAccC.append(iAccC);
      accGrid.append(lAccS, lAccC);
      pane.append(accGrid);

      // Ribbon
      const ribGrid = mk('div', null, 'tt-ve-grid-2');
      const lRibT = mk('label', 'Nhãn băng góc (Ribbon)');
      const iRibT = mk('input');
      iRibT.type = 'text';
      iRibT.maxLength = 20;
      iRibT.placeholder = 'VD: HOT / MỚI';
      iRibT.value = ov.ribbonTxt || '';
      iRibT.oninput = () => mutateProp('ribbonTxt', iRibT.value.trim() || undefined, { immediateCommit: false });
      lRibT.append(iRibT);

      const lRibC = mk('label', 'Màu nhãn băng');
      const iRibC = mk('input');
      iRibC.type = 'color';
      iRibC.value = /^#[0-9a-f]{6}$/i.test(ov.ribbonCol || '') ? ov.ribbonCol : '#EA580C';
      iRibC.oninput = () => mutateProp('ribbonCol', iRibC.value, { immediateCommit: false });
      lRibC.append(iRibC);
      ribGrid.append(lRibT, lRibC);
      pane.append(ribGrid);

      // SVG Icon
      if (!isImgTarget && !priceProtected) {
        const icoGrid = mk('div', null, 'tt-ve-grid-2');
        const lIco = mk('label', 'Biểu tượng SVG kèm chữ');
        const sIco = mk('select');
        for (const [v, l] of SPRITE_ICON_CHOICES) {
          const o = mk('option', l); o.value = v; sIco.append(o);
        }
        sIco.value = ov.ico || '';
        sIco.onchange = () => mutateProp('ico', sIco.value || undefined);
        lIco.append(sIco);

        const lIcoP = mk('label', 'Vị trí biểu tượng');
        const sIcoP = mk('select');
        for (const [v, l] of [['left', 'Bên trái chữ'], ['right', 'Bên phải chữ']]) {
          const o = mk('option', l); o.value = v; sIcoP.append(o);
        }
        sIcoP.value = ov.icoPos === 'right' ? 'right' : 'left';
        sIcoP.onchange = () => mutateProp('icoPos', sIcoP.value);
        lIcoP.append(sIcoP);
        icoGrid.append(lIco, lIcoP);
        pane.append(icoGrid);
      }

      // Mobile Full Width, Order & Visibility
      const chkWMob = mk('label', null, 'tt-check-row');
      const cbWMob = mk('input');
      cbWMob.type = 'checkbox';
      cbWMob.checked = Boolean(ov.wMob);
      cbWMob.onchange = () => mutateProp('wMob', cbWMob.checked ? true : undefined);
      chkWMob.append(cbWMob, mk('span', 'Giãn rộng 100% trên Điện thoại'));
      pane.append(chkWMob, mkRangeControl('Thứ tự sắp xếp (Order)', 'ord', -2, 12, 1, 0, ''));

      const chkVis = mk('label', null, 'tt-check-row');
      const cbVis = mk('input');
      cbVis.type = 'checkbox';
      cbVis.checked = ov.vis === 'hidden';
      cbVis.disabled = priceProtected;
      cbVis.onchange = () => mutateProp('vis', cbVis.checked ? 'hidden' : undefined);
      chkVis.append(cbVis, mk('span', priceProtected ? 'Ẩn phần tử (Khóa trên vùng giá Sheet)' : 'Ẩn phần tử này trên trang CTV'));
      pane.append(chkVis);
    }

    // ==================== TAB 3: ẢNH ====================
    if (activeTab === 'media') {
      if (!targetImgEl) {
        pane.append(mk('p', 'Phần tử đang chọn không chứa thẻ Ảnh. Hãy bấm trực tiếp vào một tấm ảnh hoặc thẻ có ảnh đại diện.', 'p4note'));
      } else {
        const imgOv = readEffectiveOv(true);
        const curSrc = imgOv.src || targetImgEl.getAttribute('src') || '';

        const syncHotelThumbIfApplicable = (nextUrl) => {
          if (isHotelEntity && entityId && targetKind === 'item' && nextUrl) {
            workingDesign.hotelMedia ||= {};
            workingDesign.hotelMedia[entityId] ||= { thumbnail: '', gallery: [], videoUrl: '', bestSeller: false, isNew: false, stopNote: '' };
            workingDesign.hotelMedia[entityId].thumbnail = nextUrl;
          }
        };

        const lSrc = mk('label', isImgTarget ? 'Nguồn Ảnh hiển thị' : 'Ảnh đại diện bên trong khung này');
        const iSrc = mk('input');
        iSrc.type = 'text';
        iSrc.setAttribute('data-li-field', 'src');
        iSrc.value = curSrc;
        iSrc.placeholder = 'Dán link ảnh / Google Drive hoặc bấm Tải từ máy…';
        iSrc.onchange = () => {
          const u = normalizeMediaUrl(iSrc.value) || iSrc.value.trim();
          iSrc.value = u;
          syncHotelThumbIfApplicable(u);
          mutateProp('src', u || undefined, { forImage: true, statusMsg: 'Đã cập nhật ảnh Layer' });
        };
        lSrc.append(iSrc);

        const staticFileIn = mk('input');
        staticFileIn.type = 'file';
        staticFileIn.accept = 'image/*';
        staticFileIn.hidden = true;

        const animFileIn = mk('input');
        animFileIn.type = 'file';
        animFileIn.accept = 'image/gif,image/webp';
        animFileIn.hidden = true;

        const upHint = mk('small', '', 'tt-ve-field-hint');

        staticFileIn.onchange = () => {
          const f = staticFileIn.files?.[0];
          staticFileIn.value = '';
          if (!f) return;
          const doUpload = async ({ cropRect = null, aspectRatio = 16 / 10 } = {}) => {
            upHint.textContent = 'Đang nén WebP (< 280 KB) & tải lên…';
            const uploaded = await compressAndUploadMedia(f, {
              preset: isHotelEntity ? 'hotel' : 'block',
              cropRect,
              aspectRatio,
              getAdminToken: ctx.getAdminToken,
              webhookUrl: ctx.webhookUrl || '',
              firestore: ctx.firestore || null,
              allowTinyInlineFallback: false
            });
            if (!uploaded?.url || /^data:/i.test(String(uploaded.url))) {
              throw new Error('Không cho phép nhúng ảnh Base64 vào dữ liệu giao diện.');
            }
            iSrc.value = uploaded.url;
            upHint.textContent = `Đã tải ảnh WebP (${Math.round((uploaded.byteSize || 0) / 1024)} KB)`;
            onStatus?.(upHint.textContent);
            syncHotelThumbIfApplicable(uploaded.url);
            mutateProp('src', uploaded.url, { forImage: true, statusMsg: 'Đã thay ảnh WebP mới' });
          };
          if (typeof openCropModal === 'function') {
            openCropModal(f, { defaultRatio: 16 / 10, onConfirm: doUpload });
          } else {
            doUpload().catch((e) => { upHint.textContent = 'Lỗi: ' + (e?.message || 'Không tải được ảnh'); });
          }
        };

        animFileIn.onchange = async () => {
          const f = animFileIn.files?.[0];
          animFileIn.value = '';
          if (!f) return;
          try {
            const up = await uploadAnimatedMediaFile(f, ctx, (m) => {
              upHint.textContent = m;
              onStatus?.(m);
            });
            iSrc.value = up.url;
            syncHotelThumbIfApplicable(up.url);
            mutateProp('src', up.url, { forImage: true, statusMsg: 'Đã thay ảnh động GIF/WebP' });
          } catch (err) {
            upHint.textContent = 'Lỗi: ' + (err?.message || 'Không tải được ảnh động');
          }
        };

        const upBtns = mk('div', null, 'p4controls');
        upBtns.append(
          btn('Tải & Cắt WebP (< 280KB)', () => staticFileIn.click(), 'action p4primary'),
          btn('Tải Ảnh động GIF/WebP (<= 1.5MB)', () => animFileIn.click(), 'action soft'),
          staticFileIn,
          animFileIn
        );
        pane.append(lSrc, upBtns, upHint);

        // Mobile separate src & Alt
        const lMobSrc = mk('label', 'Ảnh riêng cho Điện thoại (tùy chọn)');
        const iMobSrc = mk('input');
        iMobSrc.type = 'url';
        iMobSrc.value = imgOv.mobSrc || '';
        iMobSrc.placeholder = 'Để trống nếu dùng chung ảnh trên';
        iMobSrc.onchange = () => mutateProp('mobSrc', normalizeMediaUrl(iMobSrc.value) || iMobSrc.value.trim() || undefined, { forImage: true });
        lMobSrc.append(iMobSrc);

        const lAlt = mk('label', 'Mô tả ảnh (Alt)');
        const iAlt = mk('input');
        iAlt.type = 'text';
        iAlt.value = imgOv.alt !== undefined ? imgOv.alt : (targetImgEl.getAttribute('alt') || '');
        iAlt.onchange = () => mutateProp('alt', iAlt.value.trim(), { forImage: true });
        lAlt.append(iAlt);
        pane.append(lMobSrc, lAlt);

        // Aspect Ratio & Object-Fit
        const fitGrid = mk('div', null, 'tt-ve-grid-2');
        const lRatio = mk('label', 'Tỷ lệ khung ảnh');
        const sRatio = mk('select');
        for (const [v, l] of [
          ['auto', 'Tự động'],
          ['21:9', '21:9 (Banner)'],
          ['16:9', '16:9 (Rộng)'],
          ['16:10', '16:10 (Chuẩn)'],
          ['3:2', '3:2'],
          ['4:3', '4:3 (Thẻ)'],
          ['1:1', '1:1 (Vuông)'],
          ['9:16', '9:16 (Dọc)']
        ]) {
          const o = mk('option', l); o.value = v; sRatio.append(o);
        }
        sRatio.value = imgOv.ratio || 'auto';
        sRatio.onchange = () => mutateProp('ratio', sRatio.value === 'auto' ? undefined : sRatio.value, { forImage: true });
        lRatio.append(sRatio);

        const lFit = mk('label', 'Chế độ lấp đầy');
        const sFit = mk('select');
        for (const [v, l] of [['cover', 'Lấp kín khung (Cover)'], ['contain', 'Vừa trọn ảnh (Contain)'], ['fill', 'Kéo giãn (Fill)']]) {
          const o = mk('option', l); o.value = v; sFit.append(o);
        }
        sFit.value = imgOv.fit || 'cover';
        sFit.onchange = () => mutateProp('fit', sFit.value, { forImage: true });
        lFit.append(sFit);
        fitGrid.append(lRatio, lFit);
        pane.append(fitGrid);

        // Focal point & Image filters
        pane.append(
          mkRangeControl('Tâm ảnh ngang (X)', 'fpX', 0, 100, 1, 50, '%', { forImage: true }),
          mkRangeControl('Tâm ảnh dọc (Y)', 'fpY', 0, 100, 1, 50, '%', { forImage: true }),
          mkRangeControl('Độ sáng', 'fltB', 70, 130, 2, 100, '%', { forImage: true }),
          mkRangeControl('Độ tương phản', 'fltC', 70, 130, 2, 100, '%', { forImage: true }),
          mkRangeControl('Độ bão hòa màu', 'fltS', 60, 140, 2, 100, '%', { forImage: true })
        );

        // Corner badge override
        const bdgGrid = mk('div', null, 'tt-ve-grid-2');
        const lBdgT = mk('label', 'Nhãn góc ảnh');
        const iBdgT = mk('input');
        iBdgT.type = 'text';
        iBdgT.maxLength = 28;
        iBdgT.placeholder = 'VD: HOT / VÉ QR';
        iBdgT.value = imgOv.badgeTxt || '';
        iBdgT.oninput = () => mutateProp('badgeTxt', iBdgT.value.trim() || undefined, { immediateCommit: false, forImage: true });
        lBdgT.append(iBdgT);

        const lBdgC = mk('label', 'Màu nền nhãn góc');
        const iBdgC = mk('input');
        iBdgC.type = 'color';
        iBdgC.value = /^#[0-9a-f]{6}$/i.test(imgOv.badgeCol || '') ? imgOv.badgeCol : '#133C31';
        iBdgC.oninput = () => mutateProp('badgeCol', iBdgC.value, { immediateCommit: false, forImage: true });
        lBdgC.append(iBdgC);
        bdgGrid.append(lBdgT, lBdgC);
        pane.append(bdgGrid);
      }
    }

    // ==================== TAB 4: HIỆU ỨNG ====================
    if (activeTab === 'motion') {
      const lIn = mk('label', 'Hiệu ứng xuất hiện');
      const sIn = mk('select');
      for (const [v, l] of [
        ['none', 'Không (Hiện tức thì)'],
        ['fade-up', 'Trồi nhẹ từ dưới lên'],
        ['fade-down', 'Trượt nhẹ từ trên xuống'],
        ['zoom-soft', 'Phóng êm (Zoom Soft)'],
        ['slide-left', 'Lướt từ phải sang'],
        ['slide-right', 'Lướt từ trái sang'],
        ['clip-reveal', 'Mở màn (Clip Reveal)']
      ]) {
        const o = mk('option', l); o.value = v; sIn.append(o);
      }
      sIn.value = ov.in || 'none';
      sIn.onchange = () => mutateProp('in', sIn.value === 'none' ? undefined : sIn.value);
      lIn.append(sIn);

      const lLoop = mk('label', 'Chuyển động lặp thu hút chú ý');
      const sLoop = mk('select');
      for (const [v, l] of [
        ['none', 'Không lặp'],
        ['pulse-soft', 'Nhịp thở nhẹ (Pulse)'],
        ['shimmer-sheen', 'Ánh sáng lướt (Shimmer)'],
        ['float-y', 'Bồng bềnh nhẹ (Float)'],
        ['border-glow', 'Viền cam phát sáng nhịp']
      ]) {
        const o = mk('option', l); o.value = v; sLoop.append(o);
      }
      sLoop.value = ov.loop || 'none';
      sLoop.onchange = () => mutateProp('loop', sLoop.value === 'none' ? undefined : sLoop.value);
      lLoop.append(sLoop);

      const lHov = mk('label', 'Hiệu ứng khi rê chuột');
      const sHov = mk('select');
      for (const [v, l] of [
        ['none', 'Mặc định'],
        ['lift-up', 'Nhấc nổi lên (-3px)'],
        ['scale-102', 'Phóng nhẹ 103%'],
        ['img-zoom', 'Thu phóng khung ảnh'],
        ['brighten', 'Sáng bừng (+8%)']
      ]) {
        const o = mk('option', l); o.value = v; sHov.append(o);
      }
      sHov.value = ov.hov || 'none';
      sHov.onchange = () => mutateProp('hov', sHov.value === 'none' ? undefined : sHov.value);
      lHov.append(sHov);

      pane.append(
        lIn,
        mkRangeControl('Thời lượng xuất hiện', 'dur', 180, 1400, 40, 480, 'ms'),
        mkRangeControl('Độ trễ bắt đầu', 'dly', 0, 800, 40, 0, 'ms'),
        lLoop,
        lHov
      );
    }

    // ==================== TAB 5: LIÊN KẾT ====================
    if (activeTab === 'action') {
      const curAct = (ov.act && typeof ov.act === 'object') ? ov.act : { mode: 'keep_native', type: 'url', target: '', blank: true };
      const isOverride = curAct.mode === 'override';

      const modeRow = mk('div', null, 'tt-ve-seg-row');
      const bNative = btn('Giữ mặc định', () => {
        mutateProp('act', undefined, { statusMsg: 'Đã khôi phục hành động gốc khi bấm' });
        renderAll();
      }, `tt-ve-seg-btn${!isOverride ? ' active' : ''}`);
      bNative.setAttribute('data-act-mode', 'keep_native');

      const bOver = btn('Đổi hành động', () => {
        if (priceProtected) return;
        mutateProp('act', {
          mode: 'override',
          type: curAct.type || 'url',
          target: curAct.target || '',
          blank: curAct.blank !== false
        }, { statusMsg: 'Đã bật liên kết tùy chỉnh' });
        renderAll();
      }, `tt-ve-seg-btn${isOverride ? ' active' : ''}`);
      bOver.setAttribute('data-act-mode', 'override');
      bOver.disabled = priceProtected;

      modeRow.append(bNative, bOver);
      pane.append(modeRow);

      if (!isOverride) {
        pane.append(mk('p', 'Nút / thẻ sẽ thực hiện đúng chức năng gốc của cổng (VD: mở bảng giá vé 1:1 hoặc mở chi tiết KS). Chuyển sang "Đổi hành động" để dẫn tới bất kỳ trang hoặc sản phẩm nào.', 'p4note'));
      } else {
        pane.append(
          buildActionPickerControl({
            doc,
            actionType: curAct.type || 'url',
            target: curAct.target || '',
            blank: curAct.blank !== false,
            showBlank: true,
            allowEmpty: false,
            ctx,
            onChange: ({ actionType, target, blank }) => {
              mutateProp('act', {
                mode: 'override',
                type: actionType || 'url',
                target: target || '',
                blank: blank !== false
              }, { statusMsg: 'Đã cập nhật đích liên kết' });
            }
          })
        );
      }
    }

    bodyEl.append(pane);
  };

  renderAll();
  return {
    refresh: renderAll,
    getActiveTab: () => activeTab,
    getActiveRole: () => activeRole,
    getCurrentLayer: () => currentLayer
  };
}
