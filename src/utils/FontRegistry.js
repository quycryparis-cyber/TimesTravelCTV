/* TimesTravelCTV v6.8.0 — Self-Hosted Vietnamese Font Registry (8 WOFF2 + 2 System Fonts)
 * Zero-CDN, lazy @font-face injection into <style id="tt-lazy-fonts">, Zero-Emoji, ESLint clean.
 */

const VIETNAMESE_UNICODE_RANGE = 'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB';
const LATIN_UNICODE_RANGE = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';

function makeWebFontFiles(slug) {
  return Object.freeze([
    Object.freeze({ weight: 400, subset: 'vietnamese', path: `./assets/vendor/fonts/${slug}-400-vietnamese.woff2`, unicodeRange: VIETNAMESE_UNICODE_RANGE }),
    Object.freeze({ weight: 400, subset: 'latin', path: `./assets/vendor/fonts/${slug}-400-latin.woff2`, unicodeRange: LATIN_UNICODE_RANGE }),
    Object.freeze({ weight: 700, subset: 'vietnamese', path: `./assets/vendor/fonts/${slug}-700-vietnamese.woff2`, unicodeRange: VIETNAMESE_UNICODE_RANGE }),
    Object.freeze({ weight: 700, subset: 'latin', path: `./assets/vendor/fonts/${slug}-700-latin.woff2`, unicodeRange: LATIN_UNICODE_RANGE })
  ]);
}

export const VN_FONT_CATALOG = Object.freeze([
  Object.freeze({
    id: 'be_vietnam_pro',
    slug: 'be-vietnam-pro',
    label: 'Be Vietnam Pro',
    family: "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    faceName: 'Be Vietnam Pro',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('be-vietnam-pro')
  }),
  Object.freeze({
    id: 'playfair_display',
    slug: 'playfair-display',
    label: 'Playfair Display',
    family: "'Playfair Display', Georgia, 'Times New Roman', serif",
    faceName: 'Playfair Display',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('playfair-display')
  }),
  Object.freeze({
    id: 'inter',
    slug: 'inter',
    label: 'Inter',
    family: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    faceName: 'Inter',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('inter')
  }),
  Object.freeze({
    id: 'lora',
    slug: 'lora',
    label: 'Lora',
    family: "'Lora', Georgia, 'Times New Roman', serif",
    faceName: 'Lora',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('lora')
  }),
  Object.freeze({
    id: 'montserrat',
    slug: 'montserrat',
    label: 'Montserrat',
    family: "'Montserrat', 'Segoe UI', Roboto, sans-serif",
    faceName: 'Montserrat',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('montserrat')
  }),
  Object.freeze({
    id: 'merriweather',
    slug: 'merriweather',
    label: 'Merriweather',
    family: "'Merriweather', Georgia, 'Times New Roman', serif",
    faceName: 'Merriweather',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('merriweather')
  }),
  Object.freeze({
    id: 'roboto',
    slug: 'roboto',
    label: 'Roboto',
    family: "'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    faceName: 'Roboto',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('roboto')
  }),
  Object.freeze({
    id: 'nunito',
    slug: 'nunito',
    label: 'Nunito',
    family: "'Nunito', 'Segoe UI', Roboto, sans-serif",
    faceName: 'Nunito',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: false,
    files: makeWebFontFiles('nunito')
  }),
  Object.freeze({
    id: 'georgia',
    slug: 'georgia',
    label: 'Georgia (Hệ thống)',
    family: "Georgia, 'Times New Roman', serif",
    faceName: 'Georgia',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: true,
    files: Object.freeze([])
  }),
  Object.freeze({
    id: 'mono',
    slug: 'mono',
    label: 'Monospace (Hệ thống)',
    family: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
    faceName: 'monospace',
    weights: Object.freeze([400, 700]),
    subsets: Object.freeze(['vietnamese', 'latin']),
    system: true,
    files: Object.freeze([])
  })
]);

export const LEGACY_FONT_ALIASES = Object.freeze({
  default: 'be_vietnam_pro',
  sans: 'be_vietnam_pro',
  serif: 'playfair_display',
  rounded: 'nunito',
  display: 'playfair_display',
  mono: 'mono'
});

const FONT_BY_ID = new Map(VN_FONT_CATALOG.map((f) => [f.id, f]));
const FONT_BY_SLUG = new Map(VN_FONT_CATALOG.map((f) => [f.slug, f]));
const FONT_BY_LABEL = new Map(VN_FONT_CATALOG.map((f) => [f.label.toLowerCase(), f]));
const FONT_BY_FACE = new Map(VN_FONT_CATALOG.map((f) => [f.faceName.toLowerCase(), f]));

function normalizeTokenId(rawToken) {
  const s = String(rawToken || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LEGACY_FONT_ALIASES, low)) {
    return LEGACY_FONT_ALIASES[low];
  }
  const snake = low.replace(/[\s-]+/g, '_');
  if (FONT_BY_ID.has(snake)) return snake;
  if (FONT_BY_SLUG.has(low)) return FONT_BY_SLUG.get(low).id;
  if (FONT_BY_LABEL.has(low)) return FONT_BY_LABEL.get(low).id;
  if (FONT_BY_FACE.has(low)) return FONT_BY_FACE.get(low).id;
  const firstFace = s.split(',')[0].replace(/^['"]|['"]$/g, '').trim().toLowerCase();
  if (FONT_BY_FACE.has(firstFace)) return FONT_BY_FACE.get(firstFace).id;
  if (FONT_BY_ID.has(firstFace.replace(/[\s-]+/g, '_'))) {
    return firstFace.replace(/[\s-]+/g, '_');
  }
  return '';
}

export function resolveFontFamilyStack(token) {
  const id = normalizeTokenId(token);
  if (id && FONT_BY_ID.has(id)) {
    return FONT_BY_ID.get(id).family;
  }
  return FONT_BY_ID.get('be_vietnam_pro').family;
}

function pushWebFontToken(set, rawToken) {
  const id = normalizeTokenId(rawToken);
  if (!id) return;
  const entry = FONT_BY_ID.get(id);
  if (entry && !entry.system) {
    set.add(entry.id);
  }
}

function scanFieldStyles(set, fieldStyles) {
  if (!fieldStyles || typeof fieldStyles !== 'object') return;
  for (const val of Object.values(fieldStyles)) {
    if (!val || typeof val !== 'object') continue;
    if (val.fontFamily) pushWebFontToken(set, val.fontFamily);
    if (val.font) pushWebFontToken(set, val.font);
  }
}

function scanLayerMap(set, mapObj) {
  if (!mapObj || typeof mapObj !== 'object') return;
  for (const ov of Object.values(mapObj)) {
    if (!ov || typeof ov !== 'object') continue;
    if (ov.fontFamily) pushWebFontToken(set, ov.fontFamily);
    if (ov.font) pushWebFontToken(set, ov.font);
    if (ov.style && typeof ov.style === 'object') {
      if (ov.style.fontFamily) pushWebFontToken(set, ov.style.fontFamily);
      if (ov.style.font) pushWebFontToken(set, ov.style.font);
    }
    if (ov.fieldStyles) scanFieldStyles(set, ov.fieldStyles);
  }
}

export function collectDesignFontTokens(design) {
  const found = new Set();
  if (!design || typeof design !== 'object') return [];

  if (Array.isArray(design.homeBanners)) {
    for (const banner of design.homeBanners) {
      if (!banner || typeof banner !== 'object') continue;
      scanFieldStyles(found, banner.fieldStyles);
      if (banner.fontFamily) pushWebFontToken(found, banner.fontFamily);
    }
  }
  if (Array.isArray(design.heroSlides)) {
    for (const slide of design.heroSlides) {
      if (!slide || typeof slide !== 'object') continue;
      scanFieldStyles(found, slide.fieldStyles);
      if (slide.fontFamily) pushWebFontToken(found, slide.fontFamily);
    }
  }
  if (design.layerOverrides && typeof design.layerOverrides === 'object') {
    scanLayerMap(found, design.layerOverrides.groups);
    scanLayerMap(found, design.layerOverrides.items);
  }
  if (design.theme && typeof design.theme === 'object') {
    if (design.theme.fontFamily) pushWebFontToken(found, design.theme.fontFamily);
    if (design.theme.headingFont) pushWebFontToken(found, design.theme.headingFont);
  }
  return Array.from(found);
}

export function ensureFontsLoaded(tokens = [], doc = globalThis.document) {
  const requested = new Set();
  for (const raw of (Array.isArray(tokens) ? tokens : [tokens])) {
    pushWebFontToken(requested, raw);
  }
  const activeIds = Array.from(requested);
  if (!doc || typeof doc.getElementById !== 'function') {
    return activeIds;
  }

  let styleEl = doc.getElementById('tt-lazy-fonts');
  if (!activeIds.length) {
    if (styleEl && !styleEl.getAttribute('data-loaded-fonts')) {
      styleEl.textContent = '';
    }
    return [];
  }

  const prevAttr = styleEl ? String(styleEl.getAttribute('data-loaded-fonts') || '') : '';
  const merged = new Set(prevAttr ? prevAttr.split(',').filter(Boolean) : []);
  for (const id of activeIds) merged.add(id);
  const finalIds = Array.from(merged);

  const rules = [];
  for (const id of finalIds) {
    const entry = FONT_BY_ID.get(id);
    if (!entry || entry.system || !entry.files.length) continue;
    for (const f of entry.files) {
      rules.push(
        `@font-face{font-family:'${entry.faceName}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url('${f.path}') format('woff2');unicode-range:${f.unicodeRange};}`
      );
    }
  }

  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = 'tt-lazy-fonts';
    (doc.head || doc.documentElement || doc.body)?.appendChild(styleEl);
  }
  styleEl.setAttribute('data-loaded-fonts', finalIds.join(','));
  styleEl.textContent = rules.join('\n');
  return finalIds;
}
