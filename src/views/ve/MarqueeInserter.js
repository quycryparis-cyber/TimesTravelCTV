/* TimesTravelCTV v6.5 | Marquee Draw-to-Insert & Touch Drop-Rail Controller
 * - Activates in MARQUEE_MODE ('Vẽ khung' tool) OR Alt + Left-Mouse Drag anywhere on the page.
 * - Draws dashed rectangle .tt-ve-marquee-rect (data-tt-ve-chrome="1").
 * - On release (>= 36x24 px): snaps to nearest visible [data-tt-anchor] (or [data-tt-zone]),
 *   quantizes widthPct (50 | 75 | 100) & aspect ratio ('21/9' | '16/9' | '4/3' | '1/1'),
 *   and opens ultra-compact 8-format floating picker .tt-ve-quick-pop.
 * - Also mounts Touch Drop-Rail (.tt-ve-drop-rail) + block toolbar + SortableJS on every [data-tt-anchor].
 */
import {
  DYNAMIC_ANCHORS,
  MEDIA_BLOCK_TEMPLATES,
  makeSlotAnchorKey,
  parseSlotAnchorKey
} from '../../utils/MediaZoneRuntime.js';
import { VISUAL_ZONES } from '../../utils/ZoneRenderer.js';
import { ensureStableLandmarkSlots, isPriceProtectedElement } from '../../utils/LayerOverrides.js';

const QUICK_MEDIA_META = Object.freeze({
  static_image: {
    short: 'Ảnh tĩnh',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>'
  },
  anim_image: {
    short: 'Ảnh GIF',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M8 10h-2v4h2v-1.5h-1"/><path d="M12 10v4"/><path d="M16 14v-4h2.5"/><path d="M16 12h2"/></svg>'
  },
  promo_banner: {
    short: 'Banner',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h6"/><path d="M6 13h10"/></svg>'
  },
  ambient_video: {
    short: 'Video nền',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3z"/></svg>'
  },
  embed_video: {
    short: 'YouTube/MP4',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><polygon points="10,8 16,12 10,16"/></svg>'
  },
  media_slider: {
    short: 'Slider ngang',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="12" height="16" rx="2"/><path d="M2 7v10"/><path d="M22 7v10"/></svg>'
  },
  infinite_marquee: {
    short: 'Băng chuyền',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="6" height="10" rx="1"/><rect x="10" y="7" width="6" height="10" rx="1"/><path d="M19 12h3"/><path d="m20 10 2 2-2 2"/></svg>'
  },
  video_slider_combo: {
    short: 'Video+Slider',
    svg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="10" rx="2"/><polygon points="10,6 15,8 10,10"/><rect x="3" y="15" width="8" height="6" rx="1"/><rect x="13" y="15" width="8" height="6" rx="1"/></svg>'
  }
});

export function quantizeMarqueeWidthPct(drawnWidth, containerWidth = 1000) {
  const cw = Math.max(200, Number(containerWidth) || 1000);
  const pct = (Math.max(1, Number(drawnWidth) || cw) / cw) * 100;
  if (pct <= 58) return 50;
  if (pct < 85) return 75;
  return 100;
}

export function snapMarqueeAspectRatio(width, height) {
  const w = Math.max(1, Number(width) || 16);
  const h = Math.max(1, Number(height) || 9);
  const ratio = w / h;
  const candidates = [
    ['21/9', 21 / 9],
    ['16/9', 16 / 9],
    ['4/3', 4 / 3],
    ['1/1', 1]
  ];
  let best = candidates[1][0];
  let bestDiff = Infinity;
  for (const [label, val] of candidates) {
    const diff = Math.abs(Math.log(ratio / val));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  return best;
}

function isElementVisibleForAnchor(el) {
  if (!el) return false;
  if (el.closest?.('[hidden], [data-tt-ve-chrome]')) return false;
  let cur = el;
  while (cur && cur.nodeType === 1) {
    if (cur.hidden) return false;
    cur = cur.parentElement;
  }
  return true;
}

export function findNearestInsertionHost(doc, centerX = 0, centerY = 0) {
  const collect = (selector, kind) => {
    const out = [];
    for (const node of doc.querySelectorAll(selector)) {
      if (!isElementVisibleForAnchor(node)) continue;
      const id = node.getAttribute(kind === 'anchor' ? 'data-tt-anchor' : 'data-tt-zone') || '';
      if (!id) continue;
      const rect = node.getBoundingClientRect?.() || { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
      const dy = centerY < rect.top ? (rect.top - centerY) : (centerY > rect.bottom ? (centerY - rect.bottom) : 0);
      const dx = centerX < rect.left ? (rect.left - centerX) : (centerX > rect.right ? (centerX - rect.right) : 0);
      const meta = kind === 'anchor'
        ? DYNAMIC_ANCHORS.find((a) => a.id === id)
        : VISUAL_ZONES.find((z) => z.id === id);
      out.push({
        kind,
        id,
        el: node,
        label: meta?.label || id,
        rect,
        score: dy * 10 + dx * 0.15,
        containerWidth: rect.width || node.parentElement?.getBoundingClientRect?.()?.width || 1000
      });
    }
    return out;
  };

  let candidates = collect('[data-tt-anchor]', 'anchor');
  if (!candidates.length) {
    candidates = collect('[data-tt-zone]', 'zone');
  }
  if (!candidates.length) return null;

  candidates.sort((a, b) => a.score - b.score);
  return candidates[0];
}

export function findNearestSlotDropTarget(doc, clientX = 0, clientY = 0) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  ensureStableLandmarkSlots(doc);
  const candidates = [];
  for (const node of doc.querySelectorAll('[data-tt-slot]')) {
    if (!isElementVisibleForAnchor(node)) continue;
    if (node.closest?.('.tt-mzb, .tt-zb, [data-tt-ve-chrome]')) continue;
    if (isPriceProtectedElement(node)) continue;
    const slot = node.getAttribute('data-tt-slot') || '';
    if (!slot) continue;
    const scopeEl = node.closest?.('[data-tt-scope]');
    const scope = scopeEl?.getAttribute('data-tt-scope') || 'global';
    const rect = node.getBoundingClientRect?.() || { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    const dy = clientY < rect.top ? (rect.top - clientY) : (clientY > rect.bottom ? (clientY - rect.bottom) : 0);
    const dx = clientX < rect.left ? (rect.left - clientX) : (clientX > rect.right ? (clientX - rect.right) : 0);
    const midY = (rect.top + rect.bottom) / 2;
    const position = clientY < midY ? 'before' : 'after';
    candidates.push({
      kind: 'anchor',
      scope,
      slot,
      position,
      id: makeSlotAnchorKey(scope, slot, position),
      el: node,
      rect,
      label: `${position === 'before' ? 'Trước' : 'Sau'} ${scope}:${slot}`,
      score: dy * 10 + dx * 0.2,
      containerWidth: rect.width || node.parentElement?.getBoundingClientRect?.()?.width || 1000
    });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.score - b.score);
  return candidates[0];
}

export function collectVisibleSlotOptions(doc = globalThis.document) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  ensureStableLandmarkSlots(doc);
  const seen = new Set();
  const out = [];
  for (const node of doc.querySelectorAll('[data-tt-slot]')) {
    if (!isElementVisibleForAnchor(node)) continue;
    if (node.closest?.('.tt-mzb, .tt-zb, [data-tt-ve-chrome]')) continue;
    if (isPriceProtectedElement(node)) continue;
    const slot = node.getAttribute('data-tt-slot') || '';
    if (!slot) continue;
    const scope = node.closest?.('[data-tt-scope]')?.getAttribute('data-tt-scope') || 'global';
    const pairKey = `${scope}::${slot}`;
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);
    out.push({ scope, slot, pairKey, label: `${scope} · ${slot}` });
  }
  return out;
}

export function mountMarqueeInserter({
  doc = globalThis.document,
  win = globalThis.window,
  isEnabled = () => false,
  isMarqueeMode = () => false,
  onInsertMediaBlock = null
} = {}) {
  let activeQuickPop = null;
  let activeRectEl = null;
  let activeDropLine = null;
  let slotPickSession = null;
  let drag = null;
  let suppressNextClickUntil = 0;

  const mk = (tag, txt, cls) => {
    const n = doc.createElement(tag);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };

  const closeQuickPop = () => {
    if (activeQuickPop) {
      activeQuickPop.remove();
      activeQuickPop = null;
    }
  };

  const removeMarqueeRect = () => {
    if (activeRectEl) {
      activeRectEl.remove();
      activeRectEl = null;
    }
  };

  const hideDropLine = () => {
    if (activeDropLine) {
      activeDropLine.remove();
      activeDropLine = null;
    }
  };

  const showDropLineForSlot = (target) => {
    if (!target || !target.rect) {
      hideDropLine();
      return;
    }
    if (!activeDropLine) {
      activeDropLine = mk('div', null, 'tt-ve-slot-drop-line');
      activeDropLine.setAttribute('data-tt-ve-chrome', '1');
      activeDropLine.append(mk('span', '', 'tt-ve-slot-drop-badge'));
      doc.body.appendChild(activeDropLine);
    }
    const yPos = target.position === 'before' ? target.rect.top : target.rect.bottom;
    activeDropLine.style.left = `${Math.max(6, Math.round(target.rect.left || 8))}px`;
    activeDropLine.style.top = `${Math.max(48, Math.round(yPos))}px`;
    activeDropLine.style.width = `${Math.max(120, Math.round(target.rect.width || 240))}px`;
    const b = activeDropLine.firstElementChild;
    if (b) b.textContent = `Chèn ${target.position === 'before' ? 'TRƯỚC' : 'SAU'}: ${target.scope}:${target.slot}`;
  };

  const cancelSlotPickMode = () => {
    if (!slotPickSession) return;
    const sess = slotPickSession;
    slotPickSession = null;
    hideDropLine();
    doc.body?.classList?.remove('tt-ve-slot-picking');
    sess.onCancel?.();
  };

  const startSlotPickMode = ({ onPicked = null, onCancel = null } = {}) => {
    cancelSlotPickMode();
    closeQuickPop();
    slotPickSession = { onPicked, onCancel, lastTarget: null };
    doc.body?.classList?.add('tt-ve-slot-picking');
  };

  const openQuickPop = ({
    x = 120,
    y = 120,
    hostKind = 'anchor',
    hostId = '',
    hostLabel = '',
    slotTarget = null,
    widthPct = 100,
    snappedRatio = '16/9'
  } = {}) => {
    closeQuickPop();
    const pop = mk('div', null, 'tt-ve-quick-pop');
    pop.setAttribute('data-tt-ve-chrome', '1');

    let activeSlotPos = slotTarget?.position || '';
    const resolveEffectiveHost = () => {
      if (slotTarget && (activeSlotPos === 'before' || activeSlotPos === 'after')) {
        return {
          hostKind: 'anchor',
          hostId: makeSlotAnchorKey(slotTarget.scope, slotTarget.slot, activeSlotPos),
          anchorSlot: { scope: slotTarget.scope, slot: slotTarget.slot, position: activeSlotPos }
        };
      }
      return { hostKind, hostId, anchorSlot: null };
    };

    const hd = mk('div', null, 'tt-ve-qp-head');
    const info = mk('span', `${hostLabel || hostId} · ${widthPct}% · ${String(snappedRatio).replace('/', ':')}`, 'tt-ve-qp-meta');
    const closeB = mk('button', '×', 'tt-ve-qp-close');
    closeB.type = 'button';
    closeB.setAttribute('aria-label', 'Đóng');
    closeB.onclick = (e) => { e.stopPropagation(); closeQuickPop(); };
    hd.append(info, closeB);

    let posRow = null;
    if (slotTarget && slotTarget.slot) {
      posRow = mk('div', null, 'tt-ve-qp-pos-row');
      const mkPosBtn = (posVal, lbl) => {
        const pb = mk('button', lbl, `tt-ve-qp-pos-btn${activeSlotPos === posVal ? ' active' : ''}`);
        pb.type = 'button';
        pb.setAttribute('data-ve-qp-pos', posVal || 'anchor');
        pb.onclick = (ev) => {
          ev.stopPropagation();
          activeSlotPos = posVal;
          posRow.querySelectorAll('.tt-ve-qp-pos-btn').forEach((n) => n.classList.toggle('active', n === pb));
          info.textContent = posVal
            ? `${posVal === 'before' ? 'Trước' : 'Sau'} ${slotTarget.scope}:${slotTarget.slot} · ${widthPct}%`
            : `${hostLabel || hostId} · ${widthPct}%`;
        };
        return pb;
      };
      posRow.append(
        mkPosBtn('before', 'Chèn trước'),
        mkPosBtn('after', 'Chèn sau'),
        mkPosBtn('', 'Khe vùng')
      );
    }

    const grid = mk('div', null, 'tt-ve-qp-grid');
    for (const tpl of MEDIA_BLOCK_TEMPLATES) {
      const meta = QUICK_MEDIA_META[tpl.type] || { short: tpl.name, svg: '' };
      const b = mk('button', null, 'tt-ve-quick-pop-btn');
      b.type = 'button';
      b.setAttribute('data-media-type', tpl.type);
      b.title = `${tpl.name}: ${tpl.desc}`;
      const ic = mk('span', null, 'tt-ve-qp-ico');
      ic.innerHTML = meta.svg;
      const lb = mk('span', meta.short, 'tt-ve-qp-lbl');
      b.append(ic, lb);
      b.onclick = (ev) => {
        ev.stopPropagation();
        closeQuickPop();
        const eff = resolveEffectiveHost();
        onInsertMediaBlock?.({
          type: tpl.type,
          hostKind: eff.hostKind,
          hostId: eff.hostId,
          anchorSlot: eff.anchorSlot,
          widthPct,
          aspectRatio: snappedRatio
        });
      };
      grid.append(b);
    }

    pop.append(hd);
    if (posRow) pop.append(posRow);
    pop.append(grid);
    doc.body.appendChild(pop);

    const vw = Math.max(320, Number(win?.innerWidth || 1280));
    const vh = Math.max(240, Number(win?.innerHeight || 800));
    const popW = 296;
    const popH = posRow ? 228 : 196;
    const left = Math.max(8, Math.min(vw - popW - 8, Math.round(x - popW / 2)));
    const top = Math.max(56, Math.min(vh - popH - 8, Math.round(y - 24)));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    activeQuickPop = pop;
    return pop;
  };

  const onPointerDown = (ev) => {
    if (!isEnabled()) return;
    if (ev.target?.closest?.('[data-tt-ve-chrome]')) {
      return;
    }
    if (slotPickSession) {
      ev.preventDefault();
      ev.stopPropagation();
      const target = findNearestSlotDropTarget(doc, ev.clientX, ev.clientY) || slotPickSession.lastTarget;
      const cb = slotPickSession.onPicked;
      slotPickSession = null;
      hideDropLine();
      doc.body?.classList?.remove('tt-ve-slot-picking');
      suppressNextClickUntil = Date.now() + 320;
      if (target) cb?.(target);
      return;
    }
    const triggered = isMarqueeMode() || Boolean(ev.altKey && (ev.button === 0 || ev.button === undefined));
    if (!triggered) {
      if (activeQuickPop) closeQuickPop();
      return;
    }
    if (ev.button !== undefined && ev.button !== 0) return;

    closeQuickPop();
    ev.preventDefault();
    ev.stopPropagation();

    drag = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      curX: ev.clientX,
      curY: ev.clientY
    };

    const rectEl = mk('div', null, 'tt-ve-marquee-rect tt-ve-marquee-box');
    rectEl.setAttribute('data-tt-ve-chrome', '1');
    const badge = mk('span', 'Kéo để vẽ khung Media', 'tt-ve-marquee-badge');
    rectEl.append(badge);
    rectEl.style.left = `${ev.clientX}px`;
    rectEl.style.top = `${ev.clientY}px`;
    rectEl.style.width = '0px';
    rectEl.style.height = '0px';
    doc.body.appendChild(rectEl);
    activeRectEl = rectEl;
  };

  const onPointerMove = (ev) => {
    if (slotPickSession && isEnabled()) {
      const target = findNearestSlotDropTarget(doc, ev.clientX, ev.clientY);
      slotPickSession.lastTarget = target;
      showDropLineForSlot(target);
      return;
    }
    if (!drag || !activeRectEl) return;
    drag.curX = ev.clientX;
    drag.curY = ev.clientY;
    const left = Math.min(drag.startX, drag.curX);
    const top = Math.min(drag.startY, drag.curY);
    const width = Math.abs(drag.curX - drag.startX);
    const height = Math.abs(drag.curY - drag.startY);
    activeRectEl.style.left = `${Math.round(left)}px`;
    activeRectEl.style.top = `${Math.round(top)}px`;
    activeRectEl.style.width = `${Math.round(width)}px`;
    activeRectEl.style.height = `${Math.round(height)}px`;

    if (width >= 36 && height >= 24) {
      const slotHit = findNearestSlotDropTarget(doc, left + width / 2, top + height / 2);
      const host = findNearestInsertionHost(doc, left + width / 2, top + height / 2);
      if (slotHit) showDropLineForSlot(slotHit);
      else hideDropLine();
      const wPct = quantizeMarqueeWidthPct(width, (slotHit || host)?.containerWidth || 1000);
      const rSnap = snapMarqueeAspectRatio(width, height);
      const badge = activeRectEl.firstElementChild;
      if (badge) {
        badge.textContent = `${slotHit?.label || host?.label || 'Khe gần nhất'} · ${wPct}% · ${rSnap.replace('/', ':')}`;
      }
    }
  };

  const finishDrag = (ev) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    const endX = Number.isFinite(ev?.clientX) ? ev.clientX : d.curX;
    const endY = Number.isFinite(ev?.clientY) ? ev.clientY : d.curY;
    const left = Math.min(d.startX, endX);
    const top = Math.min(d.startY, endY);
    const width = Math.abs(endX - d.startX);
    const height = Math.abs(endY - d.startY);

    removeMarqueeRect();
    hideDropLine();

    if (width >= 8 || height >= 8) {
      suppressNextClickUntil = Date.now() + 320;
    }

    if (width < 36 || height < 24) return;

    const cx = left + width / 2;
    const cy = top + height / 2;
    const host = findNearestInsertionHost(doc, cx, cy);
    const slotHit = findNearestSlotDropTarget(doc, cx, cy);
    if (!host && !slotHit) return;

    const refHost = host || slotHit;
    const widthPct = quantizeMarqueeWidthPct(width, refHost.containerWidth);
    const snappedRatio = snapMarqueeAspectRatio(width, height);

    openQuickPop({
      x: cx,
      y: cy,
      hostKind: refHost.kind,
      hostId: refHost.id,
      hostLabel: refHost.label,
      slotTarget: slotHit,
      widthPct,
      snappedRatio
    });
  };

  const onDocClickSwallow = (ev) => {
    if (Date.now() < suppressNextClickUntil && !ev.target?.closest?.('[data-tt-ve-chrome]')) {
      suppressNextClickUntil = 0;
      ev.preventDefault();
      ev.stopImmediatePropagation?.();
      ev.stopPropagation();
    }
  };

  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('pointermove', onPointerMove, true);
  doc.addEventListener('pointerup', finishDrag, true);
  doc.addEventListener('pointercancel', finishDrag, true);
  doc.addEventListener('click', onDocClickSwallow, true);

  return {
    openQuickPop,
    closeQuickPop,
    startSlotPickMode,
    cancelSlotPickMode,
    isSlotPicking: () => Boolean(slotPickSession),
    findNearestHost: (x = 400, y = 240) => findNearestInsertionHost(doc, x, y),
    destroy() {
      closeQuickPop();
      removeMarqueeRect();
      cancelSlotPickMode();
      hideDropLine();
      drag = null;
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('pointermove', onPointerMove, true);
      doc.removeEventListener('pointerup', finishDrag, true);
      doc.removeEventListener('pointercancel', finishDrag, true);
      doc.removeEventListener('click', onDocClickSwallow, true);
    }
  };
}

/**
 * Decorates all [data-tt-anchor] nodes with Touch Drop-Rail (.tt-ve-drop-rail) + per-block controls + SortableJS.
 */
export function decorateDynamicAnchors({
  doc = globalThis.document,
  workingDesign,
  selectedBlockId = '',
  SortableCtor = null,
  sortableInstances = [],
  onOpenQuickPopForAnchor = null,
  onEditMediaBlock = null,
  onPickSlotPosition = null,
  onCommitAnchorChange = null
} = {}) {
  const mk = (tag, txt, cls) => {
    const n = doc.createElement(tag);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };
  const btn = (lbl, fn, cls = '') => {
    const b = mk('button', lbl, cls);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };

  workingDesign.dynamicZones = (workingDesign.dynamicZones && typeof workingDesign.dynamicZones === 'object')
    ? workingDesign.dynamicZones
    : {};

  for (const anchorEl of doc.querySelectorAll('[data-tt-anchor]')) {
    const anchorId = anchorEl.getAttribute('data-tt-anchor');
    if (!anchorId) continue;
    anchorEl.classList.add('tt-dyn-anchor', 'is-editing');

    const meta = DYNAMIC_ANCHORS.find((a) => a.id === anchorId);
    const slotInfo = parseSlotAnchorKey(anchorId);
    const displayLabel = slotInfo
      ? `Vị trí ${slotInfo.position === 'before' ? 'TRƯỚC' : 'SAU'}: ${slotInfo.scope}:${slotInfo.slot}`
      : `Khe Media: ${meta?.label || anchorId}`;
    const rail = mk('div', null, 'tt-ve-drop-rail');
    rail.setAttribute('data-tt-ve-chrome', '1');

    const labelSpan = mk('span', displayLabel, 'tt-ve-drop-rail-lbl');
    const addBtn = btn('+ Chèn Ảnh / Video / Slider', (ev) => {
      ev.stopPropagation();
      const r = addBtn.getBoundingClientRect?.() || { left: 160, bottom: 140, width: 120 };
      onOpenQuickPopForAnchor?.({
        anchorId,
        label: displayLabel,
        x: (r.left || 140) + (r.width || 120) / 2,
        y: (r.bottom || 140) + 12
      });
    }, 'tt-ve-anchor-add-btn');

    rail.append(labelSpan, addBtn);
    anchorEl.prepend(rail);

    const blocks = Array.isArray(workingDesign.dynamicZones[anchorId]) ? workingDesign.dynamicZones[anchorId] : [];
    const blockNodes = [...anchorEl.querySelectorAll(':scope > .tt-mzb[data-tt-block-id]')];

    blockNodes.forEach((bNode, idx) => {
      const bid = bNode.getAttribute('data-tt-block-id');
      const blk = blocks.find((x) => x && x.id === bid);
      if (!blk) return;

      bNode.classList.toggle('tt-ve-selected', selectedBlockId === bid);
      const tb = mk('div', null, 'tt-ve-block-bar');
      tb.setAttribute('data-tt-ve-chrome', '1');
      const grip = mk('span', '⠿ Kéo', 'tt-ve-drag-handle');

      tb.append(
        grip,
        btn('Sửa', (e) => { e.stopPropagation(); onEditMediaBlock?.(anchorId, bid); }),
        ...(typeof onPickSlotPosition === 'function'
          ? [btn('Đặt vị trí', (e) => { e.stopPropagation(); onPickSlotPosition(anchorId, bid); })]
          : []),
        btn('↑', (e) => {
          e.stopPropagation();
          if (idx <= 0) return;
          [blocks[idx - 1], blocks[idx]] = [blocks[idx], blocks[idx - 1]];
          onCommitAnchorChange?.(anchorId, 'Đã đẩy khối Media lên trên');
        }),
        btn('↓', (e) => {
          e.stopPropagation();
          if (idx >= blocks.length - 1) return;
          [blocks[idx + 1], blocks[idx]] = [blocks[idx], blocks[idx + 1]];
          onCommitAnchorChange?.(anchorId, 'Đã đẩy khối Media xuống dưới');
        }),
        btn('Nhân bản', (e) => {
          e.stopPropagation();
          const copy = {
            ...structuredClone(blk),
            id: 'mzb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6)
          };
          blocks.splice(idx + 1, 0, copy);
          onCommitAnchorChange?.(anchorId, 'Đã nhân bản khối Media');
        }),
        btn(blk.hidden ? 'Hiện' : 'Ẩn', (e) => {
          e.stopPropagation();
          blk.hidden = !blk.hidden;
          onCommitAnchorChange?.(anchorId, blk.hidden ? 'Đã ẩn khối Media' : 'Đã hiện lại khối Media');
        }),
        btn('Xóa', (e) => {
          e.stopPropagation();
          workingDesign.dynamicZones[anchorId] = blocks.filter((x) => x.id !== bid);
          onCommitAnchorChange?.(anchorId, 'Đã xóa khối Media', bid);
        })
      );
      bNode.prepend(tb);
    });

    if (SortableCtor && blockNodes.length > 1) {
      try {
        const inst = SortableCtor.create(anchorEl, {
          draggable: '.tt-mzb',
          handle: '.tt-ve-drag-handle',
          animation: 150,
          ghostClass: 'tt-ve-sortable-ghost',
          onEnd: () => {
            const orderedIds = [...anchorEl.querySelectorAll(':scope > .tt-mzb[data-tt-block-id]')].map((n) => n.getAttribute('data-tt-block-id'));
            const mapById = new Map(blocks.map((b) => [b.id, b]));
            const reordered = orderedIds.map((id) => mapById.get(id)).filter(Boolean);
            if (reordered.length === blocks.length) {
              workingDesign.dynamicZones[anchorId] = reordered;
              onCommitAnchorChange?.(anchorId, 'Đã đổi thứ tự khối Media');
            }
          }
        });
        sortableInstances.push(inst);
      } catch (_) {}
    }
  }
}
