/**
 * Times Travel CTV v6.11.78 (Thẻ 36 — Rev 1: M24 Tết Đinh Mùi 2027)
 * Zero-Leak Tết Theme Controller strictly scoped to `#tt-ops-root.tt-tet-2027`.
 * - ZERO impact on CTV Portal (`index.html`, `catalog.html`, `assets/portal.*`, `Ctv*`)
 * - Dedicated centered serif ruby-red welcome banner (`\u2726 Chào Xuân Đinh Mùi 2027 \u2726`)
 * - Lightweight HTML5 `<canvas class="tt-tet-fireworks-canvas">` particle fireworks engine
 *   (`position: fixed; inset: 0; pointer-events: none; z-index: 45;`, max 2 concurrent bursts,
 *   viewport-relative 12%-88% X / 10%-48% Y so mobile 390x844 & desktop 1366x768 both burst cleanly)
 * - Auto-stops loop immediately on `paused`, `document.hidden`, `prefers-reduced-motion: reduce`, or `!enabled`
 * - LocalStorage persistence for pause/enable toggles + runtime kill-switch support
 */

export const OPS_TET_ROOT_ID = 'tt-ops-root';
export const OPS_TET_THEME_CLASS = 'tt-tet-2027';
export const OPS_TET_PAUSED_CLASS = 'tt-tet-paused';
export const OPS_TET_GREETING_TEXT = 'Chào Xuân Đinh Mùi 2027';
export const OPS_TET_STAR_CHAR = '\u2726';
export const OPS_TET_FIREWORK_PALETTE = Object.freeze([
  '#E8C26A',
  '#D4AF37',
  '#F3D58D',
  '#F59E0B',
  '#D97706',
  '#C81E3A',
  '#E11D48'
]);

const LS_KEY_PAUSED = 'tt_ops_tet_2027_paused';
const LS_KEY_ENABLED = 'tt_ops_tet_2027_enabled';
const MAX_CONCURRENT_BURSTS = 2;
const MIN_FRAME_MS = 32;

const internalState = {
  rootEl: null,
  configEnabled: true,
  userEnabled: true,
  userPaused: false,
  reducedMotion: false,
  documentHidden: false,
  initialized: false,
  fireworksEngine: null,
  cleanupFns: []
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
    fireworksActive: Boolean(internalState.fireworksEngine && internalState.fireworksEngine.isRunning()),
    themeClass: OPS_TET_THEME_CLASS,
    pausedClass: OPS_TET_PAUSED_CLASS,
    greetingText: OPS_TET_GREETING_TEXT
  };
}

/**
 * Centered ruby-serif welcome banner markup matching Founder's reference mockups
 * (ZERO background box, ZERO border, ZERO frame, ZERO pill).
 */
export function buildTetWelcomeBannerMarkup(text = OPS_TET_GREETING_TEXT) {
  const safeText = escapeHtml(String(text || OPS_TET_GREETING_TEXT));
  return `<span class="tt-tet-star" aria-hidden="true">${OPS_TET_STAR_CHAR}</span> <span class="tt-tet-welcome-title">${safeText}</span> <span class="tt-tet-star" aria-hidden="true">${OPS_TET_STAR_CHAR}</span>`;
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
 * Legacy SVG starburst markup kept exported for backwards compatibility with earlier modules/tests.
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

/**
 * Pure helper: creates a realistic radial firework burst with 18-26 champagne-gold / warm-amber / ruby-spark
 * particles at viewport-relative coordinates (12%-88% X, 10%-48% Y) so bursts are never cropped on mobile or desktop.
 */
export function createFireworkBurst(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const viewportWidth = Math.max(240, Number(opts.viewportWidth) || 1366);
  const viewportHeight = Math.max(240, Number(opts.viewportHeight) || 768);
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
  const palette = Array.isArray(opts.palette) && opts.palette.length > 0
    ? opts.palette
    : OPS_TET_FIREWORK_PALETTE;

  const x = Number.isFinite(Number(opts.x))
    ? Number(opts.x)
    : Number((viewportWidth * (0.12 + rng() * 0.76)).toFixed(2));
  const y = Number.isFinite(Number(opts.y))
    ? Number(opts.y)
    : Number((viewportHeight * (0.10 + rng() * 0.38)).toFixed(2));

  const rawCount = Number.isFinite(Number(opts.particleCount))
    ? Math.round(Number(opts.particleCount))
    : (18 + Math.floor(rng() * 9));
  const particleCount = Math.max(18, Math.min(26, rawCount));

  const minDim = Math.min(viewportWidth, viewportHeight);
  const baseSpeed = Math.max(54, Math.min(136, minDim * 0.16));
  const primaryColor = palette[Math.floor(rng() * palette.length) % palette.length];
  const secondaryColor = palette[Math.floor(rng() * palette.length) % palette.length];
  const particles = [];

  for (let i = 0; i < particleCount; i += 1) {
    const baseAngle = (Math.PI * 2 * i) / particleCount;
    const angleJitter = (rng() - 0.5) * 0.18;
    const angle = baseAngle + angleJitter;
    const speed = baseSpeed * (0.68 + rng() * 0.52);
    const maxLife = Number((1.15 + rng() * 0.6).toFixed(3));
    const color = i % 5 === 0
      ? secondaryColor
      : (i % 3 === 0 ? palette[i % palette.length] : primaryColor);

    particles.push({
      originX: x,
      originY: y,
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Number((Math.cos(angle) * speed).toFixed(3)),
      vy: Number((Math.sin(angle) * speed).toFixed(3)),
      alpha: 1,
      life: 0,
      maxLife,
      radius: Number((1.45 + rng() * 1.45).toFixed(2)),
      drag: 0.962,
      gravity: 58,
      color
    });
  }

  return {
    x,
    y,
    viewportWidth,
    viewportHeight,
    age: 0,
    alive: true,
    particles
  };
}

/**
 * Pure physics integrator: advances firework particles by `dtSec` seconds with radial drag,
 * downward gravity acceleration, trail tracking (`prevX`/`prevY`), and smooth fade to `alpha = 0`.
 */
export function stepFireworkParticles(particlesOrBurst, dtSec = 1 / 60) {
  const list = Array.isArray(particlesOrBurst)
    ? particlesOrBurst
    : (Array.isArray(particlesOrBurst?.particles) ? particlesOrBurst.particles : []);
  const dt = Math.max(0, Math.min(0.25, Number(dtSec) || 0));

  return list.map((p) => {
    const maxLife = Math.max(0.05, Number(p.maxLife) || 1.4);
    const curLife = Number(p.life) || 0;
    const curAlpha = Number(p.alpha);
    if (curLife >= maxLife || curAlpha <= 0) {
      return {
        ...p,
        prevX: p.x,
        prevY: p.y,
        life: maxLife,
        alpha: 0
      };
    }

    const drag = Number.isFinite(Number(p.drag)) ? Number(p.drag) : 0.962;
    const gravity = Number.isFinite(Number(p.gravity)) ? Number(p.gravity) : 58;
    const dragFactor = Math.pow(drag, dt * 60);
    const nextVx = (Number(p.vx) || 0) * dragFactor;
    const nextVy = (Number(p.vy) || 0) * dragFactor + gravity * dt;
    const nextX = (Number(p.x) || 0) + nextVx * dt;
    const nextY = (Number(p.y) || 0) + nextVy * dt;
    const nextLife = Math.min(maxLife, curLife + dt);
    const progress = Math.min(1, nextLife / maxLife);
    const nextAlpha = nextLife >= maxLife
      ? 0
      : Math.max(0, Number(((1 - progress) * (1 - progress * 0.25)).toFixed(4)));

    return {
      ...p,
      prevX: p.x,
      prevY: p.y,
      x: Number(nextX.toFixed(3)),
      y: Number(nextY.toFixed(3)),
      vx: Number(nextVx.toFixed(3)),
      vy: Number(nextVy.toFixed(3)),
      life: Number(nextLife.toFixed(4)),
      alpha: nextAlpha
    };
  });
}

function createFireworksCanvasEngine(canvas, win) {
  let running = false;
  let rafId = null;
  let lastFrameTs = 0;
  let nextSpawnTs = 0;
  let viewW = 1366;
  let viewH = 768;
  let bursts = [];

  const getNow = () => {
    try {
      if (win && win.performance && typeof win.performance.now === 'function') {
        return win.performance.now();
      }
      if (typeof globalThis !== 'undefined' && globalThis.performance && typeof globalThis.performance.now === 'function') {
        return globalThis.performance.now();
      }
    } catch {
      // Fallback to Date.now
    }
    return Date.now();
  };

  const getCtx2d = () => {
    try {
      if (canvas && typeof canvas.getContext === 'function') {
        return canvas.getContext('2d');
      }
    } catch {
      // Ignore non-canvas test environments (Happy-DOM / JSDOM)
    }
    return null;
  };

  const resize = () => {
    const w = Math.max(240, Number(win?.innerWidth || globalThis?.innerWidth) || 1366);
    const h = Math.max(240, Number(win?.innerHeight || globalThis?.innerHeight) || 768);
    const dpr = Math.min(2, Math.max(1, Number(win?.devicePixelRatio || globalThis?.devicePixelRatio) || 1));
    viewW = w;
    viewH = h;
    if (canvas) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = getCtx2d();
      if (ctx && typeof ctx.setTransform === 'function') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
  };

  const clearCanvas = () => {
    const ctx = getCtx2d();
    if (ctx && typeof ctx.clearRect === 'function') {
      ctx.clearRect(0, 0, viewW, viewH);
    }
  };

  const drawBursts = () => {
    const ctx = getCtx2d();
    if (!ctx) return;
    ctx.clearRect(0, 0, viewW, viewH);

    for (const burst of bursts) {
      if (burst.age < 0.22 && typeof ctx.arc === 'function') {
        const flashAlpha = Math.max(0, (1 - burst.age / 0.22) * 0.45);
        ctx.save();
        ctx.globalAlpha = flashAlpha;
        ctx.fillStyle = '#F7DF9C';
        ctx.beginPath();
        ctx.arc(burst.x, burst.y, 4 + burst.age * 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const p of burst.particles) {
        if (p.alpha <= 0.01) continue;
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.strokeStyle = p.color;
        ctx.fillStyle = p.color;
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1, p.radius * 0.8);
        ctx.beginPath();
        ctx.moveTo(p.prevX, p.prevY);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  };

  const scheduleNextFrame = () => {
    const rafFn = (win && typeof win.requestAnimationFrame === 'function')
      ? win.requestAnimationFrame.bind(win)
      : (typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame.bind(globalThis)
        : null);
    if (!rafFn) return;
    rafId = rafFn(tickFrame);
  };

  const cancelScheduledFrame = () => {
    if (rafId === null) return;
    const cafFn = (win && typeof win.cancelAnimationFrame === 'function')
      ? win.cancelAnimationFrame.bind(win)
      : (typeof globalThis !== 'undefined' && typeof globalThis.cancelAnimationFrame === 'function'
        ? globalThis.cancelAnimationFrame.bind(globalThis)
        : null);
    if (cafFn) {
      try { cafFn(rafId); } catch { /* noop */ }
    }
    rafId = null;
  };

  function tickFrame(ts) {
    if (!running) return;
    if (canvas && canvas.isConnected === false) {
      stop();
      return;
    }
    const now = Number.isFinite(Number(ts)) ? Number(ts) : getNow();
    const elapsedMs = lastFrameTs ? (now - lastFrameTs) : MIN_FRAME_MS;

    if (elapsedMs >= MIN_FRAME_MS) {
      const dtSec = Math.min(0.06, Math.max(0.016, elapsedMs / 1000));
      lastFrameTs = now;

      if (now >= nextSpawnTs && bursts.length < MAX_CONCURRENT_BURSTS) {
        bursts.push(createFireworkBurst({ viewportWidth: viewW, viewportHeight: viewH }));
        nextSpawnTs = now + 2100 + Math.random() * 1400;
      }

      const nextBursts = [];
      for (const burst of bursts) {
        burst.age += dtSec;
        burst.particles = stepFireworkParticles(burst.particles, dtSec);
        burst.alive = burst.particles.some((p) => p.alpha > 0);
        if (burst.alive) nextBursts.push(burst);
      }
      bursts = nextBursts;
      drawBursts();
    }

    if (running) scheduleNextFrame();
  }

  const start = () => {
    if (running) return;
    running = true;
    resize();
    const now = getNow();
    lastFrameTs = now;
    nextSpawnTs = now + 450;
    scheduleNextFrame();
  };

  const stop = () => {
    running = false;
    cancelScheduledFrame();
    bursts = [];
    clearCanvas();
  };

  const onResize = () => {
    if (running) resize();
  };

  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('resize', onResize);
    win.addEventListener('orientationchange', onResize);
  }

  const destroy = () => {
    stop();
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('resize', onResize);
      win.removeEventListener('orientationchange', onResize);
    }
  };

  return {
    start,
    stop,
    resize,
    destroy,
    isRunning: () => running,
    getActiveBurstCount: () => bursts.length
  };
}

function stopAndDestroyFireworksEngine() {
  if (internalState.fireworksEngine) {
    try { internalState.fireworksEngine.destroy(); } catch { /* noop */ }
    internalState.fireworksEngine = null;
  }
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

  // Ensure HTML5 canvas fireworks overlay exists once inside `#tt-ops-root` (never on document.body)
  if (typeof rootEl.querySelector === 'function' && rootEl.ownerDocument) {
    let fwLayer = rootEl.querySelector('[data-tet-layer="fireworks"]');
    if (st.enabled && !fwLayer) {
      fwLayer = rootEl.ownerDocument.createElement('div');
      fwLayer.setAttribute('data-tet-layer', 'fireworks');
      fwLayer.setAttribute('aria-hidden', 'true');
      fwLayer.className = 'tt-tet-fireworks-layer';
      fwLayer.style.position = 'fixed';
      fwLayer.style.inset = '0';
      fwLayer.style.width = '100%';
      fwLayer.style.height = '100%';
      fwLayer.style.pointerEvents = 'none';
      fwLayer.style.zIndex = '45';

      const canvas = rootEl.ownerDocument.createElement('canvas');
      canvas.className = 'tt-tet-fireworks-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.pointerEvents = 'none';
      fwLayer.appendChild(canvas);

      if (rootEl.firstChild) rootEl.insertBefore(fwLayer, rootEl.firstChild);
      else rootEl.appendChild(fwLayer);

      const win = rootEl.ownerDocument.defaultView || (typeof globalThis !== 'undefined' ? globalThis.window : null);
      stopAndDestroyFireworksEngine();
      internalState.fireworksEngine = createFireworksCanvasEngine(canvas, win);
    } else if (fwLayer) {
      fwLayer.style.display = st.enabled ? '' : 'none';
      if (st.enabled && !internalState.fireworksEngine) {
        const canvas = fwLayer.querySelector('canvas.tt-tet-fireworks-canvas');
        if (canvas) {
          const win = rootEl.ownerDocument.defaultView || (typeof globalThis !== 'undefined' ? globalThis.window : null);
          internalState.fireworksEngine = createFireworksCanvasEngine(canvas, win);
        }
      }
    }
  }

  if (internalState.fireworksEngine) {
    if (st.enabled && !st.paused) {
      internalState.fireworksEngine.start();
    } else {
      internalState.fireworksEngine.stop();
    }
  }

  // Sync any legacy greeting slots if explicitly mounted by callers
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
 * Toggles animation pause state (persisted to localStorage) and immediately updates `#tt-ops-root.tt-tet-paused`
 * + starts/stops the canvas fireworks loop.
 */
export function toggleTetAnimationPaused(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !internalState.userPaused;
  internalState.userPaused = next;
  safeWriteStorage(LS_KEY_PAUSED, next ? '1' : '0');
  if (internalState.rootEl) applyClassesAndDom(internalState.rootEl);
  return getOpsTetState();
}

/**
 * Toggles Tết 2027 theme enabled state (persisted to localStorage) and immediately updates `#tt-ops-root.tt-tet-2027`
 * + starts/stops the canvas fireworks loop.
 */
export function toggleTetThemeEnabled(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !internalState.userEnabled;
  internalState.userEnabled = next;
  safeWriteStorage(LS_KEY_ENABLED, next ? '1' : '0');
  if (internalState.rootEl) applyClassesAndDom(internalState.rootEl);
  return getOpsTetState();
}

/**
 * Legacy helper kept exported for backwards compatibility with existing callers/tests.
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

  // Tear down any previous listeners & canvas loop before re-initializing
  while (internalState.cleanupFns.length > 0) {
    const fn = internalState.cleanupFns.pop();
    try { fn(); } catch { /* noop */ }
  }
  stopAndDestroyFireworksEngine();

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
    stopAndDestroyFireworksEngine();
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
