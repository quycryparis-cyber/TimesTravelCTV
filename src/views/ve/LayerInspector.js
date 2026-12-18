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
  isPriceProtectedElement,
  makeGroupKey,
  makeItemKey,
  cssEscapeIdent,
  resetElementStructuralOriginal
} from '../../utils/LayerOverrides.js';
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
  const explicit = el?.closest?.('[data-tt-scope]');
  if (explicit) {
    return { scope: explicit.getAttribute('data-tt-scope') || 'auto', host: explicit };
  }
  const landmark = el?.closest?.('#tt-benchmark-hub, #p4-detail, #p4-quote, #p4-filters, header, footer, main');
  if (!landmark) return { scope: 'auto', host: el?.ownerDocument?.body || null };
  const id = landmark.id || '';
  const tag = landmark.tagName?.toLowerCase() || '';
  let scope = 'auto';
  if (tag === 'header') scope = 'header';
  else if (tag === 'footer') scope = 'footer';
  else if (id === 'p4-detail') scope = 'hotel-detail';
  else if (id === 'p4-quote') scope = 'stay';
  else if (id === 'p4-filters') scope = 'catalog';
  else if (id === 'tt-benchmark-hub') scope = 'hub';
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
  ctx = {},
  computeWcagContrast,
  openCropModal = null,
  onArmFormatPainter = null,
  onOpenHotelQuickBadges = null,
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

  // Highlight selected DOM node cleanly
  doc.querySelectorAll('[data-tt-ve-selected]').forEach((n) => n.removeAttribute('data-tt-ve-selected'));
  layerInfo.el.setAttribute('data-tt-ve-selected', '1');

  const { scope, slot, entityId } = layerInfo;
  const priceProtected = isPriceProtectedElement(layerInfo.el);
  const groupKey = makeGroupKey(scope, slot);
  const itemKey = entityId ? makeItemKey(scope, slot, entityId) : '';
  const groupCount = countMatchingGroupElements(doc, scope, slot);

  // Default to item ('Chỉ mục này') when entityId exists per Decision A3!
  let targetKind = entityId ? 'item' : 'group';

  // Detect inner image if user selected a card/container that wraps a thumbnail <img>
  const targetImgEl = layerInfo.el.tagName === 'IMG'
    ? layerInfo.el
    : layerInfo.el.querySelector?.('img');

  const isImgTarget = layerInfo.el.tagName === 'IMG';
  let activeTab = initialTab || (isImgTarget ? 'media' : (layerInfo.kindLabel === 'Khung' ? 'box' : 'typo'));

  const knownHotels = ctx.getHotels?.() || [];
  const hotelMatch = entityId ? knownHotels.find((h) => h.id === entityId) : null;
  const isHotelEntity = Boolean(hotelMatch || scope === 'left-list');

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
      onCommitHistory?.(statusMsg || `Đã cập nhật ${layerInfo.kindLabel}`);
    } else {
      scrubCommitTimer = setTimeout(() => {
        onCommitHistory?.(statusMsg || `Đã tinh chỉnh ${layerInfo.kindLabel}`);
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
    for (const [hex, name] of QUICK_SWATCH_8) {
      const sb = mk('button', '', `tt-ve-color-dot${curVal.toUpperCase() === hex ? ' active' : ''}`);
      sb.type = 'button';
      sb.style.background = hex;
      sb.title = `${name} (${hex})`;
      sb.setAttribute('data-swatch-hex', hex);
      sb.onclick = () => {
        colorInp.value = hex;
        swRow.querySelectorAll('.tt-ve-color-dot').forEach((d) => d.classList.toggle('active', d === sb));
        mutateProp(propKey, hex, { immediateCommit: true });
        onColorChanged?.(hex);
      };
      swRow.append(sb);
    }

    const colorInp = mk('input', null, 'tt-ve-native-color');
    colorInp.type = 'color';
    colorInp.value = /^#[0-9a-f]{6}$/i.test(curVal) ? curVal : fallbackHex;
    colorInp.title = 'Chọn mã màu tùy ý';
    attachScrubPeek(colorInp);
    colorInp.oninput = () => {
      swRow.querySelectorAll('.tt-ve-color-dot').forEach((d) => d.classList.remove('active'));
      mutateProp(propKey, colorInp.value, { immediateCommit: false });
      onColorChanged?.(colorInp.value);
    };

    const clrBtn = btn('Bỏ', () => {
      swRow.querySelectorAll('.tt-ve-color-dot').forEach((d) => d.classList.remove('active'));
      mutateProp(propKey, undefined, { immediateCommit: true });
      onColorChanged?.('');
    }, 'tt-ve-mini-clear');

    swRow.append(colorInp, clrBtn);
    wrap.append(swRow);
    return wrap;
  };

  const renderAll = () => {
    bodyEl.replaceChildren();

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

    // 0b. Sửa nhanh 1 chạm (1-Click Quick Inline Edit Bar right at top of drawer — Mục 9 & Mục 12 Thẻ 8)
    if (!priceProtected) {
      const curOv = readEffectiveOv();
      const quickBox = mk('section', null, 'tt-ve-quick-1click');
      quickBox.setAttribute('data-ve-quick-bar', '1');
      const qHead = mk('div', null, 'tt-ve-q1c-head');
      qHead.append(
        mk('strong', 'Sửa nhanh 1 chạm'),
        mk('span', layerInfo.kindLabel, 'tt-ve-q1c-badge')
      );
      quickBox.append(qHead);

      if (!isImgTarget) {
        const origPlainQuick = layerInfo.el._ttOrig?.hasHtml
          ? (() => { const tmp = doc.createElement('div'); tmp.innerHTML = layerInfo.el._ttOrig.html; return tmp.textContent || ''; })()
          : (layerInfo.el.textContent || '');
        const qTxtWrap = mk('div', null, 'tt-ve-field-block');
        qTxtWrap.append(mk('span', 'Chữ', 'tt-ve-li-sublabel'));
        const qTxt = mk('input');
        qTxt.type = 'text';
        qTxt.setAttribute('data-quick-field', 'txt');
        qTxt.placeholder = 'Nhập chữ hiển thị...';
        qTxt.value = curOv.txt !== undefined ? String(curOv.txt) : origPlainQuick.trim();
        qTxt.oninput = () => {
          mutateProp('txt', qTxt.value, { immediateCommit: false, statusMsg: 'Đã sửa nhanh chữ' });
          const tabTxt = bodyEl.querySelector('[data-li-field="txt"]');
          if (tabTxt && tabTxt !== qTxt) tabTxt.value = qTxt.value;
        };
        qTxtWrap.append(qTxt);
        quickBox.append(qTxtWrap);
      }

      const qStyleRow = mk('div', null, 'tt-ve-q1c-style-row');
      // Quick Background color + 4 instant swatches
      const qBgCell = mk('div', null, 'tt-ve-q1c-cell');
      qBgCell.append(mk('span', 'Nền', 'tt-ve-li-sublabel'));
      const qBgCtrl = mk('div', null, 'tt-ve-q1c-inline');
      const qBgInp = mk('input', null, 'tt-ve-native-color');
      qBgInp.type = 'color';
      qBgInp.setAttribute('data-quick-field', 'bg');
      qBgInp.value = /^#[0-9a-f]{6}$/i.test(curOv.bg || '') ? curOv.bg : '#133C31';
      attachScrubPeek(qBgInp);
      qBgInp.oninput = () => mutateProp('bg', qBgInp.value, { immediateCommit: false, statusMsg: 'Đã đổi màu nền' });
      qBgCtrl.append(qBgInp);
      for (const hex of ['#133C31', '#A65E42', '#EA580C', '#FFFFFF']) {
        const dot = mk('button', '', `tt-ve-color-dot tt-ve-q1c-dot${String(curOv.bg || '').toUpperCase() === hex ? ' active' : ''}`);
        dot.type = 'button';
        dot.style.background = hex;
        dot.title = hex;
        dot.onclick = () => {
          qBgInp.value = hex;
          mutateProp('bg', hex, { immediateCommit: true, statusMsg: 'Đã đổi màu nền' });
          renderAll();
        };
        qBgCtrl.append(dot);
      }
      qBgCtrl.append(btn('×', () => {
        mutateProp('bg', undefined, { immediateCommit: true });
        renderAll();
      }, 'tt-ve-mini-clear'));
      qBgCell.append(qBgCtrl);
      qStyleRow.append(qBgCell);

      if (!isImgTarget) {
        const qColCell = mk('div', null, 'tt-ve-q1c-cell');
        qColCell.append(mk('span', 'Màu chữ', 'tt-ve-li-sublabel'));
        const qColCtrl = mk('div', null, 'tt-ve-q1c-inline');
        const qColInp = mk('input', null, 'tt-ve-native-color');
        qColInp.type = 'color';
        qColInp.setAttribute('data-quick-field', 'col');
        qColInp.value = /^#[0-9a-f]{6}$/i.test(curOv.col || '') ? curOv.col : '#0F172A';
        attachScrubPeek(qColInp);
        qColInp.oninput = () => mutateProp('col', qColInp.value, { immediateCommit: false, statusMsg: 'Đã đổi màu chữ' });
        qColCtrl.append(qColInp, btn('×', () => {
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
      quickBox.append(qStyleRow);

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
        qFile.onchange = () => {
          const f = qFile.files?.[0];
          qFile.value = '';
          if (!f) return;
          const runUp = async ({ cropRect = null, aspectRatio = 16 / 10 } = {}) => {
            const uploaded = await compressAndUploadMedia(f, {
              preset: isHotelEntity ? 'hotel' : 'block',
              cropRect,
              aspectRatio,
              getAdminToken: ctx.getAdminToken,
              webhookUrl: ctx.webhookUrl || '',
              firestore: ctx.firestore || null,
              allowTinyInlineFallback: true
            });
            applyQuickImg(uploaded.url);
          };
          if (typeof openCropModal === 'function') openCropModal(f, { defaultRatio: 16 / 10, onConfirm: runUp });
          else runUp().catch(() => {});
        };
        qImgInline.append(qImgInp, btn('Tải WebP', () => qFile.click(), 'action soft tt-ve-q1c-upbtn'), qFile);
        qImgRow.append(qImgInline);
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
      onArmFormatPainter?.(mergedStyle, layerInfo);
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
      let peers = [layerInfo.el];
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
      if (!isImgTarget) {
        const lTxt = mk('label', 'Nội dung chữ hiển thị');
        const iTxt = mk('input');
        iTxt.type = 'text';
        iTxt.setAttribute('data-li-field', 'txt');
        const origPlain = layerInfo.el._ttOrig?.hasHtml
          ? (() => { const tmp = doc.createElement('div'); tmp.innerHTML = layerInfo.el._ttOrig.html; return tmp.textContent || ''; })()
          : (layerInfo.el.textContent || '');
        iTxt.value = ov.txt !== undefined ? String(ov.txt) : origPlain.trim();
        if (priceProtected) {
          iTxt.disabled = true;
          iTxt.title = 'Ô giá đồng bộ từ Google Sheet 1 được khóa bảo vệ';
        } else {
          iTxt.oninput = () => {
            mutateProp('txt', iTxt.value, { immediateCommit: false, statusMsg: 'Đã sửa nội dung chữ' });
            const qTxt = bodyEl.querySelector('[data-quick-field="txt"]');
            if (qTxt && qTxt !== iTxt) qTxt.value = iTxt.value;
          };
        }
        lTxt.append(iTxt);
        pane.append(lTxt);
      }

      // Font family
      const lFf = mk('label', 'Kiểu phông chữ');
      const sFf = mk('select');
      for (const [k, lbl] of [
        ['default', 'Mặc định hệ thống'],
        ['sans', 'Hiện đại (Be Vietnam Pro)'],
        ['serif', 'Sang trọng (Playfair Serif)'],
        ['display', 'Tiêu đề Display'],
        ['rounded', 'Bo tròn thân thiện'],
        ['mono', 'Số thẳng hàng (Mono)']
      ]) {
        const o = mk('option', lbl); o.value = k; sFf.append(o);
      }
      sFf.value = ov.ff && FONT_FAMILY_TOKENS[ov.ff] ? ov.ff : 'default';
      sFf.onchange = () => mutateProp('ff', sFf.value === 'default' ? undefined : sFf.value);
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
      const wcagBadge = mk('div', '', 'tt-ve-wcag-badge ok');
      const refreshWcag = (fgHex) => {
        if (typeof computeWcagContrast !== 'function') return;
        const bgHex = /^#[0-9a-f]{6}$/i.test(ov.bg || '') ? ov.bg : '#FFFFFF';
        const fg = /^#[0-9a-f]{6}$/i.test(fgHex || ov.col || '') ? (fgHex || ov.col) : '#0F172A';
        const res = computeWcagContrast(bgHex, fg);
        wcagBadge.textContent = `Tương phản: ${res.label}`;
        wcagBadge.className = `tt-ve-wcag-badge ${res.passAA ? 'ok' : 'warn'}`;
      };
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
      pane.append(mkSwatchColorControl('Màu nền (1 chạm)', 'bg', '#133C31'));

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
      pane.append(gradWrap);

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

      // Border Radius + Quick Presets (Vuông / Bo nhẹ / Viên thuốc)
      const radPresetRow = mk('div', null, 'tt-ve-seg-row');
      for (const [rv, rLbl] of [[0, 'Vuông'], [10, 'Bo nhẹ'], [999, 'Viên thuốc']]) {
        const rb = btn(rLbl, () => {
          mutateProp('rad', rv);
          renderAll();
        }, `tt-ve-seg-btn${Number(ov.rad) === rv ? ' active' : ''}`);
        radPresetRow.append(rb);
      }
      pane.append(
        radPresetRow,
        mkRangeControl('Độ bo góc tùy chỉnh', 'rad', 0, 48, 1, 10, 'px')
      );

      // Border width, style, color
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

      pane.append(
        mkRangeControl('Độ dày viền', 'bdW', 0, 6, 1, 1, 'px'),
        bdGrid,
        mkSwatchColorControl('Màu viền', 'bdCol', '#CBD5E1')
      );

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
              allowTinyInlineFallback: true
            });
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
    getActiveTab: () => activeTab
  };
}
