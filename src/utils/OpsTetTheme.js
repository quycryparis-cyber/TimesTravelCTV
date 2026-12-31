/**
 * Times Travel CTV v6.11.77 (Thẻ 36 — Wave 0 Pure ES Module: M24 Tết Đinh Mùi 2027)
 * Zero-Leak GPU-Only Tết Theme Controller strictly scoped to `#tt-ops-root.tt-tet-2027`.
 * - ZERO impact on CTV Portal (`index.html`, `catalog.html`, `assets/portal.*`, `Ctv*`)
 * - Pure SVG + CSS `@keyframes` GPU animations (`pointer-events: none; z-index: 0`, 0 `<canvas>` loop)
 * - Auto-pauses on `prefers-reduced-motion: reduce` and `document.hidden`
 * - LocalStorage persistence for pause/enable toggles + runtime kill-switch support
 */

export const OPS_TET_ROOT_ID = 'tt-ops-root';
export const OPS_TET_THEME_CLASS = 'tt-tet-2027';
export const OPS_TET_PAUSED_CLASS = 'tt-tet-paused';
export const OPS_TET_GREETING_TEXT = 'Chào Xuân Đinh Mùi 2027';

const LS_KEY_PAUSED = 'tt_ops_tet_2027_paused';
const LS_KEY_ENABLED = 'tt_ops_tet_2027_enabled';

const internalState = {
  rootEl: null,
  configEnabled: true,
  userEnabled: true,
  userPaused: false,
  reducedMotion: false,
  documentHidden: false,
  initialized: false,
  cleanupFns: []
};

function safeReadStorage(key) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage.getItem(key);
    }
  } catch {
    // Ignore Safari Private / restricted storage errors
  }
  return null;
}

function safeWriteStorage(key, val) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      globalThis.localStorage.setItem(key, String(val));
    }
  } catch {
    // Ignore Safari Private / restricted storage errors
  }
}

function detectPrefersReducedMotion() {
  try {
    if (typeof globalThis !== 'undefined' && typeof globalThis.matchMedia === 'function') {
      return Boolean(globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
  } catch {
    // Ignore non-browser environments
  }
  return false;
}

function detectDocumentHidden() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.document) {
      return Boolean(globalThis.document.hidden);
    }
  } catch {
    // Ignore non-browser environments
  }
  return false;
}

function isValidOpsRoot(el, allowCustomRoot = false) {
  if (!el || typeof el !== 'object' || !el.classList) return false;
  if (allowCustomRoot === true) return true;
  return String(el.id || '') === OPS_TET_ROOT_ID;
}

function loadPersistedPreferences() {
  const savedPaused = safeReadStorage(LS_KEY_PAUSED);
  if (savedPaused === '1' || savedPaused === 'true') internalState.userPaused = true;
  else if (savedPaused === '0' || savedPaused === 'false') internalState.userPaused = false;

  const savedEnabled = safeReadStorage(LS_KEY_ENABLED);
  if (savedEnabled === '0' || savedEnabled === 'false') internalState.userEnabled = false;
  else if (savedEnabled === '1' || savedEnabled === 'true') internalState.userEnabled = true;
}

/**
 * Returns a clean snapshot of the Tết 2027 theme state.
 */
export function getOpsTetState() {
  const enabled = Boolean(internalState.configEnabled && internalState.userEnabled);
  const paused = Boolean(
    internalState.userPaused
    || internalState.reducedMotion
    || internalState.documentHidden
    || !enabled
  );
  return {
    initialized: internalState.initialized,
    enabled,
    configEnabled: internalState.configEnabled,
    userEnabled: internalState.userEnabled,
    paused,
    userPaused: internalState.userPaused,
    reducedMotion: internalState.reducedMotion,
    documentHidden: internalState.documentHidden,
    themeClass: OPS_TET_THEME_CLASS,
    pausedClass: OPS_TET_PAUSED_CLASS,
    greetingText: OPS_TET_GREETING_TEXT
  };
}

/**
 * Delicate golden apricot blossom branch (`cành mai` thanh mảnh) SVG for the left/right header corners.
 * Pure vector markup, zero external assets, `pointer-events: none`.
 */
export function buildTetCornerBlossomSvg(side = 'left') {
  const isRight = String(side || '').toLowerCase() === 'right';
  const transformAttr = isRight ? ' transform="translate(120 0) scale(-1 1)"' : '';
  return [
    `<svg class="tt-tet-corner-blossom tt-tet-corner-blossom--${isRight ? 'right' : 'left'}"`,
    ' viewBox="0 0 120 64" width="120" height="64" fill="none" aria-hidden="true"',
    ' style="pointer-events:none;">',
    `<g${transformAttr}>`,
    '<path d="M2 6 C26 10, 48 18, 76 28 C90 33, 102 36, 114 34" stroke="#E8C26A" stroke-width="1.6" stroke-linecap="round" opacity="0.88"/>',
    '<path d="M32 14 C40 24, 46 34, 52 46" stroke="#E8C26A" stroke-width="1.15" stroke-linecap="round" opacity="0.78"/>',
    '<path d="M62 24 C70 16, 78 12, 90 10" stroke="#E8C26A" stroke-width="1.05" stroke-linecap="round" opacity="0.75"/>',
    // Flower 1
    '<g transform="translate(44 18)">',
    '<circle cx="0" cy="-5" r="3.4" fill="#FFD966" opacity="0.95"/>',
    '<circle cx="4.8" cy="-1.5" r="3.4" fill="#FFE699" opacity="0.95"/>',
    '<circle cx="3" cy="4.2" r="3.4" fill="#FFD966" opacity="0.95"/>',
    '<circle cx="-3" cy="4.2" r="3.4" fill="#FFE699" opacity="0.95"/>',
    '<circle cx="-4.8" cy="-1.5" r="3.4" fill="#FFD966" opacity="0.95"/>',
    '<circle cx="0" cy="0" r="1.9" fill="#B85C00"/>',
    '</g>',
    // Flower 2
    '<g transform="translate(86 12) scale(0.78)">',
    '<circle cx="0" cy="-5" r="3.2" fill="#FFE082" opacity="0.92"/>',
    '<circle cx="4.6" cy="-1.4" r="3.2" fill="#FFF0B3" opacity="0.92"/>',
    '<circle cx="2.9" cy="4" r="3.2" fill="#FFE082" opacity="0.92"/>',
    '<circle cx="-2.9" cy="4" r="3.2" fill="#FFF0B3" opacity="0.92"/>',
    '<circle cx="-4.6" cy="-1.4" r="3.2" fill="#FFE082" opacity="0.92"/>',
    '<circle cx="0" cy="0" r="1.8" fill="#B85C00"/>',
    '</g>',
    // Flower 3
    '<g transform="translate(52 44) scale(0.72)">',
    '<circle cx="0" cy="-5" r="3.2" fill="#FFD966" opacity="0.88"/>',
    '<circle cx="4.6" cy="-1.4" r="3.2" fill="#FFE699" opacity="0.88"/>',
    '<circle cx="2.9" cy="4" r="3.2" fill="#FFD966" opacity="0.88"/>',
    '<circle cx="-2.9" cy="4" r="3.2" fill="#FFE699" opacity="0.88"/>',
    '<circle cx="-4.6" cy="-1.4" r="3.2" fill="#FFD966" opacity="0.88"/>',
    '<circle cx="0" cy="0" r="1.7" fill="#B85C00"/>',
    '</g>',
    // Buds
    '<circle cx="104" cy="34" r="2.2" fill="#FFE082" opacity="0.85"/>',
    '<circle cx="72" cy="28" r="2" fill="#FFD966" opacity="0.8"/>',
    '<circle cx="22" cy="12" r="2.1" fill="#FFE699" opacity="0.82"/>',
    '</g>',
    '</svg>'
  ].join('');
}

/**
 * Pure SVG subtle champagne-gold starburst fireworks backdrop driven exclusively by CSS `@keyframes`
 * on the GPU compositor (`pointer-events: none; z-index: 0`, 0 `<canvas>`, 0 JS animation loop).
 */
export function buildTetFireworksSvg() {
  const makeBurst = (cls, cx, cy, r) => {
    const rays = [];
    for (let i = 0; i < 12; i += 1) {
      const deg = i * 30;
      const rad = (deg * Math.PI) / 180;
      const x1 = (cx + Math.cos(rad) * (r * 0.28)).toFixed(1);
      const y1 = (cy + Math.sin(rad) * (r * 0.28)).toFixed(1);
      const x2 = (cx + Math.cos(rad) * r).toFixed(1);
      const y2 = (cy + Math.sin(rad) * r).toFixed(1);
      rays.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#D4AF37" stroke-width="1.35" stroke-linecap="round"/>`);
      rays.push(`<circle cx="${x2}" cy="${y2}" r="1.4" fill="#E8C26A"/>`);
    }
    return `<g class="tt-tet-fw-burst ${cls}" style="transform-origin:${cx}px ${cy}px;">${rays.join('')}<circle cx="${cx}" cy="${cy}" r="2.2" fill="#F2D27A"/></g>`;
  };

  return [
    '<svg class="tt-tet-fireworks-svg" viewBox="0 0 1200 720" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true"',
    ' style="pointer-events:none;z-index:0;">',
    makeBurst('tt-tet-fw-burst--1', 150, 140, 44),
    makeBurst('tt-tet-fw-burst--2', 1040, 120, 48),
    makeBurst('tt-tet-fw-burst--3', 980, 520, 38),
    makeBurst('tt-tet-fw-burst--4', 210, 560, 34),
    '</svg>'
  ].join('');
}

function applyClassesAndDom(rootEl) {
  if (!rootEl || !rootEl.classList) return;
  const st = getOpsTetState();
  rootEl.classList.toggle(OPS_TET_THEME_CLASS, st.enabled);
  rootEl.classList.toggle(OPS_TET_PAUSED_CLASS, st.paused);
  if (rootEl.dataset) {
    rootEl.dataset.tetThemeEnabled = st.enabled ? '1' : '0';
    rootEl.dataset.tetThemePaused = st.paused ? '1' : '0';
  }

  // Ensure GPU fireworks backdrop exists once inside `#tt-ops-root` (never on document.body)
  if (typeof rootEl.querySelector === 'function' && rootEl.ownerDocument) {
    let fwLayer = rootEl.querySelector('[data-tet-layer="fireworks"]');
    if (st.enabled && !fwLayer) {
      fwLayer = rootEl.ownerDocument.createElement('div');
      fwLayer.setAttribute('data-tet-layer', 'fireworks');
      fwLayer.setAttribute('aria-hidden', 'true');
      fwLayer.className = 'tt-tet-fireworks-layer';
      fwLayer.style.pointerEvents = 'none';
      fwLayer.style.zIndex = '0';
      fwLayer.innerHTML = buildTetFireworksSvg();
      if (rootEl.firstChild) rootEl.insertBefore(fwLayer, rootEl.firstChild);
      else rootEl.appendChild(fwLayer);
    } else if (fwLayer) {
      fwLayer.style.display = st.enabled ? '' : 'none';
    }
  }

  // Sync any mounted greeting slots
  if (typeof rootEl.querySelectorAll === 'function') {
    const slots = rootEl.querySelectorAll('[data-tet-greeting-slot]');
    for (const slot of slots) {
      const pauseBtn = slot.querySelector?.('[data-tet-action="toggle-pause"]');
      if (pauseBtn) {
        pauseBtn.textContent = st.paused ? 'Bật hiệu ứng' : 'Tạm dừng hiệu ứng';
        pauseBtn.setAttribute('aria-pressed', st.paused ? 'true' : 'false');
      }
      const badge = slot.querySelector?.('[data-tet-greeting-badge]');
      if (badge) {
        badge.style.display = st.enabled ? '' : 'none';
      }
    }
  }
}

/**
 * Toggles animation pause state (persisted to localStorage) and immediately updates `#tt-ops-root.tt-tet-paused`.
 */
export function toggleTetAnimationPaused(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !internalState.userPaused;
  internalState.userPaused = next;
  safeWriteStorage(LS_KEY_PAUSED, next ? '1' : '0');
  if (internalState.rootEl) applyClassesAndDom(internalState.rootEl);
  return getOpsTetState();
}

/**
 * Toggles Tết 2027 theme enabled state (persisted to localStorage) and immediately updates `#tt-ops-root.tt-tet-2027`.
 */
export function toggleTetThemeEnabled(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !internalState.userEnabled;
  internalState.userEnabled = next;
  safeWriteStorage(LS_KEY_ENABLED, next ? '1' : '0');
  if (internalState.rootEl) applyClassesAndDom(internalState.rootEl);
  return getOpsTetState();
}

/**
 * Mounts the compact inline `"Chào Xuân Đinh Mùi 2027"` greeting inside `[data-tet-greeting-slot]`
 * on the `Danh sách đơn` title row (NEVER in the header, NEVER adding a new row).
 */
export function mountTetGreetingSlot(slotEl, options = {}) {
  if (!slotEl || typeof slotEl !== 'object') {
    return { mounted: false, destroy: () => {}, update: () => getOpsTetState() };
  }
  const doc = slotEl.ownerDocument || (typeof globalThis !== 'undefined' ? globalThis.document : null);
  if (!doc) {
    return { mounted: false, destroy: () => {}, update: () => getOpsTetState() };
  }

  const opts = options && typeof options === 'object' ? options : {};
  const st = getOpsTetState();
  const includePauseButton = opts.includePauseButton === true;

  // Idempotent clean mount
  slotEl.innerHTML = '';
  const wrap = doc.createElement('span');
  wrap.className = 'tt-tet-greeting-inline';
  wrap.setAttribute('data-tet-greeting-badge', '1');
  if (!st.enabled) wrap.style.display = 'none';

  const textSpan = doc.createElement('span');
  textSpan.className = 'tt-tet-greeting-text';
  textSpan.textContent = String(opts.text || OPS_TET_GREETING_TEXT);
  wrap.appendChild(textSpan);

  let btn = null;
  let onBtnClick = null;
  if (includePauseButton) {
    btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'tt-tet-pause-btn';
    btn.setAttribute('data-tet-action', 'toggle-pause');
    btn.setAttribute('aria-pressed', st.paused ? 'true' : 'false');
    btn.textContent = st.paused ? 'Bật hiệu ứng' : 'Tạm dừng hiệu ứng';
    onBtnClick = () => {
      toggleTetAnimationPaused();
    };
    btn.addEventListener('click', onBtnClick);
    wrap.appendChild(btn);
  }

  slotEl.appendChild(wrap);

  const update = () => {
    const cur = getOpsTetState();
    wrap.style.display = cur.enabled ? '' : 'none';
    if (btn) {
      btn.textContent = cur.paused ? 'Bật hiệu ứng' : 'Tạm dừng hiệu ứng';
      btn.setAttribute('aria-pressed', cur.paused ? 'true' : 'false');
    }
    return cur;
  };

  const destroy = () => {
    if (btn && onBtnClick) btn.removeEventListener('click', onBtnClick);
    slotEl.innerHTML = '';
  };

  return { mounted: true, update, destroy };
}

/**
 * Initializes the strictly scoped Tết Đinh Mùi 2027 theme on `#tt-ops-root`.
 * Refuses to touch `document.body` or CTV Portal elements unless `options.allowCustomRoot === true`.
 */
export function initOpsTetTheme(rootEl, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  // Tear down any previous listeners before re-initializing
  while (internalState.cleanupFns.length > 0) {
    const fn = internalState.cleanupFns.pop();
    try { fn(); } catch { /* noop */ }
  }

  if (!isValidOpsRoot(rootEl, opts.allowCustomRoot === true)) {
    return {
      ok: false,
      reason: 'INVALID_OPS_ROOT',
      getState: getOpsTetState,
      togglePaused: toggleTetAnimationPaused,
      toggleEnabled: toggleTetThemeEnabled,
      refresh: () => getOpsTetState(),
      destroy: () => {}
    };
  }

  loadPersistedPreferences();
  internalState.rootEl = rootEl;
  internalState.configEnabled = opts.enabled !== false;
  if (typeof opts.paused === 'boolean') internalState.userPaused = opts.paused;
  internalState.reducedMotion = detectPrefersReducedMotion();
  internalState.documentHidden = detectDocumentHidden();
  internalState.initialized = true;

  applyClassesAndDom(rootEl);

  // Auto-pause on tab hide / visibilitychange
  const doc = rootEl.ownerDocument || (typeof globalThis !== 'undefined' ? globalThis.document : null);
  if (doc && typeof doc.addEventListener === 'function') {
    const onVisibility = () => {
      internalState.documentHidden = Boolean(doc.hidden);
      applyClassesAndDom(rootEl);
    };
    doc.addEventListener('visibilitychange', onVisibility);
    internalState.cleanupFns.push(() => doc.removeEventListener('visibilitychange', onVisibility));
  }

  // Auto-pause on prefers-reduced-motion media query change
  try {
    if (typeof globalThis !== 'undefined' && typeof globalThis.matchMedia === 'function') {
      const mq = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
      const onMotionChange = (ev) => {
        internalState.reducedMotion = Boolean(ev?.matches);
        applyClassesAndDom(rootEl);
      };
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onMotionChange);
        internalState.cleanupFns.push(() => mq.removeEventListener('change', onMotionChange));
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onMotionChange);
        internalState.cleanupFns.push(() => mq.removeListener(onMotionChange));
      }
    }
  } catch {
    // Ignore non-browser environments
  }

  const destroy = () => {
    while (internalState.cleanupFns.length > 0) {
      const fn = internalState.cleanupFns.pop();
      try { fn(); } catch { /* noop */ }
    }
    if (rootEl && rootEl.classList) {
      rootEl.classList.remove(OPS_TET_THEME_CLASS, OPS_TET_PAUSED_CLASS);
    }
    const fwLayer = rootEl?.querySelector?.('[data-tet-layer="fireworks"]');
    if (fwLayer && fwLayer.parentNode) fwLayer.parentNode.removeChild(fwLayer);
    if (internalState.rootEl === rootEl) {
      internalState.rootEl = null;
      internalState.initialized = false;
    }
  };

  return {
    ok: true,
    getState: getOpsTetState,
    togglePaused: toggleTetAnimationPaused,
    toggleEnabled: toggleTetThemeEnabled,
    refresh: () => {
      applyClassesAndDom(rootEl);
      return getOpsTetState();
    },
    destroy
  };
}
