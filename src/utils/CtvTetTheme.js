/**
 * Times Travel CTV — Tết Đinh Mùi 2027 Theme Controller (Section IV / M37.01–M37.04)
 * Strictly scoped to CTV Portal (`body.tt-ctv-tet-2027`) — ZERO touch on `#tt-ops-root`, KLV, or `catalog.html`.
 *
 * Activation & Live Default-ON (with Admin Kill-Switch & User Toggle):
 * - Default-ON on CTV Portal (`CTV_TET_LIVE_DEFAULT_ENABLED = true`) after Founder approval of `.89`.
 * - Explicitly disabled when URL query has `?tet_preview=0` / `?tet_preview=false`,
 *   OR admin kill-switch sets `config.ctvTet2027ThemeEnabled === false` (unless overridden by `?tet_preview=1`),
 *   OR user local override sets `localStorage['tt_ctv_tet_2027_enabled'] === '0'` / `'false'`.
 * - NEVER activates on KLV (`/KLV`, `data-entry="klv"`) or `catalog.html`.
 * - When disabled, `isCtvTetThemeActive()` returns `false` -> ZERO CSS classes, ZERO Tết slides,
 *   ZERO fireworks, and restores `#133C31` theme-color.
 * - Zero Unicode Emoji, Zero external CDN, Pure Vanilla ESM.
 */

export const CTV_TET_LIVE_DEFAULT_ENABLED = true;
export const CTV_TET_THEME_CLASS = 'tt-ctv-tet-2027';
export const CTV_TET_PAUSED_CLASS = 'tt-ctv-tet-paused';
export const CTV_TET_SLIDE_ID = 'ctv-tet-2027';
export const CTV_TET_CHANGE_EVENT = 'tt-ctv-tet-theme-change';
export const CTV_TET_LS_ENABLED = 'tt_ctv_tet_2027_enabled';
export const CTV_TET_LS_PAUSED = 'tt_ctv_tet_2027_paused';

export const CTV_TET_COPY = Object.freeze({
  eyebrow: 'CHÀO XUÂN ĐINH MÙI · 2027',
  headline: 'Du xuân rực rỡ',
  subheadline: 'Đón Tết như mơ'
});

export const CTV_TET_FIREWORK_PALETTE = Object.freeze([
  '#F7E09E',
  '#E8C26A',
  '#D4AF37',
  '#C99B3B',
  '#F3D27A',
  '#DFB654'
]);

export const CTV_TET_HERO_DESKTOP_URL = './assets/tet-2027-hero-desktop.webp?v=v6.11.91';
export const CTV_TET_HERO_MOBILE_URL = './assets/tet-2027-hero-mobile.webp?v=v6.11.91';

/**
 * Exact % (x, y) coordinates & staggered twinkle schedule of the 12 sparkling
 * diamond gems on the Year-of-the-Goat (Đinh Mùi 2027) desktop banner horns.
 * Extracted from `CTV-Tet-2027-Desktop-Kim-Cuong-Phao-Hoa-Tia-Dai.gif`
 * (1140x352, aligned 1:1 with `2340x722` Desktop PNG -> `1600x494` WebP).
 */
export const CTV_TET_DIAMOND_SPARKLES = Object.freeze([
  Object.freeze({ id: 'g1', x: 87.46, y: 16.19, size: 'lg', delay: 0.54, duration: 4.5, peakFrame: 9 }),
  Object.freeze({ id: 'g2', x: 87.46, y: 36.93, size: 'md', delay: 4.18, duration: 4.8, peakFrame: 70 }),
  Object.freeze({ id: 'g3', x: 85.70, y: 12.78, size: 'lg', delay: 2.52, duration: 4.5, peakFrame: 40 }),
  Object.freeze({ id: 'g4', x: 84.82, y: 22.16, size: 'md', delay: 1.14, duration: 4.4, peakFrame: 19 }),
  Object.freeze({ id: 'g5', x: 81.84, y: 18.75, size: 'sm', delay: 3.12, duration: 4.4, peakFrame: 50 }),
  Object.freeze({ id: 'g6', x: 84.56, y: 16.48, size: 'sm', delay: 1.28, duration: 4.7, peakFrame: 19 }),
  Object.freeze({ id: 'g7', x: 80.44, y: 21.31, size: 'sm', delay: 1.92, duration: 4.4, peakFrame: 30 }),
  Object.freeze({ id: 'g8', x: 87.37, y: 25.57, size: 'md', delay: 0.68, duration: 4.6, peakFrame: 9 }),
  Object.freeze({ id: 'g9', x: 81.93, y: 24.15, size: 'sm', delay: 1.74, duration: 4.5, peakFrame: 29 }),
  Object.freeze({ id: 'g10', x: 88.33, y: 32.67, size: 'sm', delay: 2.94, duration: 4.7, peakFrame: 49 }),
  Object.freeze({ id: 'g11', x: 86.32, y: 19.89, size: 'lg', delay: 2.34, duration: 4.6, peakFrame: 39 }),
  Object.freeze({ id: 'g12', x: 81.84, y: 13.07, size: 'sm', delay: 3.30, duration: 4.6, peakFrame: 51 })
]);

/**
 * Exact % (x, y) coordinates & staggered twinkle schedule of the 14 sparkling
 * diamond gems on the Year-of-the-Goat (Đinh Mùi 2027) mobile banner horns.
 * Extracted from `CTV-Tet-2027-Mobile-Kim-Cuong-Phao-Hoa-Tia-Dai.gif`
 * (820x502, aligned 1:1 with `1604x981` Mobile PNG -> `1080x661` WebP).
 */
export const CTV_TET_MOBILE_DIAMOND_SPARKLES = Object.freeze([
  Object.freeze({ id: 'm1', x: 80.00, y: 16.14, size: 'lg', delay: 2.40, duration: 4.5, peakFrame: 40 }),
  Object.freeze({ id: 'm2', x: 84.15, y: 20.32, size: 'md', delay: 1.74, duration: 4.5, peakFrame: 29 }),
  Object.freeze({ id: 'm3', x: 81.46, y: 19.32, size: 'sm', delay: 3.76, duration: 4.4, peakFrame: 61 }),
  Object.freeze({ id: 'm4', x: 78.54, y: 19.12, size: 'md', delay: 1.12, duration: 4.6, peakFrame: 19 }),
  Object.freeze({ id: 'm5', x: 74.27, y: 21.51, size: 'sm', delay: 3.24, duration: 4.5, peakFrame: 51 }),
  Object.freeze({ id: 'm6', x: 82.32, y: 25.30, size: 'md', delay: 0.48, duration: 4.4, peakFrame: 8 }),
  Object.freeze({ id: 'm7', x: 71.95, y: 23.51, size: 'sm', delay: 1.92, duration: 4.6, peakFrame: 30 }),
  Object.freeze({ id: 'm8', x: 80.61, y: 23.71, size: 'lg', delay: 3.60, duration: 4.8, peakFrame: 60 }),
  Object.freeze({ id: 'm9', x: 76.95, y: 24.30, size: 'sm', delay: 1.26, duration: 4.4, peakFrame: 19 }),
  Object.freeze({ id: 'm10', x: 75.12, y: 25.90, size: 'sm', delay: 4.20, duration: 4.6, peakFrame: 70 }),
  Object.freeze({ id: 'm11', x: 85.37, y: 29.88, size: 'md', delay: 2.94, duration: 4.7, peakFrame: 49 }),
  Object.freeze({ id: 'm12', x: 70.12, y: 22.71, size: 'sm', delay: 0.62, duration: 4.5, peakFrame: 9 }),
  Object.freeze({ id: 'm13', x: 73.54, y: 27.89, size: 'sm', delay: 3.08, duration: 4.4, peakFrame: 50 }),
  Object.freeze({ id: 'm14', x: 76.95, y: 20.92, size: 'lg', delay: 1.40, duration: 4.7, peakFrame: 19 })
]);

/**
 * Curated long golden firework burst origins inside the empty ruby sky regions
 * of the hero banner (clear of serif headline copy & left/right slider arrows).
 */
export const CTV_TET_BANNER_FIREWORKS = Object.freeze({
  desktop: Object.freeze([
    Object.freeze({ id: 'dfw1', cx: 155, cy: 62, radius: 46, rays: 14, delay: 0.2, duration: 3.9 }),
    Object.freeze({ id: 'dfw2', cx: 562, cy: 70, radius: 44, rays: 12, delay: 1.45, duration: 4.2 }),
    Object.freeze({ id: 'dfw3', cx: 142, cy: 232, radius: 40, rays: 12, delay: 2.65, duration: 4.0 })
  ]),
  mobile: Object.freeze([
    Object.freeze({ id: 'mfw1', cx: 108, cy: 106, radius: 74, rays: 14, delay: 0.25, duration: 3.9 }),
    Object.freeze({ id: 'mfw2', cx: 548, cy: 112, radius: 72, rays: 12, delay: 1.5, duration: 4.2 }),
    Object.freeze({ id: 'mfw3', cx: 152, cy: 462, radius: 70, rays: 12, delay: 2.7, duration: 4.0 })
  ])
});

const MAX_CONCURRENT_BURSTS = 2;
const MIN_FRAME_MS = 32;
const DEFAULT_PEAK_OPACITY_MIN = 0.42;
const DEFAULT_PEAK_OPACITY_MAX = 0.50;

const internalState = {
  doc: null,
  win: null,
  previewQuery: false,
  previewDisabled: false,
  configEnabled: CTV_TET_LIVE_DEFAULT_ENABLED,
  userEnabled: true,
  userPaused: false,
  reducedMotion: false,
  documentHidden: false,
  initialized: false,
  fireworksEngine: null,
  onChange: null,
  prevThemeColor: null,
  cleanupFns: []
};

function safeReadStorage(key, winRef = null) {
  try {
    const store = winRef?.localStorage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
    if (store) return store.getItem(key);
  } catch {
    // Ignore Safari Private / restricted storage errors
  }
  return null;
}

function safeWriteStorage(key, val, winRef = null) {
  try {
    const store = winRef?.localStorage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
    if (store) store.setItem(key, String(val));
  } catch {
    // Ignore Safari Private / restricted storage errors
  }
}

function resolveDoc(docOverride) {
  if (docOverride) return docOverride;
  if (internalState.doc) return internalState.doc;
  if (typeof globalThis !== 'undefined' && globalThis.document) return globalThis.document;
  return null;
}

function resolveWin(doc, winOverride) {
  if (winOverride) return winOverride;
  if (doc && doc.defaultView) return doc.defaultView;
  if (internalState.win) return internalState.win;
  if (typeof globalThis !== 'undefined' && globalThis.window) return globalThis.window;
  return typeof globalThis !== 'undefined' ? globalThis : null;
}

/**
 * Checks whether the URL search string activates Tết preview (`?tet_preview=1` / `true`).
 */
export function isTetPreviewQuery(searchStr) {
  try {
    let raw = searchStr;
    if (raw === undefined || raw === null) {
      raw = typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location.search : '';
    }
    const sp = new URLSearchParams(String(raw || ''));
    const val = String(sp.get('tet_preview') || '').trim().toLowerCase();
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

/**
 * Checks whether the URL search string explicitly disables Tết theme (`?tet_preview=0` / `false`).
 */
export function isTetPreviewDisabledQuery(searchStr) {
  try {
    let raw = searchStr;
    if (raw === undefined || raw === null) {
      raw = typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location.search : '';
    }
    const sp = new URLSearchParams(String(raw || ''));
    const val = String(sp.get('tet_preview') || '').trim().toLowerCase();
    return val === '0' || val === 'false';
  } catch {
    return false;
  }
}

/**
 * Guards against ever activating on KLV (`/KLV`, `data-entry="klv"`) or `catalog.html`.
 */
export function isCtvPortalPage(doc, loc) {
  const d = resolveDoc(doc);
  const locationObj = loc || d?.defaultView?.location || (typeof globalThis !== 'undefined' ? globalThis.location : null);
  const entry = String(d?.documentElement?.dataset?.entry || '').trim().toLowerCase();
  if (entry === 'klv') return false;
  const pathname = String(locationObj?.pathname || '');
  if (/^\/klv\/?$/i.test(pathname)) return false;
  if (/\/catalog\.html$/i.test(pathname) || /^catalog\.html$/i.test(pathname)) return false;
  return true;
}

function detectPrefersReducedMotion(win) {
  try {
    const target = win || (typeof globalThis !== 'undefined' ? globalThis : null);
    if (target && typeof target.matchMedia === 'function') {
      return Boolean(target.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
  } catch {
    // Ignore non-browser environments
  }
  return false;
}

function detectDocumentHidden(doc) {
  try {
    if (doc) return Boolean(doc.hidden);
  } catch {
    // Ignore
  }
  return false;
}

function loadPersistedPreferences(win) {
  const savedEnabled = safeReadStorage(CTV_TET_LS_ENABLED, win);
  if (savedEnabled === '0' || savedEnabled === 'false') internalState.userEnabled = false;
  else internalState.userEnabled = true;

  const savedPaused = safeReadStorage(CTV_TET_LS_PAUSED, win);
  if (savedPaused === '1' || savedPaused === 'true') internalState.userPaused = true;
  else if (savedPaused === '0' || savedPaused === 'false') internalState.userPaused = false;
}

/**
 * Pure & runtime-aware activation check.
 * Default-ON on CTV Portal (`CTV_TET_LIVE_DEFAULT_ENABLED = true`) unless `?tet_preview=0`/`false`,
 * explicit admin kill-switch `config.ctvTet2027ThemeEnabled === false` (without `?tet_preview=1`),
 * OR `tt_ctv_tet_2027_enabled === '0'`/`'false'`.
 */
export function isCtvTetThemeActive(overrideOpts) {
  if (overrideOpts && typeof overrideOpts === 'object') {
    const doc = overrideOpts.doc || null;
    const loc = overrideOpts.location || doc?.defaultView?.location || null;
    if (!isCtvPortalPage(doc, loc)) return false;
    const search = overrideOpts.search !== undefined
      ? overrideOpts.search
      : (loc?.search ?? '');
    if (isTetPreviewDisabledQuery(search)) return false;
    const preview = isTetPreviewQuery(search);
    const hasExplicitCfgFalse = (
      overrideOpts.config?.ctvTet2027ThemeEnabled === false
      || overrideOpts.ctvTet2027ThemeEnabled === false
    );
    const hasExplicitCfgTrue = (
      overrideOpts.config?.ctvTet2027ThemeEnabled === true
      || overrideOpts.ctvTet2027ThemeEnabled === true
    );
    const cfgEnabled = hasExplicitCfgFalse
      ? false
      : (hasExplicitCfgTrue ? true : CTV_TET_LIVE_DEFAULT_ENABLED);
    if (!preview && !cfgEnabled) return false;
    const localVal = overrideOpts.localOverride !== undefined
      ? String(overrideOpts.localOverride ?? '')
      : String(safeReadStorage(CTV_TET_LS_ENABLED, doc?.defaultView || null) ?? '');
    if (localVal === '0' || localVal === 'false') return false;
    return true;
  }

  if (!internalState.initialized) {
    // Safe fallback before initCtvTetTheme() runs: check portal guard, URL disable flag & Live default
    const doc = resolveDoc();
    const win = resolveWin(doc);
    if (!isCtvPortalPage(doc, win?.location)) return false;
    const search = win?.location?.search || '';
    if (isTetPreviewDisabledQuery(search)) return false;
    if (!CTV_TET_LIVE_DEFAULT_ENABLED && !isTetPreviewQuery(search)) return false;
    const saved = safeReadStorage(CTV_TET_LS_ENABLED, win);
    return saved !== '0' && saved !== 'false';
  }

  if (!isCtvPortalPage(internalState.doc, internalState.win?.location)) return false;
  if (internalState.previewDisabled) return false;
  const eligible = Boolean(internalState.previewQuery || internalState.configEnabled);
  if (!eligible) return false;
  return Boolean(internalState.userEnabled);
}

/**
 * Returns a clean snapshot of the CTV Tết 2027 theme state.
 */
export function getCtvTetState() {
  const eligible = Boolean(
    isCtvPortalPage(internalState.doc, internalState.win?.location)
    && !internalState.previewDisabled
    && (internalState.previewQuery || internalState.configEnabled)
  );
  const active = Boolean(eligible && internalState.userEnabled);
  const paused = Boolean(
    internalState.userPaused
    || internalState.reducedMotion
    || internalState.documentHidden
    || !active
  );
  return {
    initialized: internalState.initialized,
    eligible,
    active,
    previewQuery: internalState.previewQuery,
    previewDisabled: internalState.previewDisabled,
    configEnabled: internalState.configEnabled,
    userEnabled: internalState.userEnabled,
    paused,
    userPaused: internalState.userPaused,
    reducedMotion: internalState.reducedMotion,
    documentHidden: internalState.documentHidden,
    fireworksRunning: Boolean(internalState.fireworksEngine && internalState.fireworksEngine.isRunning()),
    themeClass: CTV_TET_THEME_CLASS,
    pausedClass: CTV_TET_PAUSED_CLASS
  };
}

/**
 * Inline golden 5-petal apricot blossom helper (pure SVG, zero external CDN).
 */
function svgBlossomFlower(cx, cy, scale = 1, rot = 0, prefix = 'ttCtvTet') {
  return [
    `<g transform="translate(${cx} ${cy}) rotate(${rot}) scale(${scale})">`,
    `<ellipse cx="0" cy="-7.2" rx="4.4" ry="5.6" fill="url(#${prefix}PetalGrad)"/>`,
    `<ellipse cx="6.8" cy="-2.2" rx="4.4" ry="5.6" transform="rotate(72 6.8 -2.2)" fill="url(#${prefix}PetalGrad2)"/>`,
    `<ellipse cx="4.2" cy="5.8" rx="4.4" ry="5.6" transform="rotate(144 4.2 5.8)" fill="url(#${prefix}PetalGrad)"/>`,
    `<ellipse cx="-4.2" cy="5.8" rx="4.4" ry="5.6" transform="rotate(216 -4.2 5.8)" fill="url(#${prefix}PetalGrad2)"/>`,
    `<ellipse cx="-6.8" cy="-2.2" rx="4.4" ry="5.6" transform="rotate(288 -6.8 -2.2)" fill="url(#${prefix}PetalGrad)"/>`,
    '<circle cx="0" cy="0" r="2.7" fill="#C46A08"/>',
    '<circle cx="0" cy="-2.2" r="0.85" fill="#FFF3B0"/>',
    '<circle cx="2.1" cy="-0.7" r="0.85" fill="#FFF3B0"/>',
    '<circle cx="1.3" cy="1.8" r="0.85" fill="#FFF3B0"/>',
    '<circle cx="-1.3" cy="1.8" r="0.85" fill="#FFF3B0"/>',
    '<circle cx="-2.1" cy="-0.7" r="0.85" fill="#FFF3B0"/>',
    '</g>'
  ].join('');
}

function svgSharedPetalDefs(prefix) {
  return [
    '<defs>',
    `<radialGradient id="${prefix}PetalGrad" cx="40%" cy="35%" r="65%">`,
    '<stop offset="0%" stop-color="#FFF5B8"/>',
    '<stop offset="55%" stop-color="#F8D247"/>',
    '<stop offset="100%" stop-color="#D79914"/>',
    '</radialGradient>',
    `<radialGradient id="${prefix}PetalGrad2" cx="45%" cy="35%" r="65%">`,
    '<stop offset="0%" stop-color="#FFF0A0"/>',
    '<stop offset="60%" stop-color="#F2C230"/>',
    '<stop offset="100%" stop-color="#C9880C"/>',
    '</radialGradient>',
    `<linearGradient id="${prefix}TwigGrad" x1="0%" y1="0%" x2="100%" y2="100%">`,
    '<stop offset="0%" stop-color="#6B4423"/>',
    '<stop offset="55%" stop-color="#9A6B2F"/>',
    '<stop offset="100%" stop-color="#D4A64A"/>',
    '</linearGradient>',
    '</defs>'
  ].join('');
}

/**
 * Header golden apricot blossom branch SVG (`cành mai vàng`) for Desktop 2-corner + Mobile right-only.
 * - `side="left"`: desktop-only outer-left corner branch (hidden on <= 768px via CSS!)
 * - `side="right"`: desktop outer-right corner branch (lush upward sweep)
 * - `side="mobile-right"`: mobile-only graceful diagonal branch tucked between logo and bell/Menu (`IMG_4810.jpg`)
 */
export function buildCtvHeaderBlossomSvg(side = 'right') {
  const s = String(side || 'right').toLowerCase();

  if (s === 'left') {
    const p = 'ttCtvTetLeft';
    const defs = svgSharedPetalDefs(p);
    return [
      '<svg class="tt-ctv-tet-blossom tt-ctv-tet-blossom--left" viewBox="0 0 180 72" width="180" height="72" fill="none" aria-hidden="true">',
      defs,
      `<path d="M-6 18 C22 24, 52 34, 86 44 C112 52, 134 54, 152 50" stroke="url(#${p}TwigGrad)" stroke-width="2.4" stroke-linecap="round"/>`,
      `<path d="M24 26 C38 40, 50 52, 62 64" stroke="url(#${p}TwigGrad)" stroke-width="1.5" stroke-linecap="round"/>`,
      `<path d="M62 38 C76 28, 92 22, 108 22" stroke="url(#${p}TwigGrad)" stroke-width="1.4" stroke-linecap="round"/>`,
      svgBlossomFlower(24, 28, 1.15, -14, p),
      svgBlossomFlower(56, 40, 0.92, 18, p),
      svgBlossomFlower(86, 46, 0.78, -22, p),
      svgBlossomFlower(106, 26, 0.62, 10, p),
      svgBlossomFlower(44, 54, 0.68, 25, p),
      '<circle cx="128" cy="50" r="3.4" fill="#F8D247"/>',
      '<circle cx="144" cy="50" r="2.6" fill="#FFE680"/>',
      '<circle cx="74" cy="24" r="2.4" fill="#F6CA38"/>',
      '<circle cx="12" cy="48" r="2.8" fill="#F6CA38" opacity="0.88"/>',
      '</svg>'
    ].join('');
  }

  if (s === 'mobile-right') {
    // Graceful diagonal golden apricot branch sweeping bottom-left to top-right between logo and bell/Menu (IMG_4810.jpg)
    const p = 'ttCtvTetMobile';
    const defs = svgSharedPetalDefs(p);
    return [
      '<svg class="tt-ctv-tet-blossom tt-ctv-tet-blossom--mobile-right" viewBox="0 0 180 64" width="180" height="64" fill="none" aria-hidden="true">',
      defs,
      `<path d="M10 56 C48 48, 86 38, 124 22 C144 14, 160 6, 174 2" stroke="url(#${p}TwigGrad)" stroke-width="2.6" stroke-linecap="round"/>`,
      `<path d="M68 42 C82 48, 96 50, 110 46" stroke="url(#${p}TwigGrad)" stroke-width="1.45" stroke-linecap="round"/>`,
      `<path d="M108 28 C112 16, 120 10, 132 6" stroke="url(#${p}TwigGrad)" stroke-width="1.35" stroke-linecap="round"/>`,
      svgBlossomFlower(142, 16, 1.08, 14, p),
      svgBlossomFlower(112, 26, 0.98, -12, p),
      svgBlossomFlower(80, 38, 0.88, 22, p),
      svgBlossomFlower(44, 48, 0.72, -18, p),
      svgBlossomFlower(102, 46, 0.62, 8, p),
      '<circle cx="18" cy="54" r="3.1" fill="#F8D247"/>',
      '<circle cx="60" cy="44" r="2.8" fill="#FFE680"/>',
      '<circle cx="126" cy="10" r="2.9" fill="#F8D247"/>',
      '<circle cx="162" cy="8" r="2.4" fill="#FFF0A0"/>',
      '</svg>'
    ].join('');
  }

  // Desktop outer-right lush branch (Tet-2027-Banner-Chot-Desktop-Mai-Hai-Goc.png)
  const p = 'ttCtvTetRight';
  const defs = svgSharedPetalDefs(p);
  return [
    '<svg class="tt-ctv-tet-blossom tt-ctv-tet-blossom--right" viewBox="0 0 220 72" width="220" height="72" fill="none" aria-hidden="true">',
    defs,
    `<path d="M226 4 C194 14, 158 30, 118 46 C86 58, 56 64, 24 66" stroke="url(#${p}TwigGrad)" stroke-width="2.9" stroke-linecap="round"/>`,
    `<path d="M174 22 C164 40, 154 54, 138 64" stroke="url(#${p}TwigGrad)" stroke-width="1.7" stroke-linecap="round"/>`,
    `<path d="M126 42 C110 30, 92 26, 74 28" stroke="url(#${p}TwigGrad)" stroke-width="1.5" stroke-linecap="round"/>`,
    svgBlossomFlower(186, 18, 1.32, 12, p),
    svgBlossomFlower(152, 34, 1.18, -16, p),
    svgBlossomFlower(116, 46, 1.02, 20, p),
    svgBlossomFlower(82, 56, 0.88, -10, p),
    svgBlossomFlower(148, 56, 0.84, 14, p),
    svgBlossomFlower(92, 30, 0.72, -24, p),
    svgBlossomFlower(48, 62, 0.68, 16, p),
    '<circle cx="26" cy="64" r="3.4" fill="#F8D247"/>',
    '<circle cx="64" cy="46" r="2.8" fill="#FFE680"/>',
    '<circle cx="170" cy="44" r="3" fill="#F6CA38"/>',
    '<circle cx="208" cy="36" r="3.2" fill="#FFF0A0"/>',
    '</svg>'
  ].join('');
}

/**
 * Pure vector Tết 2027 Hero Slide artwork matching `Tet-2027-Banner-Chot-Desktop-Mai-Hai-Goc.png`
 * and `IMG_4810.jpg`:
 * - Deep silk ruby-red radial/linear gradient + flowing satin folds
 * - Luminous golden sweeping arc + traditional Vietnamese cloud motifs
 * - Subtle internal golden sparkle burst (~60% lighter, never obscuring text)
 * - Right 1/3: golden apricot blossom branch + 2 classic red-and-gold ribbed silk lanterns (25% slimmer proportion)
 */
export function buildCtvTetHeroArtworkSvg() {
  const petalDefs = svgSharedPetalDefs('ttCtvTetHero');

  return [
    '<svg class="tt-ctv-tet-hero-svg" viewBox="0 0 960 320" preserveAspectRatio="xMaxYMid slice" fill="none" aria-hidden="true">',
    petalDefs.replace('</defs>', [
      '<linearGradient id="ttCtvTetSilkBg" x1="0%" y1="0%" x2="100%" y2="100%">',
      '<stop offset="0%" stop-color="#5E0613"/>',
      '<stop offset="42%" stop-color="#8A0E22"/>',
      '<stop offset="78%" stop-color="#6F091A"/>',
      '<stop offset="100%" stop-color="#48040F"/>',
      '</linearGradient>',
      '<radialGradient id="ttCtvTetWarmGlow" cx="68%" cy="46%" r="52%">',
      '<stop offset="0%" stop-color="#E5463D" stop-opacity="0.34"/>',
      '<stop offset="52%" stop-color="#9E1428" stop-opacity="0.16"/>',
      '<stop offset="100%" stop-color="#4A040E" stop-opacity="0"/>',
      '</radialGradient>',
      '<linearGradient id="ttCtvTetSilkFold1" x1="15%" y1="100%" x2="95%" y2="35%">',
      '<stop offset="0%" stop-color="#45030D" stop-opacity="0.72"/>',
      '<stop offset="48%" stop-color="#B91D2E" stop-opacity="0.58"/>',
      '<stop offset="76%" stop-color="#E03A3E" stop-opacity="0.32"/>',
      '<stop offset="100%" stop-color="#5A0512" stop-opacity="0.65"/>',
      '</linearGradient>',
      '<linearGradient id="ttCtvTetSilkFold2" x1="0%" y1="100%" x2="100%" y2="55%">',
      '<stop offset="0%" stop-color="#3E020B" stop-opacity="0.82"/>',
      '<stop offset="55%" stop-color="#C82333" stop-opacity="0.46"/>',
      '<stop offset="100%" stop-color="#620716" stop-opacity="0.7"/>',
      '</linearGradient>',
      '<linearGradient id="ttCtvTetGoldArc" x1="0%" y1="0%" x2="100%" y2="100%">',
      '<stop offset="0%" stop-color="#FFF0B0" stop-opacity="0.92"/>',
      '<stop offset="45%" stop-color="#E4B84A" stop-opacity="0.72"/>',
      '<stop offset="100%" stop-color="#C28D24" stop-opacity="0.18"/>',
      '</linearGradient>',
      '<radialGradient id="ttCtvTetLanternGlow" cx="46%" cy="44%" r="54%">',
      '<stop offset="0%" stop-color="#FF9F3B"/>',
      '<stop offset="38%" stop-color="#E82C26"/>',
      '<stop offset="78%" stop-color="#A80F1E"/>',
      '<stop offset="100%" stop-color="#6E0713"/>',
      '</radialGradient>',
      '<linearGradient id="ttCtvTetGoldCap" x1="0%" y1="0%" x2="100%" y2="0%">',
      '<stop offset="0%" stop-color="#B07A18"/>',
      '<stop offset="50%" stop-color="#FCE48D"/>',
      '<stop offset="100%" stop-color="#A46D14"/>',
      '</linearGradient>',
      '<linearGradient id="ttCtvTetTassel" x1="0%" y1="0%" x2="0%" y2="100%">',
      '<stop offset="0%" stop-color="#FCE28A"/>',
      '<stop offset="55%" stop-color="#DFA52A"/>',
      '<stop offset="100%" stop-color="#9A6812"/>',
      '</linearGradient>',
      '</defs>'
    ].join('')),

    // 1. Deep silk ruby base + warm glow
    '<rect width="960" height="320" fill="url(#ttCtvTetSilkBg)"/>',
    '<rect width="960" height="320" fill="url(#ttCtvTetWarmGlow)"/>',

    // 2. Flowing silk drape sheen waves
    '<path d="M-20 330 C160 282, 320 264, 520 232 C680 206, 810 156, 980 112 L980 330 Z" fill="url(#ttCtvTetSilkFold1)"/>',
    '<path d="M180 330 C350 286, 510 278, 695 224 C802 192, 886 184, 980 198 L980 330 Z" fill="url(#ttCtvTetSilkFold2)"/>',
    '<path d="M360 326 C495 288, 635 230, 775 218 C855 212, 912 246, 975 282" stroke="#F4A261" stroke-opacity="0.22" stroke-width="2.2" fill="none"/>',
    '<path d="M-10 42 C140 82, 265 44, 415 18 C520 0, 610 -8, 705 -12 L-10 -12 Z" fill="#3D030C" opacity="0.46"/>',

    // 3. Delicate golden cloud motifs (top-left & bottom-left)
    '<g stroke="#E6BA56" stroke-opacity="0.34" stroke-width="1.25" stroke-linecap="round" fill="none">',
    '<path d="M16 32 C26 22, 46 22, 54 32 C62 24, 78 26, 82 36 C92 34, 102 42, 94 48 L22 48 C10 48, 8 36, 16 32 Z"/>',
    '<path d="M88 18 C96 12, 110 13, 114 21 C122 19, 130 25, 124 30 L92 30"/>',
    '<path d="M14 294 C28 280, 52 280, 62 292 C72 282, 92 284, 98 296 C110 294, 118 304, 108 310 L20 310 C8 310, 6 298, 14 294 Z"/>',
    '<path d="M350 304 C362 292, 384 292, 394 302 C406 294, 422 298, 426 308 C436 306, 444 314, 434 318 L356 318"/>',
    '</g>',

    // 4. Sweeping luminous gold circular arc framing the right 1/3
    '<circle cx="775" cy="176" r="196" stroke="url(#ttCtvTetGoldArc)" stroke-width="1.6" opacity="0.86"/>',
    '<circle cx="775" cy="176" r="190" stroke="#F6D889" stroke-opacity="0.22" stroke-width="0.7"/>',

    // 5. Subtle internal golden sparkle firework ring in lower-left (~60% lighter, never obscuring text)
    '<g transform="translate(158 248)" opacity="0.34" stroke="#F7DF9A" stroke-linecap="round">',
    '<circle cx="0" cy="0" r="24" stroke-dasharray="2 7" stroke-width="1.5"/>',
    '<circle cx="0" cy="0" r="15" stroke-dasharray="1.5 6" stroke-width="1.2"/>',
    '<line x1="0" y1="-28" x2="0" y2="-18" stroke-width="1.2"/>',
    '<line x1="20" y1="-20" x2="13" y2="-13" stroke-width="1.2"/>',
    '<line x1="28" y1="0" x2="18" y2="0" stroke-width="1.2"/>',
    '<line x1="20" y1="20" x2="13" y2="13" stroke-width="1.2"/>',
    '<line x1="0" y1="28" x2="0" y2="18" stroke-width="1.2"/>',
    '<line x1="-20" y1="20" x2="-13" y2="13" stroke-width="1.2"/>',
    '<line x1="-28" y1="0" x2="-18" y2="0" stroke-width="1.2"/>',
    '<line x1="-20" y1="-20" x2="-13" y2="-13" stroke-width="1.2"/>',
    '<circle cx="0" cy="0" r="2.2" fill="#FFF0B3" stroke="none"/>',
    '</g>',
    // Tiny subtle gold dust glints
    '<g fill="#F8DE94" opacity="0.45">',
    '<circle cx="590" cy="72" r="1.8"/><circle cx="628" cy="48" r="1.3"/><circle cx="562" cy="144" r="1.4"/>',
    '<circle cx="614" cy="212" r="1.6"/><circle cx="242" cy="64" r="1.2"/><circle cx="106" cy="194" r="1.3"/>',
    '</g>',

    // 6. Right 1/3: Rear smaller red-and-gold silk lantern (25% slimmer proportion)
    '<g class="tt-ctv-tet-lantern-back" transform="translate(718 118)">',
    '<line x1="0" y1="-118" x2="0" y2="-28" stroke="#E8C26A" stroke-width="1.2" opacity="0.82"/>',
    '<ellipse cx="0" cy="0" rx="22" ry="20" fill="url(#ttCtvTetLanternGlow)" opacity="0.92"/>',
    '<ellipse cx="0" cy="0" rx="14" ry="20" stroke="#F0B84B" stroke-opacity="0.48" stroke-width="0.9"/>',
    '<ellipse cx="0" cy="0" rx="6" ry="20" stroke="#F0B84B" stroke-opacity="0.42" stroke-width="0.8"/>',
    '<rect x="-8" y="-23" width="16" height="4.5" rx="2" fill="url(#ttCtvTetGoldCap)"/>',
    '<rect x="-7" y="18.5" width="14" height="4.5" rx="2" fill="url(#ttCtvTetGoldCap)"/>',
    '<line x1="0" y1="23" x2="0" y2="33" stroke="#E8C26A" stroke-width="1.2"/>',
    '<path d="M-3.5 33 L3.5 33 L5.5 58 L-5.5 58 Z" fill="url(#ttCtvTetTassel)" opacity="0.88"/>',
    '</g>',

    // 7. Right 1/3: Foreground classic red-and-gold silk lantern (slim refined proportions)
    '<g transform="translate(812 152)">',
    '<g class="tt-ctv-tet-lantern-main">',
    '<line x1="0" y1="-152" x2="0" y2="-45" stroke="#F2CD72" stroke-width="1.7"/>',
    '<ellipse cx="0" cy="0" rx="46" ry="41" fill="url(#ttCtvTetLanternGlow)"/>',
    '<ellipse cx="0" cy="0" rx="34" ry="41" stroke="#F6C85F" stroke-opacity="0.54" stroke-width="1.2"/>',
    '<ellipse cx="0" cy="0" rx="20" ry="41" stroke="#F6C85F" stroke-opacity="0.5" stroke-width="1.15"/>',
    '<ellipse cx="0" cy="0" rx="7" ry="41" stroke="#F6C85F" stroke-opacity="0.45" stroke-width="1"/>',
    // Subtle gold cloud filigree on lantern belly
    '<path d="M-16 8 C-10 2, 0 2, 6 8 C12 2, 20 4, 22 10" stroke="#FBE295" stroke-opacity="0.48" stroke-width="1.1" stroke-linecap="round"/>',
    '<circle cx="-8" cy="-4" r="10" fill="#FFE082" opacity="0.16"/>',
    // Top & bottom ornate gold caps
    '<rect x="-17" y="-46" width="34" height="7" rx="3" fill="url(#ttCtvTetGoldCap)"/>',
    '<rect x="-12" y="-50" width="24" height="4" rx="2" fill="#D49B26"/>',
    '<rect x="-15" y="39" width="30" height="7" rx="3" fill="url(#ttCtvTetGoldCap)"/>',
    // Gold knot & rich tassel
    '<circle cx="0" cy="51" r="4.2" fill="#E8B73E"/>',
    '<path d="M-6 55 L6 55 L10 108 L-10 108 Z" fill="url(#ttCtvTetTassel)"/>',
    '<line x1="-4" y1="56" x2="-6" y2="106" stroke="#9B6712" stroke-opacity="0.45" stroke-width="1"/>',
    '<line x1="0" y1="56" x2="0" y2="107" stroke="#FFF0B0" stroke-opacity="0.55" stroke-width="1"/>',
    '<line x1="4" y1="56" x2="6" y2="106" stroke="#9B6712" stroke-opacity="0.45" stroke-width="1"/>',
    '</g>',
    '</g>',

    // 8. Right 1/3: Cascading golden apricot blossom branches (`cành mai vàng`)
    '<g class="tt-ctv-tet-hero-branches">',
    '<path d="M970 18 C918 32, 864 38, 804 34 C762 32, 722 24, 682 32" stroke="url(#ttCtvTetHeroTwigGrad)" stroke-width="4.2" stroke-linecap="round"/>',
    '<path d="M968 88 C928 96, 896 112, 874 134" stroke="url(#ttCtvTetHeroTwigGrad)" stroke-width="3.2" stroke-linecap="round"/>',
    '<path d="M886 34 C878 64, 864 88, 844 108" stroke="url(#ttCtvTetHeroTwigGrad)" stroke-width="2.4" stroke-linecap="round"/>',
    '<path d="M778 33 C764 52, 748 64, 724 68" stroke="url(#ttCtvTetHeroTwigGrad)" stroke-width="2" stroke-linecap="round"/>',
    '<path d="M972 222 C936 226, 902 238, 874 258" stroke="url(#ttCtvTetHeroTwigGrad)" stroke-width="2.8" stroke-linecap="round"/>',
    // Upper canopy blossoms (uses unique ttCtvTetHero gradient prefix so mobile hiding left header SVG never hides hero blossoms!)
    svgBlossomFlower(922, 34, 1.55, 16, 'ttCtvTetHero'),
    svgBlossomFlower(868, 30, 1.38, -12, 'ttCtvTetHero'),
    svgBlossomFlower(812, 38, 1.24, 24, 'ttCtvTetHero'),
    svgBlossomFlower(754, 28, 1.18, -18, 'ttCtvTetHero'),
    svgBlossomFlower(704, 34, 0.92, 10, 'ttCtvTetHero'),
    svgBlossomFlower(942, 86, 1.48, -8, 'ttCtvTetHero'),
    svgBlossomFlower(902, 108, 1.28, 20, 'ttCtvTetHero'),
    svgBlossomFlower(866, 92, 1.05, -22, 'ttCtvTetHero'),
    svgBlossomFlower(744, 62, 0.88, 14, 'ttCtvTetHero'),
    // Lower-right accent blossoms
    svgBlossomFlower(912, 232, 1.36, 12, 'ttCtvTetHero'),
    svgBlossomFlower(884, 256, 1.06, -15, 'ttCtvTetHero'),
    svgBlossomFlower(944, 256, 1.12, 28, 'ttCtvTetHero'),
    // Golden buds
    '<circle cx="672" cy="34" r="4" fill="#F8D247"/>',
    '<circle cx="722" cy="70" r="3.5" fill="#FFE680"/>',
    '<circle cx="848" cy="112" r="3.8" fill="#F6CA38"/>',
    '<circle cx="860" cy="264" r="3.6" fill="#FFE680"/>',
    '<circle cx="792" cy="56" r="3.2" fill="#FFF0A0"/>',
    '</g>',

    '</svg>'
  ].join('');
}

/**
 * Pure vector 4-point diamond star flare SVG (zero external CDN, zero duplicate IDs).
 * Twinkles strictly in place via CSS opacity/scale on each gem of the Desktop goat horns.
 */
export function buildCtvDiamondSparkleStarSvg() {
  return [
    '<svg class="tt-ctv-tet-diamond-star-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">',
    '<circle cx="32" cy="32" r="10.5" fill="#FFE699" opacity="0.34"/>',
    '<path d="M32 3 Q33.8 29 58 32 Q33.8 35 32 61 Q30.2 35 6 32 Q30.2 29 32 3 Z" fill="#FFF3B8" opacity="0.74"/>',
    '<path d="M32 1 Q33 30.2 60 32 Q33 33.8 32 63 Q31 33.8 4 32 Q31 30.2 32 1 Z" fill="#FFFFFF"/>',
    '<path d="M32 19 Q32.9 31 44 32 Q32.9 33 32 45 Q31.1 33 20 32 Q31.1 31 32 19 Z" transform="rotate(45 32 32)" fill="#FFFDF2" opacity="0.72"/>',
    '<circle cx="32" cy="32" r="3.4" fill="#FFFFFF"/>',
    '</svg>'
  ].join('');
}

/**
 * Renders pure vector SVG long golden firework rays that burst outward and fade
 * gracefully inside empty ruby sky areas (ZERO round dots, ZERO external CDN).
 */
function buildBannerFireworkSvgMarkup(bursts, viewW, viewH, variant) {
  const gradPrefix = variant === 'mobile' ? 'ttCtvTetBfwMob' : 'ttCtvTetBfwDesk';
  const groups = bursts.map((b, bIdx) => {
    const lines = [];
    for (let i = 0; i < b.rays; i += 1) {
      const angle = (Math.PI * 2 * i) / b.rays + (bIdx * 0.19) + (i % 2 === 0 ? -0.05 : 0.06);
      const isLong = i % 2 === 0;
      const innerR = (isLong ? 0.16 : 0.24) * b.radius;
      const outerR = (isLong ? 1.0 : 0.66) * b.radius;
      const x1 = (b.cx + Math.cos(angle) * innerR).toFixed(2);
      const y1 = (b.cy + Math.sin(angle) * innerR).toFixed(2);
      const x2 = (b.cx + Math.cos(angle) * outerR).toFixed(2);
      const y2 = (b.cy + Math.sin(angle) * outerR).toFixed(2);
      const stroke = isLong
        ? CTV_TET_FIREWORK_PALETTE[i % CTV_TET_FIREWORK_PALETTE.length]
        : '#FFF3C4';
      const sw = variant === 'mobile' ? (isLong ? '2.4' : '1.45') : (isLong ? '1.65' : '1.05');
      const delayOffset = Number((b.delay + (i % 3) * 0.08).toFixed(2));
      const rayClass = isLong
        ? 'tt-ctv-tet-banner-ray tt-ctv-tet-banner-ray--long'
        : 'tt-ctv-tet-banner-ray tt-ctv-tet-banner-ray--mid';
      lines.push(
        `<line class="${rayClass}" pathLength="100" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" style="--tt-bfw-delay:${delayOffset}s;--tt-bfw-dur:${b.duration}s"/>`
      );
    }
    return `<g class="tt-ctv-tet-banner-burst" data-burst-id="${b.id}" data-grad="${gradPrefix}">${lines.join('')}</g>`;
  }).join('');

  return `<svg class="tt-ctv-tet-banner-fw-svg tt-ctv-tet-banner-fw-svg--${variant}" viewBox="0 0 ${viewW} ${viewH}" preserveAspectRatio="none" fill="none" aria-hidden="true">${groups}</svg>`;
}

/**
 * Builds the hero banner long golden firework rays overlay (Desktop + Mobile SVG layers).
 */
export function buildCtvBannerFireworkLayer(doc) {
  const d = resolveDoc(doc);
  if (!d) return null;

  const layer = d.createElement('div');
  layer.className = 'tt-ctv-tet-banner-fireworks';
  layer.setAttribute('data-ctv-tet-layer', 'banner-fireworks');
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = [
    buildBannerFireworkSvgMarkup(CTV_TET_BANNER_FIREWORKS.desktop, 1000, 308, 'desktop'),
    buildBannerFireworkSvgMarkup(CTV_TET_BANNER_FIREWORKS.mobile, 1000, 612, 'mobile')
  ].join('');
  return layer;
}

function appendDiamondSparkleGroup(doc, container, gems, variant, starSvg) {
  const group = doc.createElement('div');
  group.className = `tt-ctv-tet-diamond-group tt-ctv-tet-diamond-group--${variant}`;
  group.setAttribute('data-diamond-variant', variant);
  group.setAttribute('aria-hidden', 'true');

  for (const gem of gems) {
    const star = doc.createElement('span');
    star.className = `tt-ctv-tet-diamond-star tt-ctv-tet-diamond-star--${gem.size}`;
    star.setAttribute('data-gem-id', gem.id);
    star.setAttribute('data-gem-x', String(gem.x));
    star.setAttribute('data-gem-y', String(gem.y));
    star.setAttribute('aria-hidden', 'true');
    star.style.left = `${gem.x}%`;
    star.style.top = `${gem.y}%`;
    star.style.setProperty('--tt-sparkle-delay', `${gem.delay}s`);
    star.style.setProperty('--tt-sparkle-dur', `${gem.duration}s`);
    star.innerHTML = starSvg;
    group.appendChild(star);
  }
  container.appendChild(group);
}

/**
 * Builds the diamond sparkle overlay containing BOTH Desktop (12 gems) and Mobile (14 gems)
 * coordinate groups pinned directly to the extracted horn diamond positions.
 */
export function buildCtvDiamondSparkleLayer(doc) {
  const d = resolveDoc(doc);
  if (!d) return null;

  const layer = d.createElement('div');
  layer.className = 'tt-ctv-tet-diamond-sparkles';
  layer.setAttribute('data-ctv-tet-layer', 'diamond-sparkles');
  layer.setAttribute('aria-hidden', 'true');

  const starSvg = buildCtvDiamondSparkleStarSvg();
  appendDiamondSparkleGroup(d, layer, CTV_TET_DIAMOND_SPARKLES, 'desktop', starSvg);
  appendDiamondSparkleGroup(d, layer, CTV_TET_MOBILE_DIAMOND_SPARKLES, 'mobile', starSvg);
  return layer;
}

/**
 * Renders the Tết Đinh Mùi 2027 hero carousel slide element for `BenchmarkHub.js`.
 * - Desktop (> 768px): Diamond-encrusted Goat banner (`tet-2027-hero-desktop.webp`, 1600x494, 2340:722)
 *   with 12 in-place 4-point diamond horn sparkles + long golden sky firework rays.
 * - Mobile (<= 768px): Diamond-encrusted Goat banner (`tet-2027-hero-mobile.webp`, 1080x661, 1604:981)
 *   with 14 in-place 4-point diamond horn sparkles + long golden sky firework rays.
 */
export function renderCtvTetHeroSlide({ doc } = {}) {
  const d = resolveDoc(doc);
  if (!d) return null;

  const slide = d.createElement('div');
  slide.className = 'tt-slide active tt-ctv-tet-hero-slide';
  slide.setAttribute('data-ctv-tet-slide', CTV_TET_SLIDE_ID);
  slide.setAttribute('role', 'group');
  slide.setAttribute('aria-label', `${CTV_TET_COPY.eyebrow} — ${CTV_TET_COPY.headline} · ${CTV_TET_COPY.subheadline}`);

  const bgWrap = d.createElement('div');
  bgWrap.className = 'tt-ctv-tet-hero-bg';
  const pic = d.createElement('picture');
  pic.className = 'tt-ctv-tet-hero-pic';
  const mobSrc = d.createElement('source');
  mobSrc.media = '(max-width: 768px)';
  mobSrc.srcset = CTV_TET_HERO_MOBILE_URL;
  const heroImg = d.createElement('img');
  heroImg.className = 'tt-ctv-tet-hero-img';
  heroImg.src = CTV_TET_HERO_DESKTOP_URL;
  heroImg.alt = `${CTV_TET_COPY.eyebrow} — ${CTV_TET_COPY.headline} · ${CTV_TET_COPY.subheadline}`;
  heroImg.width = 1600;
  heroImg.height = 494;
  heroImg.decoding = 'async';
  heroImg.setAttribute('draggable', 'false');
  pic.append(mobSrc, heroImg);
  bgWrap.appendChild(pic);

  const bannerFireworkLayer = buildCtvBannerFireworkLayer(d);
  if (bannerFireworkLayer) bgWrap.appendChild(bannerFireworkLayer);

  const sparkleLayer = buildCtvDiamondSparkleLayer(d);
  if (sparkleLayer) bgWrap.appendChild(sparkleLayer);

  const copyWrap = d.createElement('div');
  copyWrap.className = 'tt-ctv-tet-hero-copy tt-ctv-tet-sr-only';

  const eyebrow = d.createElement('p');
  eyebrow.className = 'tt-ctv-tet-hero-eyebrow';
  eyebrow.textContent = CTV_TET_COPY.eyebrow;

  const title = d.createElement('h2');
  title.className = 'tt-ctv-tet-hero-title';
  title.textContent = CTV_TET_COPY.headline;

  const sub = d.createElement('p');
  sub.className = 'tt-ctv-tet-hero-sub';
  sub.textContent = CTV_TET_COPY.subheadline;

  copyWrap.append(eyebrow, title, sub);
  slide.append(bgWrap, copyWrap);
  return slide;
}

/**
 * Pure helper: creates a metallic-gold edge firework burst at left/right viewport margins:
 * - Desktop (> 768px): 4%–18% X (left) OR 82%–96% X (right), 14%–78% Y
 * - Mobile (<= 768px): gentle outer/upper-margin bands (4%–18% or 82%–96% X, 12%–44% Y)
 * - Reduced peak opacity (~30% reduced -> 0.42..0.50) so prices & cards remain 100% crisp.
 */
export function createCtvEdgeFireworkBurst(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const viewportWidth = Math.max(240, Number(opts.viewportWidth) || 1366);
  const viewportHeight = Math.max(240, Number(opts.viewportHeight) || 768);
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
  const palette = Array.isArray(opts.palette) && opts.palette.length > 0
    ? opts.palette
    : CTV_TET_FIREWORK_PALETTE;

  const isMobile = viewportWidth <= 768;
  const side = opts.side === 'left' || opts.side === 'right'
    ? opts.side
    : (rng() < 0.5 ? 'left' : 'right');

  let x;
  if (Number.isFinite(Number(opts.x))) {
    x = Number(opts.x);
  } else {
    const ratioX = side === 'left'
      ? (0.04 + rng() * 0.14)
      : (0.82 + rng() * 0.14);
    x = Number((viewportWidth * ratioX).toFixed(2));
  }

  let y;
  if (Number.isFinite(Number(opts.y))) {
    y = Number(opts.y);
  } else {
    const ratioY = isMobile
      ? (0.12 + rng() * 0.32)
      : (0.14 + rng() * 0.64);
    y = Number((viewportHeight * ratioY).toFixed(2));
  }

  const rawCount = Number.isFinite(Number(opts.particleCount))
    ? Math.round(Number(opts.particleCount))
    : (20 + Math.floor(rng() * 6));
  const particleCount = Math.max(16, Math.min(26, rawCount));

  const minDim = Math.min(viewportWidth, viewportHeight);
  const baseSpeed = Math.max(76, Math.min(176, minDim * 0.21));
  const peakOpacity = Number((
    DEFAULT_PEAK_OPACITY_MIN + rng() * (DEFAULT_PEAK_OPACITY_MAX - DEFAULT_PEAK_OPACITY_MIN)
  ).toFixed(3));

  const particles = [];
  for (let i = 0; i < particleCount; i += 1) {
    const baseAngle = (Math.PI * 2 * i) / particleCount;
    const angle = baseAngle + (rng() - 0.5) * 0.12;
    const speed = baseSpeed * (0.68 + rng() * 0.62);
    const maxLife = Number((1.45 + rng() * 0.70).toFixed(3));
    const color = palette[i % palette.length];

    particles.push({
      originX: x,
      originY: y,
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Number((Math.cos(angle) * speed).toFixed(3)),
      vy: Number((Math.sin(angle) * speed).toFixed(3)),
      baseOpacity: peakOpacity,
      alpha: peakOpacity,
      life: 0,
      maxLife,
      radius: Number((0.9 + rng() * 0.65).toFixed(2)),
      rayScale: Number((0.68 + rng() * 0.32).toFixed(2)),
      drag: 0.962,
      gravity: 38,
      color
    });
  }

  return {
    x,
    y,
    side,
    isMobile,
    peakOpacity,
    viewportWidth,
    viewportHeight,
    age: 0,
    alive: true,
    particles
  };
}

/**
 * Pure physics integrator: expands firework particles radially with drag + downward gravity
 * and fades smoothly to `alpha = 0`.
 */
export function stepCtvFireworkParticles(particlesOrBurst, dtSec = 1 / 60) {
  const list = Array.isArray(particlesOrBurst)
    ? particlesOrBurst
    : (Array.isArray(particlesOrBurst?.particles) ? particlesOrBurst.particles : []);
  const dt = Math.max(0, Math.min(0.25, Number(dtSec) || 0));

  return list.map((p) => {
    const maxLife = Math.max(0.05, Number(p.maxLife) || 1.35);
    const curLife = Number(p.life) || 0;
    const curAlpha = Number(p.alpha);
    const baseOpacity = Number.isFinite(Number(p.baseOpacity)) ? Number(p.baseOpacity) : 0.46;

    if (curLife >= maxLife || curAlpha <= 0) {
      return {
        ...p,
        prevX: p.x,
        prevY: p.y,
        life: maxLife,
        alpha: 0
      };
    }

    const drag = Number.isFinite(Number(p.drag)) ? Number(p.drag) : 0.96;
    const gravity = Number.isFinite(Number(p.gravity)) ? Number(p.gravity) : 54;
    const dragFactor = Math.pow(drag, dt * 60);
    const nextVx = (Number(p.vx) || 0) * dragFactor;
    const nextVy = (Number(p.vy) || 0) * dragFactor + gravity * dt;
    const nextX = (Number(p.x) || 0) + nextVx * dt;
    const nextY = (Number(p.y) || 0) + nextVy * dt;
    const nextLife = Math.min(maxLife, curLife + dt);
    const progress = Math.min(1, nextLife / maxLife);
    const nextAlpha = nextLife >= maxLife
      ? 0
      : Math.max(0, Number((baseOpacity * (1 - progress) * (1 - progress * 0.25)).toFixed(4)));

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

function createCtvFireworksCanvasEngine(canvas, win) {
  let running = false;
  let rafId = null;
  let lastFrameTs = 0;
  let nextSpawnTs = 0;
  let nextSide = 'left';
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
      // Fallback
    }
    return Date.now();
  };

  const getCtx2d = () => {
    try {
      if (canvas && typeof canvas.getContext === 'function') {
        return canvas.getContext('2d');
      }
    } catch {
      // Ignore non-canvas test environments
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

    // Long sharp tapered golden firework rays (chùm tia vàng dài bung rồi tan dần — ZERO round dots!)
    for (const burst of bursts) {
      for (const p of burst.particles) {
        if (p.alpha <= 0.008) continue;
        const maxLife = Math.max(0.05, Number(p.maxLife) || 1.65);
        const progress = Math.min(1, (Number(p.life) || 0) / maxLife);
        const dx = p.x - p.originX;
        const dy = p.y - p.originY;
        const dist = Math.hypot(dx, dy);
        if (dist < 1.5) continue;

        // Delayed tail chases tip so each ray stretches long before fading cleanly
        const tailFrac = progress < 0.55
          ? Math.pow(progress / 0.55, 2.0) * 0.24
          : 0.24 + Math.pow((progress - 0.55) / 0.45, 1.35) * 0.62;
        const tailX = p.originX + dx * tailFrac;
        const tailY = p.originY + dy * tailFrac;
        const segLen = Math.hypot(p.x - tailX, p.y - tailY);
        if (segLen < 1) continue;

        const nx = -(p.y - tailY) / segLen;
        const ny = (p.x - tailX) / segLen;
        const tipHalfW = Math.max(0.6, Math.min(1.55, (Number(p.radius) || 1.15) * (1 - progress * 0.3)));

        ctx.save();
        if (typeof ctx.createLinearGradient === 'function') {
          const grad = ctx.createLinearGradient(tailX, tailY, p.x, p.y);
          grad.addColorStop(0, 'rgba(212, 175, 55, 0)');
          grad.addColorStop(0.38, p.color);
          grad.addColorStop(0.84, '#F9E5A3');
          grad.addColorStop(1, '#FFFBE6');
          ctx.fillStyle = grad;
          ctx.strokeStyle = grad;
        } else {
          ctx.fillStyle = p.color;
          ctx.strokeStyle = p.color;
        }
        ctx.globalAlpha = p.alpha;
        // Sharp tapered needle streak from razor tail to luminous tip
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(p.x + nx * tipHalfW, p.y + ny * tipHalfW);
        ctx.lineTo(p.x - nx * tipHalfW, p.y - ny * tipHalfW);
        ctx.closePath();
        ctx.fill();

        // Crisp slender highlight core down the leading stretch of the ray
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(0.7, tipHalfW * 0.9);
        ctx.beginPath();
        ctx.moveTo(tailX + (p.x - tailX) * 0.25, tailY + (p.y - tailY) * 0.25);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        // Delicate inner companion ray for lush elongated starburst depth (0 round dots)
        if (progress < 0.78) {
          const innerStart = 0.04 + progress * 0.26;
          const innerEnd = 0.44 + progress * 0.32;
          ctx.globalAlpha = p.alpha * 0.56;
          ctx.lineWidth = 0.7;
          ctx.strokeStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(p.originX + dx * innerStart, p.originY + dy * innerStart);
          ctx.lineTo(p.originX + dx * innerEnd, p.originY + dy * innerEnd);
          ctx.stroke();
        }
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
        bursts.push(createCtvEdgeFireworkBurst({
          viewportWidth: viewW,
          viewportHeight: viewH,
          side: nextSide
        }));
        nextSide = nextSide === 'left' ? 'right' : 'left';
        nextSpawnTs = now + 2200 + Math.random() * 1400;
      }

      const nextBursts = [];
      for (const burst of bursts) {
        burst.age += dtSec;
        burst.particles = stepCtvFireworkParticles(burst.particles, dtSec);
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
    nextSpawnTs = now + 500;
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

function syncHeaderBarHeightVar(doc) {
  if (!doc) return;
  const mast = doc.querySelector('header.mast');
  const inner = mast?.querySelector?.('.wrap.mast-inner');
  if (mast && inner && Number(inner.offsetHeight) > 30) {
    mast.style.setProperty('--tt-ctv-tet-bar-h', `${Math.round(inner.offsetHeight)}px`);
  }
}

function mountOrRemoveHeaderBlossoms(doc, active) {
  if (!doc) return;
  const mast = doc.querySelector('header.mast');
  const existing = doc.querySelector('[data-ctv-tet-layer="header-blossoms"]');
  if (!active) {
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    if (mast) mast.style.removeProperty('--tt-ctv-tet-bar-h');
    return;
  }
  if (!mast) return;
  if (!existing) {
    const decor = doc.createElement('div');
    decor.className = 'tt-ctv-tet-header-decor';
    decor.setAttribute('data-ctv-tet-layer', 'header-blossoms');
    decor.setAttribute('aria-hidden', 'true');
    const mkImg = (cls, src) => {
      const img = doc.createElement('img');
      img.className = `tt-ctv-tet-blossom ${cls}`;
      img.src = src;
      img.alt = '';
      img.decoding = 'async';
      img.setAttribute('aria-hidden', 'true');
      img.setAttribute('draggable', 'false');
      return img;
    };
    decor.append(
      mkImg('tt-ctv-tet-blossom--left', './assets/tet-2027-header-left.webp'),
      mkImg('tt-ctv-tet-blossom--right', './assets/tet-2027-header-right.webp'),
      mkImg('tt-ctv-tet-blossom--mobile-right', './assets/tet-2027-header-mobile.webp')
    );
    if (mast.firstChild) mast.insertBefore(decor, mast.firstChild);
    else mast.appendChild(decor);
  }
  syncHeaderBarHeightVar(doc);
}

function mountOrRemoveFireworksCanvas(doc, win, st) {
  if (!doc || !doc.body) return;
  const existing = doc.body.querySelector('[data-ctv-tet-layer="fireworks"]');

  if (!st.active) {
    stopAndDestroyFireworksEngine();
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return;
  }

  let fwLayer = existing;
  if (!fwLayer) {
    fwLayer = doc.createElement('div');
    fwLayer.className = 'tt-ctv-tet-fireworks-layer';
    fwLayer.setAttribute('data-ctv-tet-layer', 'fireworks');
    fwLayer.setAttribute('aria-hidden', 'true');

    const canvas = doc.createElement('canvas');
    canvas.className = 'tt-ctv-tet-fireworks-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    fwLayer.appendChild(canvas);
    doc.body.appendChild(fwLayer);

    stopAndDestroyFireworksEngine();
    internalState.fireworksEngine = createCtvFireworksCanvasEngine(canvas, win);
  } else if (!internalState.fireworksEngine) {
    const canvas = fwLayer.querySelector('canvas.tt-ctv-tet-fireworks-canvas');
    if (canvas) {
      internalState.fireworksEngine = createCtvFireworksCanvasEngine(canvas, win);
    }
  }

  if (internalState.fireworksEngine) {
    if (st.active && !st.paused) {
      internalState.fireworksEngine.start();
    } else {
      internalState.fireworksEngine.stop();
    }
  }
}

function mountOrRemoveFooterPauseBar(doc, st) {
  if (!doc) return;
  const existing = doc.getElementById('tt-ctv-tet-footer-bar');
  if (!st.active) {
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return;
  }

  let bar = existing;
  if (!bar) {
    const footer = doc.querySelector('footer.company-footer');
    if (!footer || !footer.parentNode) return;
    bar = doc.createElement('div');
    bar.id = 'tt-ctv-tet-footer-bar';
    bar.className = 'tt-ctv-tet-footer-bar';
    bar.setAttribute('data-ctv-tet-layer', 'footer-controls');

    const pauseBtn = doc.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'tt-ctv-tet-pause-btn';
    pauseBtn.setAttribute('data-ctv-tet-action', 'toggle-pause');
    pauseBtn.addEventListener('click', () => {
      toggleCtvTetPaused();
    });
    bar.appendChild(pauseBtn);
    footer.parentNode.insertBefore(bar, footer);
  }

  const pauseBtn = bar.querySelector('[data-ctv-tet-action="toggle-pause"]');
  if (pauseBtn) {
    pauseBtn.textContent = st.paused ? 'Bật hiệu ứng' : 'Tạm dừng hiệu ứng';
    pauseBtn.setAttribute('aria-pressed', st.paused ? 'true' : 'false');
  }
}

function mountOrRemoveDrawerControls(doc, st) {
  if (!doc) return;
  const existing = doc.getElementById('tt-ctv-tet-drawer-section');

  // Show drawer controls ONLY when eligible (Live default-ON, ?tet_preview=1, or config enabled)
  if (!st.eligible) {
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return;
  }

  const drawerBody = doc.querySelector('#tt-side-drawer .tt-drawer-body');
  if (!drawerBody) return;

  let section = existing;
  if (!section) {
    section = doc.createElement('details');
    section.id = 'tt-ctv-tet-drawer-section';
    section.className = 'tt-drawer-acc tt-ctv-tet-drawer-acc';
    section.setAttribute('data-ctv-tet-layer', 'drawer-controls');
    section.open = true;

    const summary = doc.createElement('summary');
    summary.className = 'tt-drawer-acc-head';
    summary.textContent = 'Giao diện Tết Đinh Mùi 2027';

    const list = doc.createElement('div');
    list.className = 'tt-drawer-acc-list';

    const toggleThemeBtn = doc.createElement('button');
    toggleThemeBtn.type = 'button';
    toggleThemeBtn.className = 'tt-drawer-item tt-ctv-tet-drawer-btn';
    toggleThemeBtn.setAttribute('data-ctv-tet-action', 'toggle-theme');
    toggleThemeBtn.addEventListener('click', () => {
      toggleCtvTetThemeEnabled();
    });

    const togglePauseBtn = doc.createElement('button');
    togglePauseBtn.type = 'button';
    togglePauseBtn.className = 'tt-drawer-item tt-ctv-tet-drawer-btn';
    togglePauseBtn.setAttribute('data-ctv-tet-action', 'toggle-pause');
    togglePauseBtn.addEventListener('click', () => {
      toggleCtvTetPaused();
    });

    list.append(toggleThemeBtn, togglePauseBtn);
    section.append(summary, list);
    drawerBody.appendChild(section);
  }

  const themeBtn = section.querySelector('[data-ctv-tet-action="toggle-theme"]');
  if (themeBtn) {
    themeBtn.textContent = st.active ? 'Tắt giao diện Tết 2027' : 'Bật giao diện Tết 2027';
    themeBtn.setAttribute('aria-pressed', st.active ? 'true' : 'false');
  }

  const pauseBtn = section.querySelector('[data-ctv-tet-action="toggle-pause"]');
  if (pauseBtn) {
    pauseBtn.hidden = !st.active;
    pauseBtn.textContent = st.paused ? 'Bật hiệu ứng' : 'Tạm dừng hiệu ứng';
    pauseBtn.setAttribute('aria-pressed', st.paused ? 'true' : 'false');
  }
}

function syncMetaThemeColor(doc, active) {
  if (!doc) return;
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  if (active) {
    if (internalState.prevThemeColor === null) {
      internalState.prevThemeColor = meta.getAttribute('content') || '#133C31';
    }
    meta.setAttribute('content', '#7D142C');
  } else if (internalState.prevThemeColor !== null) {
    meta.setAttribute('content', internalState.prevThemeColor);
    internalState.prevThemeColor = null;
  }
}

function dispatchThemeChange(doc, st, reason = 'sync') {
  if (typeof internalState.onChange === 'function') {
    try { internalState.onChange(st, reason); } catch { /* noop */ }
  }
  if (doc && typeof doc.dispatchEvent === 'function') {
    try {
      const EvCtor = doc.defaultView?.CustomEvent || (typeof CustomEvent === 'function' ? CustomEvent : null);
      if (EvCtor) {
        doc.dispatchEvent(new EvCtor(CTV_TET_CHANGE_EVENT, { detail: { ...st, reason } }));
      }
    } catch { /* noop */ }
  }
}

function applyThemeToDom(reason = 'sync') {
  const doc = internalState.doc;
  const win = internalState.win;
  if (!doc || !doc.body) return getCtvTetState();

  const st = getCtvTetState();

  // Strictly scoped to `body.tt-ctv-tet-2027` — NEVER touches `#tt-ops-root` or KLV
  if (st.active) {
    doc.body.classList.add(CTV_TET_THEME_CLASS);
    doc.body.classList.toggle(CTV_TET_PAUSED_CLASS, st.paused);
    if (doc.body.dataset) {
      doc.body.dataset.ctvTetTheme = '1';
      doc.body.dataset.ctvTetPaused = st.paused ? '1' : '0';
    }
  } else {
    doc.body.classList.remove(CTV_TET_THEME_CLASS, CTV_TET_PAUSED_CLASS);
    if (doc.body.dataset) {
      delete doc.body.dataset.ctvTetTheme;
      delete doc.body.dataset.ctvTetPaused;
    }
  }

  mountOrRemoveHeaderBlossoms(doc, st.active);
  mountOrRemoveFireworksCanvas(doc, win, st);
  mountOrRemoveFooterPauseBar(doc, st);
  mountOrRemoveDrawerControls(doc, st);
  syncMetaThemeColor(doc, st.active);
  dispatchThemeChange(doc, st, reason);

  return st;
}

/**
 * Toggles CTV Tết 2027 theme ON/OFF (persisted to `localStorage['tt_ctv_tet_2027_enabled']`).
 * Cleanly restores normal CTV Portal without altering any data/layout.
 */
export function toggleCtvTetThemeEnabled(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !internalState.userEnabled;
  internalState.userEnabled = next;
  safeWriteStorage(CTV_TET_LS_ENABLED, next ? '1' : '0', internalState.win);
  return applyThemeToDom('toggle-enabled');
}

/**
 * Toggles fireworks/animation pause state (persisted to `localStorage['tt_ctv_tet_2027_paused']`).
 */
export function toggleCtvTetPaused(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !internalState.userPaused;
  internalState.userPaused = next;
  safeWriteStorage(CTV_TET_LS_PAUSED, next ? '1' : '0', internalState.win);
  return applyThemeToDom('toggle-paused');
}

/**
 * Updates runtime config flag (e.g., when Firestore `siteContent.design` hydrates)
 * without re-registering global listeners.
 */
export function syncCtvTetConfig(designConfig = {}) {
  const prevActive = getCtvTetState().active;
  const prevEligible = getCtvTetState().eligible;
  if (designConfig && designConfig.ctvTet2027ThemeEnabled === false) {
    internalState.configEnabled = false;
  } else if (designConfig && designConfig.ctvTet2027ThemeEnabled === true) {
    internalState.configEnabled = true;
  } else {
    internalState.configEnabled = CTV_TET_LIVE_DEFAULT_ENABLED;
  }
  if (internalState.doc) {
    loadPersistedPreferences(internalState.win);
    const nextState = getCtvTetState();
    if (nextState.active !== prevActive || nextState.eligible !== prevEligible || nextState.active) {
      return applyThemeToDom('config-sync');
    }
  }
  return getCtvTetState();
}

/**
 * Tears down all listeners, stops fireworks canvas, and removes all Tết DOM artifacts & classes.
 */
export function destroyCtvTetTheme() {
  while (internalState.cleanupFns.length > 0) {
    const fn = internalState.cleanupFns.pop();
    try { fn(); } catch { /* noop */ }
  }
  stopAndDestroyFireworksEngine();

  const doc = internalState.doc;
  if (doc) {
    if (doc.body && doc.body.classList) {
      doc.body.classList.remove(CTV_TET_THEME_CLASS, CTV_TET_PAUSED_CLASS);
      if (doc.body.dataset) {
        delete doc.body.dataset.ctvTetTheme;
        delete doc.body.dataset.ctvTetPaused;
      }
    }
    mountOrRemoveHeaderBlossoms(doc, false);
    const fwLayer = doc.body?.querySelector?.('[data-ctv-tet-layer="fireworks"]');
    if (fwLayer && fwLayer.parentNode) fwLayer.parentNode.removeChild(fwLayer);
    const footerBar = doc.getElementById('tt-ctv-tet-footer-bar');
    if (footerBar && footerBar.parentNode) footerBar.parentNode.removeChild(footerBar);
    const drawerSec = doc.getElementById('tt-ctv-tet-drawer-section');
    if (drawerSec && drawerSec.parentNode) drawerSec.parentNode.removeChild(drawerSec);
    syncMetaThemeColor(doc, false);
  }

  internalState.doc = null;
  internalState.win = null;
  internalState.previewQuery = false;
  internalState.previewDisabled = false;
  internalState.configEnabled = CTV_TET_LIVE_DEFAULT_ENABLED;
  internalState.userEnabled = true;
  internalState.userPaused = false;
  internalState.reducedMotion = false;
  internalState.documentHidden = false;
  internalState.initialized = false;
  internalState.onChange = null;
  internalState.prevThemeColor = null;
}

/**
 * Initializes the CTV Portal Tết Đinh Mùi 2027 Theme controller.
 * Default-ON on CTV Portal (`CTV_TET_LIVE_DEFAULT_ENABLED = true`), and cleanly yields ZERO classes
 * / ZERO injected DOM when `?tet_preview=0`/`false`, admin kill-switch `config.ctvTet2027ThemeEnabled === false`,
 * or user local override `tt_ctv_tet_2027_enabled === '0'` is set.
 */
export function initCtvTetTheme(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  destroyCtvTetTheme();

  const doc = resolveDoc(opts.doc);
  const win = resolveWin(doc, opts.win);

  if (!doc || !doc.body || !isCtvPortalPage(doc, opts.location || win?.location)) {
    return {
      ok: false,
      reason: 'NOT_CTV_PORTAL',
      isActive: () => false,
      getState: getCtvTetState,
      syncConfig: syncCtvTetConfig,
      toggleEnabled: toggleCtvTetThemeEnabled,
      togglePaused: toggleCtvTetPaused,
      destroy: destroyCtvTetTheme
    };
  }

  internalState.doc = doc;
  internalState.win = win;
  const search = opts.search !== undefined ? opts.search : (win?.location?.search || '');
  internalState.previewQuery = isTetPreviewQuery(search);
  internalState.previewDisabled = isTetPreviewDisabledQuery(search);
  const explicitCfgFalse = (
    opts.config?.ctvTet2027ThemeEnabled === false
    || opts.ctvTet2027ThemeEnabled === false
  );
  const explicitCfgTrue = (
    opts.config?.ctvTet2027ThemeEnabled === true
    || opts.ctvTet2027ThemeEnabled === true
  );
  internalState.configEnabled = explicitCfgFalse
    ? false
    : (explicitCfgTrue ? true : CTV_TET_LIVE_DEFAULT_ENABLED);
  internalState.onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

  loadPersistedPreferences(win);
  if (typeof opts.paused === 'boolean') internalState.userPaused = opts.paused;
  internalState.reducedMotion = detectPrefersReducedMotion(win);
  internalState.documentHidden = detectDocumentHidden(doc);
  internalState.initialized = true;

  // Apply (renders Live Tết by default unless disabled via query/kill-switch/local toggle)
  applyThemeToDom('init');

  // Auto-pause on document visibilitychange
  if (typeof doc.addEventListener === 'function') {
    const onVisibility = () => {
      internalState.documentHidden = Boolean(doc.hidden);
      if (getCtvTetState().active) applyThemeToDom('visibility');
    };
    doc.addEventListener('visibilitychange', onVisibility);
    internalState.cleanupFns.push(() => doc.removeEventListener('visibilitychange', onVisibility));
  }

  // Keep header blossom band aligned on resize
  if (win && typeof win.addEventListener === 'function') {
    const onResize = () => {
      if (getCtvTetState().active) syncHeaderBarHeightVar(doc);
    };
    win.addEventListener('resize', onResize);
    internalState.cleanupFns.push(() => win.removeEventListener('resize', onResize));
  }

  // Auto-pause on prefers-reduced-motion media query change
  try {
    if (win && typeof win.matchMedia === 'function') {
      const mq = win.matchMedia('(prefers-reduced-motion: reduce)');
      const onMotionChange = (ev) => {
        internalState.reducedMotion = Boolean(ev?.matches);
        if (getCtvTetState().active) applyThemeToDom('reduced-motion');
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

  return {
    ok: true,
    isActive: () => isCtvTetThemeActive(),
    getState: getCtvTetState,
    syncConfig: syncCtvTetConfig,
    toggleEnabled: toggleCtvTetThemeEnabled,
    togglePaused: toggleCtvTetPaused,
    destroy: destroyCtvTetTheme
  };
}
