/* TimesTravelCTV v6.5 | Dual-Path 1-Click Layer Override Engine (iLovePDF/Figma-style)
 * - Path 1 (Zero-FOUC Visual CSS): Compiles design.layerOverrides -> single <style id="tt-ve-compiled-css">
 *   using CSS.escape(). Group rules emit at specificity (0,2,0); Item rules emit at (0,3,0) for natural cascade.
 * - Path 2 (Synchronous Structural & Capture Action): Applies sanitized text, SVG icons, image src/alt,
 *   corner badges/ribbons, and dynamic el._ttActConfig capture-phase deep-links without breaking native closures.
 * - Price Integrity Guard: Strictly blocks text mutation or hiding on [data-tt-sheet-locked] & .tt-price-cell.
 * - Includes ?safe_design=1 rescue bypass, 300KB/750KB Firestore Quota Guard, and Key-Level 3-Way Rebase.
 */
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import {
  VN_FONT_CATALOG,
  LEGACY_FONT_ALIASES,
  resolveFontFamilyStack,
  collectDesignFontTokens,
  ensureFontsLoaded
} from './FontRegistry.js';

export const DESIGN_WARN_BYTES = 300 * 1024;
export const DESIGN_MAX_BYTES = 750 * 1024;
export const MAX_INLINE_DATA_URL_LEN = 42 * 1024;

const _vnFontTokenMap = {
  default: '',
  sans: resolveFontFamilyStack('sans'),
  serif: resolveFontFamilyStack('serif'),
  mono: resolveFontFamilyStack('mono'),
  rounded: resolveFontFamilyStack('rounded'),
  display: resolveFontFamilyStack('display')
};
for (const f of VN_FONT_CATALOG) {
  _vnFontTokenMap[f.id] = f.family;
}
export const FONT_FAMILY_TOKENS = Object.freeze(_vnFontTokenMap);

export function resolveLayerFontToken(rawToken) {
  const s = String(rawToken || '').trim().toLowerCase();
  if (!s || s === 'default') return '';
  if (Object.prototype.hasOwnProperty.call(LEGACY_FONT_ALIASES, s)) {
    return LEGACY_FONT_ALIASES[s];
  }
  const snake = s.replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(FONT_FAMILY_TOKENS, snake) && snake !== 'default') {
    return snake;
  }
  return '';
}

export const GRADIENT_PRESETS = Object.freeze({
  emerald_gold: 'linear-gradient(135deg, #133C31 0%, #1F5C4B 58%, #C47B5B 100%)',
  sunset_amber: 'linear-gradient(135deg, #EA580C 0%, #D97706 55%, #F59E0B 100%)',
  ocean_teal: 'linear-gradient(135deg, #0F4C5C 0%, #1B7A8C 60%, #38BDF8 100%)',
  royal_navy: 'linear-gradient(135deg, #14284B 0%, #243F73 60%, #C89B5B 100%)',
  crimson_velvet: 'linear-gradient(135deg, #7F1D1D 0%, #B91C1C 60%, #EA580C 100%)',
  obsidian_copper: 'linear-gradient(135deg, #181E24 0%, #2C3540 58%, #A65E42 100%)'
});

export const SHADOW_PRESETS = Object.freeze({
  none: 'none',
  soft: '0 4px 14px rgba(15, 23, 42, 0.08)',
  elevated: '0 10px 26px rgba(15, 23, 42, 0.16)',
  dramatic: '0 18px 42px rgba(15, 23, 42, 0.26)',
  glow: '0 0 0 2px rgba(234, 88, 12, 0.25), 0 10px 24px rgba(234, 88, 12, 0.28)'
});

export const TEXT_SHADOW_PRESETS = Object.freeze({
  none: 'none',
  subtle: '0 1px 2px rgba(0, 0, 0, 0.24)',
  crisp: '0 2px 6px rgba(0, 0, 0, 0.45)',
  hero: '0 4px 16px rgba(0, 0, 0, 0.65)'
});

const ALLOWED_SPRITE_ICONS = new Set([
  'icon-edit', 'icon-search', 'icon-star', 'icon-phone', 'icon-check',
  'icon-arrow-right', 'icon-calendar', 'icon-sparkle', 'icon-tag', 'icon-link'
]);

const ANIMATION_KEYFRAMES_CSS = `
@keyframes ttLoFadeUp{from{opacity:0;transform:translate3d(0,14px,0)}to{opacity:1;transform:translate3d(0,0,0)}}
@keyframes ttLoFadeDown{from{opacity:0;transform:translate3d(0,-14px,0)}to{opacity:1;transform:translate3d(0,0,0)}}
@keyframes ttLoZoomSoft{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:scale(1)}}
@keyframes ttLoSlideLeft{from{opacity:0;transform:translate3d(18px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}
@keyframes ttLoSlideRight{from{opacity:0;transform:translate3d(-18px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}
@keyframes ttLoClipReveal{from{opacity:0;clip-path:inset(0 100% 0 0)}to{opacity:1;clip-path:inset(0 0 0 0)}}
@keyframes ttLoPulseSoft{0%,100%{transform:scale(1)}50%{transform:scale(1.03)}}
@keyframes ttLoFloatY{0%,100%{transform:translate3d(0,0,0)}50%{transform:translate3d(0,-4px,0)}}
@keyframes ttLoBorderGlow{0%,100%{box-shadow:0 0 0 0 rgba(234,88,12,.38)}50%{box-shadow:0 0 0 5px rgba(234,88,12,0)}}
@keyframes ttLoShimmer{0%{filter:brightness(1)}50%{filter:brightness(1.12)}100%{filter:brightness(1)}}
.tt-lo-ico{width:1em;height:1em;vertical-align:-0.14em;flex-shrink:0;pointer-events:none}
.tt-lo-ico-left{margin-right:.35em}
.tt-lo-ico-right{margin-left:.35em}
.tt-lo-ribbon{position:absolute;top:10px;right:10px;z-index:4;padding:.2rem .55rem;border-radius:999px;font-size:.68rem;font-weight:800;letter-spacing:.02em;color:#FFFFFF;background:#EA580C;box-shadow:0 3px 10px rgba(0,0,0,.22);pointer-events:none}
@media (prefers-reduced-motion:reduce){
  [data-tt-slot],[data-tt-scope]{animation:none !important;transition:none !important}
}
`;

export function isSafeModeDesignRequested(loc = globalThis.location) {
  try {
    if (!loc || !loc.search) return false;
    const sp = new URLSearchParams(loc.search);
    return sp.get('safe_design') === '1' || sp.get('safe_design') === 'true';
  } catch (_) {
    return false;
  }
}

export function cssEscapeIdent(raw) {
  const s = String(raw ?? '');
  if (globalThis.CSS && typeof globalThis.CSS.escape === 'function') {
    return globalThis.CSS.escape(s);
  }
  return s.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch.codePointAt(0).toString(16)} `);
}

function escAttrVal(raw) {
  return String(raw ?? '').replace(/[^a-zA-Z0-9_.-]/g, (ch) => `\\${ch.codePointAt(0).toString(16)} `);
}

export function makeGroupKey(scope, slot) {
  return `${String(scope || 'global').trim()}::${String(slot || '').trim()}`;
}

export function makeItemKey(scope, slot, entityId) {
  return `${String(scope || 'global').trim()}::${String(slot || '').trim()}::${String(entityId || '').trim()}`;
}

export function parseLayerKey(key) {
  const parts = String(key || '').split('::');
  if (parts.length >= 3 && parts[2]) {
    return { kind: 'item', scope: parts[0], slot: parts[1], entityId: parts.slice(2).join('::') };
  }
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { kind: 'group', scope: parts[0], slot: parts[1], entityId: '' };
  }
  return null;
}

export function isPriceProtectedElement(el) {
  if (!el || typeof el.closest !== 'function') return false;
  if (el.hasAttribute?.('data-tt-sheet-locked') || el.hasAttribute?.('data-base-price')) return true;
  if (el.classList?.contains('tt-price-cell') || el.classList?.contains('tt-ticket-mirror-box')) return true;
  if (el.closest('[data-tt-sheet-locked], .tt-price-cell, [data-base-price], .tt-sheet-mirror-wrap')) return true;
  if (typeof el.querySelector === 'function' && el.querySelector('[data-tt-sheet-locked], .tt-sheet-mirror-wrap')) {
    return true;
  }
  return false;
}

export function normalizeDesignSchemaV65(rawDesign = {}) {
  const d = (rawDesign && typeof rawDesign === 'object') ? structuredClone(rawDesign) : {};
  const lo = (d.layerOverrides && typeof d.layerOverrides === 'object') ? d.layerOverrides : {};
  d.layerOverrides = {
    groups: (lo.groups && typeof lo.groups === 'object' && !Array.isArray(lo.groups)) ? lo.groups : {},
    items: (lo.items && typeof lo.items === 'object' && !Array.isArray(lo.items)) ? lo.items : {}
  };
  d.dynamicZones = (d.dynamicZones && typeof d.dynamicZones === 'object' && !Array.isArray(d.dynamicZones)) ? d.dynamicZones : {};
  d.zones = (d.zones && typeof d.zones === 'object' && !Array.isArray(d.zones)) ? d.zones : {};
  d.homeBanners = Array.isArray(d.homeBanners) ? d.homeBanners : [];
  d.heroSlides = Array.isArray(d.heroSlides) ? d.heroSlides : [];
  d.hotelMedia = (d.hotelMedia && typeof d.hotelMedia === 'object') ? d.hotelMedia : {};
  d.history = Array.isArray(d.history) ? d.history : [];
  d.historyIndex = Array.isArray(d.historyIndex) ? d.historyIndex : [];
  d.designRev = Math.max(1, Number(d.designRev || 1));
  return d;
}

/* ===== Strict CSS Value Sanitizers (Zero CSS Injection) ===== */
const HEX_OR_RGBA_RE = /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|1\.0+|0?\.\d+))?\s*\)|var\(--tt-[a-z0-9-]+\))$/;

export function safeCssColor(val) {
  const s = String(val || '').trim();
  return HEX_OR_RGBA_RE.test(s) ? s : '';
}

function safeColor(val) {
  return safeCssColor(val);
}

export function sanitizeFieldStyle(rawStyle = {}) {
  if (!rawStyle || typeof rawStyle !== 'object') return {};
  const out = {};
  const col = safeCssColor(rawStyle.color || rawStyle.col);
  if (col) out.color = col;
  const bg = safeCssColor(rawStyle.backgroundColor || rawStyle.badgeBg || rawStyle.bg);
  if (bg) out.backgroundColor = bg;
  const ffRaw = String(rawStyle.fontFamily || rawStyle.ff || rawStyle.font || '').trim();
  const ffNorm = resolveLayerFontToken(ffRaw);
  if (ffNorm) out.fontFamily = ffNorm;
  return out;
}

export function sanitizeFieldStyles(rawMap = {}) {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return {};
  const out = {};
  for (const [k, v] of Object.entries(rawMap)) {
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k)) continue;
    const clean = sanitizeFieldStyle(v);
    if (Object.keys(clean).length > 0) out[k] = clean;
  }
  return out;
}

function safeBg(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (GRADIENT_PRESETS[s]) return GRADIENT_PRESETS[s];
  return safeColor(s);
}

function clampNum(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function compileRuleProps(ov = {}) {
  if (!ov || typeof ov !== 'object') return { base: '', mobile: '', hover: '' };
  const decl = [];
  const mobDecl = [];
  const hovDecl = [];

  // Visibility (safeVisGuard enforced at DOM level via :not([data-tt-price-guard]))
  if (ov.vis === 'hidden') {
    decl.push('display:none !important');
  }

  // Typography
  const ffToken = String(ov.ff || ov.fontFamily || ov.font || '').trim();
  if (ffToken && FONT_FAMILY_TOKENS[ffToken]) {
    decl.push(`font-family:${FONT_FAMILY_TOKENS[ffToken]} !important`);
  }
  const fsD = clampNum(ov.fsD, 11, 56);
  const fsM = clampNum(ov.fsM, 11, 32);
  if (fsD !== null && fsM !== null) {
    const lo = Math.min(fsM, fsD);
    const hi = Math.max(fsM, fsD);
    decl.push(`font-size:clamp(${lo}px, 2.2vw, ${hi}px) !important`);
    mobDecl.push(`font-size:${fsM}px !important`);
  } else if (fsD !== null) {
    decl.push(`font-size:${fsD}px !important`);
  } else if (fsM !== null) {
    mobDecl.push(`font-size:${fsM}px !important`);
  }
  const fw = clampNum(ov.fw, 300, 900);
  if (fw !== null) decl.push(`font-weight:${Math.round(fw / 100) * 100} !important`);
  if (ov.it === true) decl.push('font-style:italic !important');
  else if (ov.it === false) decl.push('font-style:normal !important');
  if (['none', 'underline', 'line-through'].includes(ov.dec)) decl.push(`text-decoration:${ov.dec} !important`);
  if (['none', 'uppercase', 'capitalize', 'lowercase'].includes(ov.case)) decl.push(`text-transform:${ov.case} !important`);
  if (['left', 'center', 'right', 'justify'].includes(ov.ta)) decl.push(`text-align:${ov.ta} !important`);
  const lh = clampNum(ov.lh, 1.0, 2.4);
  if (lh !== null) decl.push(`line-height:${Number(lh.toFixed(2))} !important`);
  const ls = clampNum(ov.ls, -0.04, 0.3);
  if (ls !== null) decl.push(`letter-spacing:${Number(ls.toFixed(3))}em !important`);
  const maxW = clampNum(ov.maxW, 16, 100);
  if (maxW !== null) decl.push(`max-width:${Math.round(maxW)}ch !important`);
  const clampLines = clampNum(ov.clamp, 1, 6);
  if (clampLines !== null) {
    decl.push('display:-webkit-box !important', '-webkit-box-orient:vertical !important', `-webkit-line-clamp:${Math.round(clampLines)} !important`, 'overflow:hidden !important');
  }
  if (ov.ws === 'nowrap') decl.push('white-space:nowrap !important');
  else if (ov.ws === 'normal') decl.push('white-space:normal !important');

  // Colors, Gradient Text, Background & Borders
  const col = safeColor(ov.col || ov.color);
  if (ov.gradTxt && GRADIENT_PRESETS[ov.gradTxt]) {
    decl.push(`background:${GRADIENT_PRESETS[ov.gradTxt]} !important`, '-webkit-background-clip:text !important', 'background-clip:text !important', 'color:transparent !important');
  } else if (col) {
    decl.push(`color:${col} !important`);
  }
  const bg = safeBg(ov.bg || ov.backgroundColor || ov.badgeBg);
  if (bg && !ov.gradTxt) {
    decl.push(`background:${bg} !important`);
    if (!ov.bdCol && ov.bdW === undefined && !ov.bdSt) decl.push('border-color:transparent !important');
  }
  if (ov.tShd && TEXT_SHADOW_PRESETS[ov.tShd]) {
    decl.push(`text-shadow:${TEXT_SHADOW_PRESETS[ov.tShd]} !important`);
  }

  const bdW = clampNum(ov.bdW, 0, 6);
  const bdSt = ['solid', 'dashed', 'double', 'none'].includes(ov.bdSt) ? ov.bdSt : 'solid';
  const bdCol = safeColor(ov.bdCol);
  if (bdW !== null) decl.push(`border-width:${bdW}px !important`, `border-style:${bdW === 0 ? 'none' : bdSt} !important`);
  if (bdCol) decl.push(`border-color:${bdCol} !important`);

  const rad = clampNum(ov.rad, 0, 999);
  if (rad !== null) decl.push(`border-radius:${rad}px !important`);

  const pX = clampNum(ov.pX, 4, 48);
  const pY = clampNum(ov.pY, 2, 28);
  if (pX !== null) decl.push(`padding-inline:${pX}px !important`);
  if (pY !== null) decl.push(`padding-block:${pY}px !important`);

  const pad = clampNum(ov.pad, 6, 40);
  if (pad !== null) {
    decl.push(`padding:${pad}px !important`);
    if (pad > 20) mobDecl.push('padding:18px !important');
  }
  const gap = clampNum(ov.gap, 2, 32);
  if (gap !== null) decl.push(`gap:${gap}px !important`);
  const mY = clampNum(ov.mY, 0, 56);
  if (mY !== null) decl.push(`margin-block:${mY}px !important`);

  if (ov.shd && SHADOW_PRESETS[ov.shd]) {
    decl.push(`box-shadow:${SHADOW_PRESETS[ov.shd]} !important`);
  }
  if (ov.accSide === 'left' && safeColor(ov.accCol)) {
    decl.push(`border-left:4px solid ${safeColor(ov.accCol)} !important`);
  } else if (ov.accSide === 'top' && safeColor(ov.accCol)) {
    decl.push(`border-top:4px solid ${safeColor(ov.accCol)} !important`);
  }
  const ord = clampNum(ov.ord, -2, 12);
  if (ord !== null) decl.push(`order:${Math.round(ord)} !important`);

  if (ov.wMob === true) mobDecl.push('width:100% !important', 'justify-content:center !important');
  if (ov.dirMob === 'column') mobDecl.push('flex-direction:column !important', 'align-items:stretch !important');

  // Image properties
  if (['cover', 'contain', 'fill'].includes(ov.fit)) decl.push(`object-fit:${ov.fit} !important`);
  const fpX = clampNum(ov.fpX, 0, 100);
  const fpY = clampNum(ov.fpY, 0, 100);
  if (fpX !== null || fpY !== null) {
    decl.push(`object-position:${fpX ?? 50}% ${fpY ?? 50}% !important`);
  }
  const allowedRatios = { auto: 'auto', '21:9': '21/9', '16:5': '16/5', '16:9': '16/9', '16:10': '16/10', '3:2': '3/2', '4:3': '4/3', '1:1': '1/1', '9:16': '9/16' };
  if (ov.ratio && allowedRatios[ov.ratio]) {
    decl.push(`aspect-ratio:${allowedRatios[ov.ratio]} !important`);
  }
  const fltParts = [];
  const fltB = clampNum(ov.fltB, 70, 130);
  const fltC = clampNum(ov.fltC, 70, 130);
  const fltS = clampNum(ov.fltS, 60, 140);
  if (fltB !== null && fltB !== 100) fltParts.push(`brightness(${fltB}%)`);
  if (fltC !== null && fltC !== 100) fltParts.push(`contrast(${fltC}%)`);
  if (fltS !== null && fltS !== 100) fltParts.push(`saturate(${fltS}%)`);
  if (fltParts.length) decl.push(`filter:${fltParts.join(' ')} !important`);

  // Animations (Entrance + Loop)
  const inMap = {
    'fade-up': 'ttLoFadeUp',
    'fade-down': 'ttLoFadeDown',
    'zoom-soft': 'ttLoZoomSoft',
    'slide-left': 'ttLoSlideLeft',
    'slide-right': 'ttLoSlideRight',
    'clip-reveal': 'ttLoClipReveal'
  };
  const loopMap = {
    'pulse-soft': 'ttLoPulseSoft',
    'shimmer-sheen': 'ttLoShimmer',
    'float-y': 'ttLoFloatY',
    'border-glow': 'ttLoBorderGlow'
  };
  const animList = [];
  if (ov.in && inMap[ov.in]) {
    const dur = clampNum(ov.dur, 180, 1400) ?? 480;
    const dly = clampNum(ov.dly, 0, 800) ?? 0;
    animList.push(`${inMap[ov.in]} ${Math.round(dur)}ms cubic-bezier(.22,1,.36,1) ${Math.round(dly)}ms both`);
  }
  if (ov.loop && loopMap[ov.loop]) {
    animList.push(`${loopMap[ov.loop]} 2.8s ease-in-out infinite`);
  }
  if (animList.length) decl.push(`animation:${animList.join(', ')} !important`);

  // Hover & Active interactions
  const hBg = safeBg(ov.hBg);
  const hCol = safeColor(ov.hCol);
  if (hBg) hovDecl.push(`background:${hBg} !important`);
  if (hCol) hovDecl.push(`color:${hCol} !important`);
  if (ov.hov === 'lift-up') {
    decl.push('transition:transform .18s ease, box-shadow .18s ease, filter .18s ease');
    hovDecl.push('transform:translate3d(0,-3px,0) !important');
  } else if (ov.hov === 'scale-102' || ov.hov === 'img-zoom') {
    decl.push('transition:transform .22s ease, filter .18s ease');
    hovDecl.push('transform:scale(1.03) !important');
  } else if (ov.hov === 'brighten') {
    decl.push('transition:filter .18s ease');
    hovDecl.push('filter:brightness(1.08) !important');
  }

  return {
    base: decl.join(';'),
    mobile: mobDecl.join(';'),
    hover: hovDecl.join(';'),
    actScale: ov.actScale === true
  };
}

/**
 * Compiles design.layerOverrides into safe CSS rules:
 * - Group rules emit at specificity (0, 2, 0)
 * - Item rules emit at specificity (0, 3, 0) so item overrides naturally beat group rules!
 * - Price-protected nodes ([data-tt-sheet-locked], .tt-price-cell, [data-tt-price-guard="1"]) are excluded from display:none.
 */
export function compileLayerOverridesCss(layerOverrides = {}) {
  const groups = (layerOverrides?.groups && typeof layerOverrides.groups === 'object') ? layerOverrides.groups : {};
  const items = (layerOverrides?.items && typeof layerOverrides.items === 'object') ? layerOverrides.items : {};

  const groupKeys = Object.keys(groups);
  const itemKeys = Object.keys(items);
  if (!groupKeys.length && !itemKeys.length) return '';

  const chunks = [ANIMATION_KEYFRAMES_CSS];
  const mobChunks = [];
  const hovChunks = [];

  const emitFor = (selList, ov) => {
    const compiled = compileRuleProps(ov);
    const guardSuffix = ov?.vis === 'hidden' ? ':not([data-tt-sheet-locked]):not(.tt-price-cell):not([data-tt-price-guard="1"])' : '';
    const joinedSel = selList.map((s) => `${s}${guardSuffix}`).join(',');
    if (compiled.base) chunks.push(`${joinedSel}{${compiled.base}}`);
    if (compiled.actScale) chunks.push(`${selList.map((s) => `${s}:active`).join(',')}{transform:scale(.97) !important}`);
    if (compiled.mobile) mobChunks.push(`${joinedSel}{${compiled.mobile}}`);
    if (compiled.hover) hovChunks.push(`${selList.map((s) => `${s}:hover`).join(',')}{${compiled.hover}}`);
  };

  // 1. Groups — exact specificity (0, 2, 0)
  for (const gKey of groupKeys) {
    const parsed = parseLayerKey(gKey);
    if (!parsed || parsed.kind !== 'group') continue;
    const sc = escAttrVal(parsed.scope);
    const sl = escAttrVal(parsed.slot);
    emitFor([
      `[data-tt-scope="${sc}"][data-tt-slot="${sl}"]`,
      `[data-tt-scope="${sc}"] [data-tt-slot="${sl}"]`
    ], groups[gKey]);
  }

  // 2. Items — exact specificity (0, 3, 0) (strictly beats (0, 2, 0))
  for (const iKey of itemKeys) {
    const parsed = parseLayerKey(iKey);
    if (!parsed || parsed.kind !== 'item' || !parsed.entityId) continue;
    const sc = escAttrVal(parsed.scope);
    const sl = escAttrVal(parsed.slot);
    const eid = escAttrVal(parsed.entityId);
    emitFor([
      `[data-tt-scope="${sc}"][data-tt-entity-id="${eid}"][data-tt-slot="${sl}"]`,
      `[data-tt-scope="${sc}"] [data-tt-entity-id="${eid}"][data-tt-slot="${sl}"]`,
      `[data-tt-scope="${sc}"] [data-tt-entity-id="${eid}"] [data-tt-slot="${sl}"]`
    ], items[iKey]);
  }

  if (hovChunks.length) {
    chunks.push(`@media (hover:hover){${hovChunks.join('')}}`);
  }
  if (mobChunks.length) {
    chunks.push(`@media (max-width:639px){${mobChunks.join('')}}`);
  }
  return chunks.join('\n');
}

export function compileBannerFieldStylesCss(design = {}) {
  if (!design || typeof design !== 'object') return '';
  const chunks = [];
  const pushFieldRule = (selector, rawStyle, fallbackBg = '') => {
    const clean = sanitizeFieldStyle({
      ...(rawStyle || {}),
      backgroundColor: rawStyle?.backgroundColor || rawStyle?.badgeBg || fallbackBg
    });
    const decl = [];
    if (clean.color) decl.push(`color:${clean.color} !important`);
    if (clean.backgroundColor) {
      decl.push(`background:${clean.backgroundColor} !important`, `background-color:${clean.backgroundColor} !important`, 'border-color:transparent !important');
    }
    if (clean.fontFamily && FONT_FAMILY_TOKENS[clean.fontFamily]) {
      decl.push(`font-family:${FONT_FAMILY_TOKENS[clean.fontFamily]} !important`);
    }
    if (decl.length) chunks.push(`${selector}{${decl.join(';')}}`);
  };

  if (Array.isArray(design.homeBanners)) {
    const fieldSelMap = {
      title: '.tt-hb-title',
      subtitle: '.tt-hb-desc',
      badge: '.tt-hb-badge',
      ctaText: '.tt-hb-cta'
    };
    for (const b of design.homeBanners) {
      if (!b || !b.id) continue;
      const bid = escAttrVal(b.id);
      const fs = (b.fieldStyles && typeof b.fieldStyles === 'object') ? b.fieldStyles : {};
      for (const [fk, subSel] of Object.entries(fieldSelMap)) {
        const fbBg = fk === 'badge' ? (b.badgeBg || '') : '';
        if (fs[fk] || fbBg) {
          pushFieldRule(`[data-tt-banner-slot="${bid}"] ${subSel}`, fs[fk], fbBg);
        }
      }
    }
  }

  if (Array.isArray(design.heroSlides)) {
    const slideSelMap = {
      badge: '.tt-slide-badge',
      title: 'h2',
      subtitle: 'p',
      ctaText: '.tt-slide-cta'
    };
    design.heroSlides.forEach((sl, idx) => {
      if (!sl || typeof sl !== 'object') return;
      const sid = escAttrVal(sl.id || `slide_${idx}`);
      const fs = (sl.fieldStyles && typeof sl.fieldStyles === 'object') ? sl.fieldStyles : {};
      for (const [fk, subSel] of Object.entries(slideSelMap)) {
        const fbBg = fk === 'badge' ? (sl.badgeBg || '') : '';
        if (fs[fk] || fbBg) {
          pushFieldRule(`.tt-slide[data-tt-entity-id="${sid}"] ${subSel}`, fs[fk], fbBg);
        }
      }
    });
  }

  return chunks.join('\n');
}

function collectLayerOverrideFontTokens(layerOverrides = {}, design = null) {
  const tokens = new Set();
  const scanMap = (m) => {
    if (!m || typeof m !== 'object') return;
    for (const ov of Object.values(m)) {
      if (!ov || typeof ov !== 'object') continue;
      const t = ov.ff || ov.fontFamily || ov.font || '';
      if (t) tokens.add(t);
    }
  };
  scanMap(layerOverrides?.groups);
  scanMap(layerOverrides?.items);
  if (design && typeof design === 'object') {
    for (const t of collectDesignFontTokens(design)) tokens.add(t);
  }
  return Array.from(tokens);
}

const STABLE_LANDMARK_SLOTS = [
  ['#p4-quote', 'stay', [['.entry-home', 'stay-banner'], ['.entry-home h1', 'stay-title'], ['[data-tt-stay-combo-bar="1"]', 'stay-mode-bar']]],
  ['#p4-filters', 'catalog', [['.section-head', 'catalog-head'], ['.section-head h1', 'catalog-title']]],
  ['#p4-detail', 'hotel-detail', [['.property-cover', 'detail-cover'], ['#p4-name', 'detail-title']]]
];

export function ensureStableLandmarkSlots(doc = globalThis.document) {
  if (!doc || typeof doc.querySelector !== 'function') return;
  for (const [rootSel, scopeId, slots] of STABLE_LANDMARK_SLOTS) {
    const root = doc.querySelector(rootSel);
    if (!root) continue;
    if (!root.hasAttribute('data-tt-scope')) root.setAttribute('data-tt-scope', scopeId);
    for (const [sel, slotId] of slots) {
      const node = root.querySelector(sel);
      if (node && !node.hasAttribute('data-tt-slot')) node.setAttribute('data-tt-slot', slotId);
    }
  }
}

export function mountCompiledLayerCss(layerOverrides = {}, { doc = globalThis.document, forceDisable = false, design = null } = {}) {
  if (!doc || !doc.head) return null;
  ensureStableLandmarkSlots(doc);
  let styleEl = doc.getElementById('tt-ve-compiled-css');
  if (forceDisable || isSafeModeDesignRequested()) {
    if (styleEl) styleEl.textContent = '';
    return styleEl;
  }
  const fontTokens = collectLayerOverrideFontTokens(layerOverrides, design);
  if (fontTokens.length) {
    ensureFontsLoaded(fontTokens, doc);
  }
  const baseCss = compileLayerOverridesCss(layerOverrides);
  const bannerCss = design ? compileBannerFieldStylesCss(design) : '';
  const css = [baseCss, bannerCss].filter(Boolean).join('\n');
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = 'tt-ve-compiled-css';
    doc.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== css) {
    styleEl.textContent = css;
  }
  return styleEl;
}

/* ===== Sanitized Inline Text (Allows only safe B, I, U, STRONG, EM, BR) ===== */
export function sanitizeInlineLayerText(raw, domPurify = null) {
  const input = String(raw ?? '');
  if (!input) return '';
  if (!/[<&]/.test(input)) return input;
  const pur = domPurify || globalThis.DOMPurify || null;
  if (pur && typeof pur.sanitize === 'function') {
    return pur.sanitize(input, {
      ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'br', 'span'],
      ALLOWED_ATTR: [],
      ALLOW_DATA_ATTR: false
    });
  }
  return input
    .replace(/<(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?([a-z0-9]+)(\s[^>]*)?>/gi, (m, tag) => {
      const t = String(tag).toLowerCase();
      if (!['b', 'strong', 'i', 'em', 'u', 'br'].includes(t)) return '';
      if (t === 'br') return '<br>';
      return m.startsWith('</') ? `</${t}>` : `<${t}>`;
    });
}

function safeActionHref(type, target) {
  const t = String(target || '').trim();
  if (!t) return '';
  if (/^(?:javascript|vbscript|data):/i.test(t)) return '';
  if (type === 'tel') {
    const clean = t.replace(/[^\d+]/g, '');
    return clean ? `tel:${clean}` : '';
  }
  if (type === 'zalo') {
    if (/^https:\/\/zalo\.me\//i.test(t)) return t;
    const digits = t.replace(/\D/g, '');
    return digits ? `https://zalo.me/${digits}` : '';
  }
  if (type === 'url') {
    if (/^(?:https?:\/\/|mailto:|tel:|#)/i.test(t)) return t;
    return '';
  }
  return t;
}

let installedCaptureDoc = null;
let currentNavigateHandler = null;

/**
 * Capture-phase click interceptor for overridden deep-links/actions on dynamic buttons/cards.
 * Uses dynamic property el._ttActConfig so resetting el._ttActConfig = null immediately restores native onclick!
 */
export function ensureLayerActionCaptureInstalled({ doc = globalThis.document, onNavigate = null } = {}) {
  if (typeof onNavigate === 'function') currentNavigateHandler = onNavigate;
  if (!doc || installedCaptureDoc === doc) return;
  installedCaptureDoc = doc;

  doc.addEventListener('click', (ev) => {
    if (isSafeModeDesignRequested()) return;
    // When VisualEditor is actively in Edit Mode, let the editor intercept clicks for layer selection
    if (doc.body?.classList?.contains('tt-ve-editing')) return;
    const targetEl = ev.target?.closest?.('[data-tt-act-override="1"]');
    if (!targetEl) return;
    const cfg = targetEl._ttActConfig;
    if (!cfg || cfg.mode !== 'override' || !cfg.type) return;

    ev.preventDefault();
    ev.stopImmediatePropagation();

    const type = String(cfg.type);
    const val = String(cfg.target || '').trim();
    const nav = currentNavigateHandler;

    if (type === 'hotel' && val) {
      nav?.({ type: 'hotel', target: val });
    } else if (type === 'tab' && val) {
      nav?.({ type: 'tab', target: val });
    } else if (type === 'ticket' && val) {
      nav?.({ type: 'ticket', target: val });
    } else if (type === 'landtour' && val) {
      nav?.({ type: 'landtour', target: val });
    } else if (type === 'voucher') {
      nav?.({ type: 'voucher', target: val || 'voucher' });
    } else if (type === 'copy' && val) {
      if (nav) nav({ type: 'copy', target: val });
      else try { globalThis.navigator?.clipboard?.writeText?.(val); } catch (_) {}
    } else if (type === 'tel' || type === 'zalo' || type === 'url') {
      const href = safeActionHref(type, val);
      if (!href) return;
      if (type === 'tel') {
        globalThis.location.href = href;
      } else if (cfg.blank !== false) {
        globalThis.open?.(href, '_blank', 'noopener,noreferrer');
      } else {
        globalThis.location.href = href;
      }
    }
  }, true);
}

export function resetElementStructuralOriginal(el) {
  if (!el) return;
  const orig = el._ttOrig;
  if (orig) {
    if (orig.hasHtml && el.tagName !== 'IMG') el.innerHTML = orig.html;
    if (orig.hasSrc && el.tagName === 'IMG') {
      el.src = orig.src;
      el.alt = orig.alt;
    }
  }
  el._ttActConfig = null;
  el.removeAttribute?.('data-tt-act-override');
  const rib = el.querySelector?.(':scope > .tt-lo-ribbon');
  if (rib) rib.remove();
}

/**
 * Synchronously hydrates structural overrides (text, SVG icon, image src/alt, badge, ribbon, el._ttActConfig)
 * right after DOM render before browser paint.
 */
export function applyStructuralOverrides(rootEl, layerOverrides = {}, { scope = '', domPurify = null } = {}) {
  if (!rootEl || isSafeModeDesignRequested()) return;
  ensureStableLandmarkSlots(rootEl.ownerDocument || globalThis.document);
  const groups = (layerOverrides?.groups && typeof layerOverrides.groups === 'object') ? layerOverrides.groups : {};
  const items = (layerOverrides?.items && typeof layerOverrides.items === 'object') ? layerOverrides.items : {};
  const hasAny = Object.keys(groups).length > 0 || Object.keys(items).length > 0;

  const nodes = [];
  if (rootEl.hasAttribute?.('data-tt-slot')) nodes.push(rootEl);
  if (typeof rootEl.querySelectorAll === 'function') {
    for (const n of rootEl.querySelectorAll('[data-tt-slot]')) nodes.push(n);
  }

  for (const el of nodes) {
    const protectedNode = isPriceProtectedElement(el);
    if (protectedNode) {
      el.setAttribute('data-tt-price-guard', '1');
    }
    if (!hasAny) {
      if (el._ttOrig || el._ttActConfig) resetElementStructuralOriginal(el);
      continue;
    }

    const slot = el.getAttribute('data-tt-slot') || '';
    if (!slot) continue;
    const scopeEl = el.closest?.('[data-tt-scope]');
    const effScope = String(scopeEl?.getAttribute('data-tt-scope') || scope || 'global');
    const entityEl = el.closest?.('[data-tt-entity-id]');
    const entityId = String(entityEl?.getAttribute('data-tt-entity-id') || '');

    const gOv = groups[makeGroupKey(effScope, slot)] || null;
    const iOv = entityId ? (items[makeItemKey(effScope, slot, entityId)] || null) : null;

    if (!gOv && !iOv) {
      if (el._ttOrig || el._ttActConfig) resetElementStructuralOriginal(el);
      continue;
    }

    const merged = { ...(gOv || {}), ...(iOv || {}) };
    if (gOv?.act || iOv?.act) {
      merged.act = { ...(gOv?.act || {}), ...(iOv?.act || {}) };
    }

    // Snapshot original DOM content once for instant live Reset without F5
    if (!el._ttOrig) {
      el._ttOrig = el.tagName === 'IMG'
        ? { hasSrc: true, src: el.getAttribute('src') || '', alt: el.getAttribute('alt') || '' }
        : { hasHtml: true, html: el.innerHTML };
    }

    // 1. Text & SVG Icon ( strictly forbidden on price-protected nodes! )
    if (!protectedNode && el.tagName !== 'IMG' && (merged.txt !== undefined || merged.ico)) {
      const baseHtml = merged.txt !== undefined && merged.txt !== ''
        ? sanitizeInlineLayerText(merged.txt, domPurify)
        : (el._ttOrig?.html ?? el.innerHTML);
      const icoId = ALLOWED_SPRITE_ICONS.has(merged.ico) ? merged.ico : '';
      if (icoId) {
        const icoPos = merged.icoPos === 'right' ? 'right' : 'left';
        const svgHtml = `<svg class="tt-lo-ico tt-lo-ico-${icoPos}" aria-hidden="true"><use href="./assets/icons/sprite.svg#${icoId}"></use></svg>`;
        el.innerHTML = icoPos === 'right' ? `${baseHtml}${svgHtml}` : `${svgHtml}${baseHtml}`;
      } else if (merged.txt !== undefined) {
        el.innerHTML = baseHtml;
      }
    }

    // 2. Image src / alt / badge
    if (el.tagName === 'IMG') {
      if (merged.src) {
        const cleanSrc = normalizeMediaUrl(merged.src);
        if (cleanSrc && !cleanSrc.startsWith('data:image/') || (cleanSrc && cleanSrc.length <= MAX_INLINE_DATA_URL_LEN)) {
          el.src = cleanSrc;
        }
      } else if (el._ttOrig?.hasSrc) {
        el.src = el._ttOrig.src;
      }
      if (merged.alt !== undefined) el.alt = String(merged.alt || '');
    }

    // Corner badge text & background override if parent thumb has .tt-lt-kind or .tt-hb-badge
    if ((merged.badgeTxt !== undefined || merged.badgeBg !== undefined || merged.badgeCol !== undefined) && !protectedNode) {
      const hostThumb = el.tagName === 'IMG' ? el.parentElement : el;
      const badgeNode = hostThumb?.querySelector?.('.tt-lt-kind, .tt-hb-badge')
        || (el.classList?.contains?.('tt-hb-badge') ? el : null);
      if (badgeNode) {
        if (merged.badgeTxt !== undefined && String(merged.badgeTxt).trim()) {
          badgeNode.textContent = String(merged.badgeTxt).trim().slice(0, 28);
        }
        const bCol = safeColor(merged.badgeBg || merged.badgeCol);
        if (bCol) {
          badgeNode.style.background = bCol;
          badgeNode.style.backgroundColor = bCol;
        }
      }
    }

    // Card ribbon badge
    const oldRib = el.querySelector?.(':scope > .tt-lo-ribbon');
    if (oldRib) oldRib.remove();
    if (merged.ribbonTxt && !protectedNode && el.tagName !== 'IMG') {
      const rib = el.ownerDocument.createElement('span');
      rib.className = 'tt-lo-ribbon';
      rib.textContent = String(merged.ribbonTxt).trim().slice(0, 20);
      const rCol = safeColor(merged.ribbonCol);
      if (rCol) rib.style.background = rCol;
      if (globalThis.getComputedStyle?.(el)?.position === 'static') {
        el.style.position = 'relative';
      }
      el.appendChild(rib);
    }

    // 3. Action / Deep-Link capture override
    if (merged.act && merged.act.mode === 'override' && merged.act.type && !protectedNode) {
      el._ttActConfig = {
        mode: 'override',
        type: String(merged.act.type),
        target: String(merged.act.target || ''),
        blank: merged.act.blank !== false
      };
      el.setAttribute('data-tt-act-override', '1');
    } else {
      el._ttActConfig = null;
      el.removeAttribute('data-tt-act-override');
    }
  }
}

/* ===== Firestore 1 MiB Quota Guard & Oversized Base64 Blocker ===== */
function containsOversizedDataUrl(obj) {
  if (!obj) return false;
  if (typeof obj === 'string') {
    return obj.startsWith('data:') && obj.length > MAX_INLINE_DATA_URL_LEN;
  }
  if (Array.isArray(obj)) {
    return obj.some(containsOversizedDataUrl);
  }
  if (typeof obj === 'object') {
    for (const k of Object.keys(obj)) {
      if (containsOversizedDataUrl(obj[k])) return true;
    }
  }
  return false;
}

export function checkDesignPayloadBudget(design) {
  const json = JSON.stringify(design || {});
  const bytes = typeof TextEncoder === 'function' ? new TextEncoder().encode(json).length : json.length;
  const hasOversizedDataUrl = containsOversizedDataUrl(design?.layerOverrides)
    || containsOversizedDataUrl(design?.dynamicZones)
    || containsOversizedDataUrl(design?.zones);

  if (hasOversizedDataUrl) {
    return {
      ok: false,
      bytes,
      warnYellow: bytes > DESIGN_WARN_BYTES,
      blockedRed: true,
      hasOversizedDataUrl: true,
      message: 'Phát hiện chuỗi ảnh Base64 thô vượt ngưỡng cho phép (> 42 KB). Vui lòng tải ảnh qua kho lưu trữ WebP/GIF hoặc dán URL HTTPS.'
    };
  }
  if (bytes > DESIGN_MAX_BYTES) {
    return {
      ok: false,
      bytes,
      warnYellow: true,
      blockedRed: true,
      hasOversizedDataUrl: false,
      message: `Dung lượng cấu hình giao diện (${Math.round(bytes / 1024)} KB) vượt ngưỡng an toàn 750 KB của Firestore. Vui lòng dọn bớt các khối hoặc lịch sử cũ.`
    };
  }
  return {
    ok: true,
    bytes,
    warnYellow: bytes > DESIGN_WARN_BYTES,
    blockedRed: false,
    hasOversizedDataUrl: false,
    message: bytes > DESIGN_WARN_BYTES
      ? `Lưu ý: Cấu hình giao diện đang đạt ${Math.round(bytes / 1024)} KB (> 300 KB).`
      : ''
  };
}

/* ===== Key-Level 3-Way Rebase (Multi-Admin Safe Merge) ===== */
function stableStr(v) {
  return JSON.stringify(v === undefined ? null : v);
}

function mergeDict3Way(baseObj = {}, localObj = {}, serverObj = {}, prefix = '', conflictKeys = []) {
  const allKeys = new Set([...Object.keys(baseObj || {}), ...Object.keys(localObj || {}), ...Object.keys(serverObj || {})]);
  const out = {};
  for (const k of allKeys) {
    const bStr = stableStr(baseObj?.[k]);
    const lStr = stableStr(localObj?.[k]);
    const sStr = stableStr(serverObj?.[k]);
    if (lStr === bStr) {
      // Local didn't touch key k -> keep server's version
      if (serverObj && Object.prototype.hasOwnProperty.call(serverObj, k)) out[k] = structuredClone(serverObj[k]);
    } else if (sStr === bStr || lStr === sStr) {
      // Server didn't touch key k (or made identical change) -> apply local's change
      if (localObj && Object.prototype.hasOwnProperty.call(localObj, k)) out[k] = structuredClone(localObj[k]);
    } else {
      // True collision on exact same key -> prefer local when forced, record conflict key
      conflictKeys.push(prefix ? `${prefix}.${k}` : k);
      if (localObj && Object.prototype.hasOwnProperty.call(localObj, k)) out[k] = structuredClone(localObj[k]);
    }
  }
  return out;
}

export function rebaseDesignKeyLevel3Way(baseDesign, localDesign, serverDesign) {
  const b = normalizeDesignSchemaV65(baseDesign);
  const l = normalizeDesignSchemaV65(localDesign);
  const s = normalizeDesignSchemaV65(serverDesign);
  const conflictKeys = [];

  const merged = structuredClone(s);
  merged.theme = mergeDict3Way(b.theme, l.theme, s.theme, 'theme', conflictKeys);
  merged.zones = mergeDict3Way(b.zones, l.zones, s.zones, 'zones', conflictKeys);
  merged.dynamicZones = mergeDict3Way(b.dynamicZones, l.dynamicZones, s.dynamicZones, 'dynamicZones', conflictKeys);
  merged.hotelMedia = mergeDict3Way(b.hotelMedia, l.hotelMedia, s.hotelMedia, 'hotelMedia', conflictKeys);
  merged.layerOverrides = {
    groups: mergeDict3Way(b.layerOverrides.groups, l.layerOverrides.groups, s.layerOverrides.groups, 'layerOverrides.groups', conflictKeys),
    items: mergeDict3Way(b.layerOverrides.items, l.layerOverrides.items, s.layerOverrides.items, 'layerOverrides.items', conflictKeys)
  };

  for (const scalar of ['heroEnabled', 'heroEffect', 'heroAutoplayMs', 'heroSlides', 'homeBanners', 'sheetBaseUrl']) {
    const bS = stableStr(b[scalar]);
    const lS = stableStr(l[scalar]);
    const sS = stableStr(s[scalar]);
    if (lS !== bS) {
      if (sS !== bS && sS !== lS) conflictKeys.push(scalar);
      merged[scalar] = structuredClone(l[scalar]);
    }
  }

  return {
    ok: conflictKeys.length === 0,
    conflictKeys,
    merged
  };
}
