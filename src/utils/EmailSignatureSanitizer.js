/**
 * Times Travel CTV v6.11.59 — Shared Zero-Dependency Email Signature HTML Sanitizer & 2-Column Builder
 * Used identically by both Browser (OpsEmailSignatureView / OpsEmailPreviewView) and Cloudflare Edge (opsSchema / ops-email).
 * Zero external imports, Zero Emoji, Zero CDN.
 */

export const MAX_RAW_SIGNATURE_HTML_CHARS = 60000;
export const MAX_CLEAN_SIGNATURE_HTML_CHARS = 32000;

const EMAIL_SIG_ALLOWED_TAGS = new Set([
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'colgroup', 'col',
  'hr', 'font', 'div', 'p', 'br', 'span', 'strong', 'b', 'em', 'i', 'u', 's',
  'a', 'img', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4'
]);

const EMAIL_SIG_VOID_TAGS = new Set(['br', 'img', 'hr', 'col']);

const EMAIL_SIG_ALLOWED_CSS_PROPS = new Set([
  'color', 'background-color', 'background',
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant',
  'text-decoration', 'text-decoration-line', 'text-decoration-color',
  'text-align', 'text-transform', 'line-height', 'letter-spacing',
  'white-space', 'word-break', 'overflow-wrap',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-width', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-style', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-collapse', 'border-spacing', 'border-radius',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
  'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height',
  'vertical-align', 'display', 'table-layout', 'box-sizing', 'list-style', 'list-style-type'
]);

const ALLOWED_DISPLAY_VALUES = new Set([
  'block', 'inline', 'inline-block', 'table', 'table-cell', 'table-row'
]);

const ALLOWED_ALIGN_VALUES = new Set(['left', 'right', 'center', 'justify']);
const ALLOWED_IMG_ALIGN_VALUES = new Set(['left', 'right', 'center', 'top', 'middle', 'bottom']);
const ALLOWED_VALIGN_VALUES = new Set(['top', 'middle', 'bottom', 'baseline']);
const ALLOWED_DIR_VALUES = new Set(['ltr', 'rtl', 'auto']);

function cleanPlainAttrText(raw, maxLen = 200) {
  const s = String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function decodeBasicHtmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : '';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function escapeHtmlAttrValue(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeColorToken(raw) {
  const val = cleanPlainAttrText(decodeBasicHtmlEntities(raw), 48).trim();
  if (!val) return '';
  if (/^#[0-9a-fA-F]{3,6}$/.test(val)) return val;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(val)) return val;
  if (/^[a-zA-Z]{3,24}$/.test(val)) return val.toLowerCase();
  return '';
}

const SIG_FRAME_MAX_PX = 580;

function sanitizeDimensionAttr(raw, { allowPercent = true, maxPx = 1200, clampToPercentAbovePx = 0, clampPxMax = 0 } = {}) {
  const s = cleanPlainAttrText(decodeBasicHtmlEntities(raw), 24).trim();
  if (!s) return '';
  if (allowPercent && /^(\d{1,3})%$/.test(s)) {
    const pct = Number(s.slice(0, -1));
    if (pct >= 1 && pct <= 100) return `${pct}%`;
    return '';
  }
  const m = /^(\d{1,4})(px)?$/i.exec(s);
  if (!m) return '';
  const num = Math.floor(Number(m[1]));
  if (!Number.isFinite(num) || num < 1 || num > maxPx) return '';
  if (clampToPercentAbovePx > 0 && num > clampToPercentAbovePx) {
    return '100%';
  }
  if (clampPxMax > 0 && num > clampPxMax) {
    return String(clampPxMax);
  }
  return String(num);
}

function enforceResponsiveClampStyle(tag, cleanStyle) {
  if (tag !== 'table' && tag !== 'img') return cleanStyle;
  const decls = String(cleanStyle || '')
    .split(';')
    .map((d) => d.trim())
    .filter(Boolean);
  let hasMaxWidth = false;
  let hasHeight = false;
  const next = [];
  for (const decl of decls) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (prop === 'min-width' && tag === 'table') {
      const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(val);
      if (pxMatch && Number(pxMatch[1]) > 200) continue;
    }
    if (prop === 'max-width') {
      const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(val);
      if (tag === 'table') {
        if (!/^(\d{1,3})%$/.test(val) || Number(val.slice(0, -1)) > 100) {
          next.push('max-width: 100%');
          hasMaxWidth = true;
          continue;
        }
      } else if (tag === 'img' && pxMatch && Number(pxMatch[1]) > SIG_FRAME_MAX_PX) {
        next.push('max-width: 100%');
        hasMaxWidth = true;
        continue;
      }
      hasMaxWidth = true;
    }
    if (prop === 'height') {
      hasHeight = true;
    }
    next.push(`${prop}: ${val}`);
  }
  if (!hasMaxWidth) {
    next.push('max-width: 100%');
  }
  if (tag === 'img' && !hasHeight) {
    next.push('height: auto');
  }
  return next.join('; ');
}

function sanitizeSmallIntAttr(raw, min = 0, max = 100) {
  const s = cleanPlainAttrText(decodeBasicHtmlEntities(raw), 12).trim();
  if (!/^\d{1,4}$/.test(s)) return '';
  const n = Math.floor(Number(s));
  if (!Number.isFinite(n) || n < min || n > max) return '';
  return String(n);
}

function sanitizeSignatureStyleAttr(rawStyle) {
  const decoded = decodeBasicHtmlEntities(rawStyle).replace(/[\x00-\x1F\x7F]/g, '');
  if (!decoded.trim()) return '';
  const safePairs = [];
  for (const decl of decoded.split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawProp = decl.slice(0, colonIdx).trim().toLowerCase();
    if (!EMAIL_SIG_ALLOWED_CSS_PROPS.has(rawProp)) continue;
    let val = decl.slice(colonIdx + 1).trim();
    if (!val) continue;
    // Strip !important suffix safely instead of dropping the whole CSS declaration
    val = val.replace(/\s*!\s*important\s*$/i, '').trim();
    if (!val || val.length > 180) continue;
    const valLower = val.toLowerCase().replace(/\s+/g, '');
    if (
      valLower.includes('url(')
      || valLower.includes('expression(')
      || valLower.includes('javascript:')
      || valLower.includes('vbscript:')
      || valLower.includes('data:')
      || valLower.includes('@import')
      || valLower.includes('behavior')
      || valLower.includes('-moz-binding')
      || valLower.includes('var(')
      || valLower.includes('calc(')
      || val.includes('\\')
      || val.includes('/*')
      || val.includes('*/')
      || val.includes('<')
      || val.includes('>')
      || val.includes('!')
      || val.includes('{')
      || val.includes('}')
    ) {
      continue;
    }
    if (!/^[a-zA-Z0-9\s#(),.%'"\-+]+$/.test(val)) continue;

    if (rawProp === 'display') {
      const disp = val.toLowerCase().trim();
      if (!ALLOWED_DISPLAY_VALUES.has(disp)) continue;
      safePairs.push(`display: ${disp}`);
      continue;
    }
    if (rawProp === 'background') {
      // Allow background ONLY when it is a pure safe color (blocks url/gradients/images), normalize to background-color
      const pureColor = sanitizeColorToken(val);
      if (!pureColor) continue;
      safePairs.push(`background-color: ${pureColor}`);
      continue;
    }
    if (rawProp === 'box-sizing') {
      const bs = val.toLowerCase().trim();
      if (bs !== 'border-box' && bs !== 'content-box') continue;
      safePairs.push(`box-sizing: ${bs}`);
      continue;
    }
    safePairs.push(`${rawProp}: ${val}`);
  }
  return safePairs.join('; ');
}

function sanitizeSignatureHref(rawHref) {
  const trimmed = decodeBasicHtmlEntities(rawHref).replace(/[\x00-\x1F\x7F\s]+/g, '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('https://')
    || lower.startsWith('http://')
    || lower.startsWith('mailto:')
    || lower.startsWith('tel:')
  ) {
    return trimmed.slice(0, 500);
  }
  return '';
}

function classifyAndSanitizeImgSrc(rawSrc) {
  const trimmed = decodeBasicHtmlEntities(rawSrc).replace(/[\x00-\x1F\x7F]+/g, '').trim();
  if (!trimmed) return { src: '', isDataUri: false, isGoogleMailProxy: false };
  const compactLower = trimmed.replace(/\s+/g, '').toLowerCase();
  const isDataUri = compactLower.startsWith('data:');
  if (
    compactLower.startsWith('javascript:')
    || compactLower.startsWith('vbscript:')
    || isDataUri
    || compactLower.includes('url(')
    || /\.svg(?:$|[?#])/i.test(compactLower)
    || compactLower.includes('image/svg')
  ) {
    return { src: '', isDataUri, isGoogleMailProxy: false };
  }
  if (compactLower.startsWith('cid:')) {
    const ok = /^cid:[a-zA-Z0-9._@+-]{1,128}$/.test(trimmed);
    return { src: ok ? trimmed : '', isDataUri: false, isGoogleMailProxy: false };
  }
  if (trimmed.startsWith('/api/media-img')) {
    return { src: trimmed.slice(0, 500), isDataUri: false, isGoogleMailProxy: false };
  }
  if (compactLower.startsWith('https://')) {
    const isGoogleMailProxy = /^https:\/\/(?:mail\.google\.com|ci\d*\.googleusercontent\.com)\//i.test(compactLower);
    return { src: trimmed.slice(0, 500), isDataUri: false, isGoogleMailProxy };
  }
  return { src: '', isDataUri: false, isGoogleMailProxy: false };
}

function parseTagAttributes(attrText) {
  const attrs = [];
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    const name = String(m[1] || '').toLowerCase();
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    attrs.push([name, val]);
  }
  return attrs;
}

function truncateCleanHtmlSafely(html, maxChars) {
  if (html.length <= maxChars) return html;
  let cut = html.slice(0, maxChars);
  const lastLt = cut.lastIndexOf('<');
  const lastGt = cut.lastIndexOf('>');
  if (lastLt > lastGt) {
    cut = cut.slice(0, lastLt);
  }
  return cut.trim();
}

/**
 * Pure zero-dependency HTML sanitizer for Sales email signatures with diagnostic metadata.
 * Preserves Gmail Desktop & Mobile HTML table layouts, vertical/horizontal borders, colors, fonts, <hr>.
 * Strictly blocks XSS, <script>, <svg>, <style>, <iframe>, on*, javascript:, data:, url(), flex/grid, position:.
 */
export function sanitizeEmailSignatureHtmlWithMeta(rawHtml) {
  const rawStr = String(rawHtml ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  let truncated = rawStr.length > MAX_RAW_SIGNATURE_HTML_CHARS;
  let html = truncated ? rawStr.slice(0, MAX_RAW_SIGNATURE_HTML_CHARS) : rawStr;
  if (!html.trim()) {
    return {
      html: '',
      strippedDataImagesCount: 0,
      googleMailImagesCount: 0,
      truncated
    };
  }

  // Remove dangerous container blocks (loop until fixed-point to defeat nested tag tricks)
  const dangerousBlockRe = /<(script|style|svg|iframe|object|embed|form|math|noscript|template|head|title|xml)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
  let prev = '';
  let guard = 0;
  while (html !== prev && guard < 6) {
    prev = html;
    html = html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(dangerousBlockRe, '')
      .replace(/<(script|style|svg|iframe|object|embed|form|math|noscript|template)\b[\s\S]*$/gi, '');
    guard += 1;
  }

  let strippedDataImagesCount = 0;
  let googleMailImagesCount = 0;

  let clean = html.replace(/<\/?([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g, (full, rawTagName, rawAttrStr) => {
    const tag = String(rawTagName || '').toLowerCase();
    const isClosing = full.startsWith('</');
    if (!EMAIL_SIG_ALLOWED_TAGS.has(tag)) return '';
    if (isClosing) {
      return EMAIL_SIG_VOID_TAGS.has(tag) ? '' : `</${tag}>`;
    }

    const attrs = parseTagAttributes(rawAttrStr || '');
    const outAttrs = [];
    let safeImgSrc = '';
    let hasBlankTarget = false;
    let styleAttrIdx = -1;
    let styleAttrVal = '';

    for (const [name, value] of attrs) {
      if (!name || name.startsWith('on')) continue;

      if (name === 'style') {
        const cleanStyle = sanitizeSignatureStyleAttr(value);
        if (cleanStyle) {
          styleAttrVal = styleAttrVal ? `${styleAttrVal}; ${cleanStyle}` : cleanStyle;
          if (styleAttrIdx === -1) {
            styleAttrIdx = outAttrs.length;
            outAttrs.push(`style="${escapeHtmlAttrValue(styleAttrVal)}"`);
          } else {
            outAttrs[styleAttrIdx] = `style="${escapeHtmlAttrValue(styleAttrVal)}"`;
          }
        }
        continue;
      }

      if (name === 'dir') {
        const d = String(value || '').trim().toLowerCase();
        if (ALLOWED_DIR_VALUES.has(d)) outAttrs.push(`dir="${d}"`);
        continue;
      }

      if (tag === 'a') {
        if (name === 'href') {
          const cleanHref = sanitizeSignatureHref(value);
          if (cleanHref) outAttrs.push(`href="${escapeHtmlAttrValue(cleanHref)}"`);
        } else if (name === 'target' && String(value || '').trim().toLowerCase() === '_blank') {
          hasBlankTarget = true;
          outAttrs.push('target="_blank"');
        } else if (name === 'title') {
          const cleanTitle = cleanPlainAttrText(decodeBasicHtmlEntities(value), 200);
          if (cleanTitle) outAttrs.push(`title="${escapeHtmlAttrValue(cleanTitle)}"`);
        }
        continue;
      }

      if (tag === 'img') {
        if (name === 'src') {
          const res = classifyAndSanitizeImgSrc(value);
          if (res.isDataUri) strippedDataImagesCount += 1;
          if (res.isGoogleMailProxy) googleMailImagesCount += 1;
          safeImgSrc = res.src;
          if (safeImgSrc) outAttrs.push(`src="${escapeHtmlAttrValue(safeImgSrc)}"`);
        } else if (name === 'alt') {
          const cleanAlt = cleanPlainAttrText(decodeBasicHtmlEntities(value), 200);
          outAttrs.push(`alt="${escapeHtmlAttrValue(cleanAlt)}"`);
        } else if (name === 'width' || name === 'height') {
          const dim = sanitizeDimensionAttr(value, {
            allowPercent: false,
            maxPx: 1200,
            clampPxMax: name === 'width' ? SIG_FRAME_MAX_PX : 0
          });
          if (dim) outAttrs.push(`${name}="${dim}"`);
        } else if (name === 'border') {
          const b = sanitizeSmallIntAttr(value, 0, 20);
          if (b) outAttrs.push(`border="${b}"`);
        } else if (name === 'align') {
          const al = String(value || '').trim().toLowerCase();
          if (ALLOWED_IMG_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
        }
        continue;
      }

      if (tag === 'table') {
        if (name === 'width' || name === 'height') {
          const dim = sanitizeDimensionAttr(value, {
            allowPercent: true,
            maxPx: 1200,
            clampToPercentAbovePx: name === 'width' ? SIG_FRAME_MAX_PX : 0
          });
          if (dim) outAttrs.push(`${name}="${dim}"`);
        } else if (name === 'cellpadding' || name === 'cellspacing' || name === 'border') {
          const n = sanitizeSmallIntAttr(value, 0, 100);
          if (n) outAttrs.push(`${name}="${n}"`);
        } else if (name === 'align') {
          const al = String(value || '').trim().toLowerCase();
          if (ALLOWED_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
        } else if (name === 'bgcolor') {
          const c = sanitizeColorToken(value);
          if (c) outAttrs.push(`bgcolor="${escapeHtmlAttrValue(c)}"`);
        } else if (name === 'role' && String(value || '').trim().toLowerCase() === 'presentation') {
          outAttrs.push('role="presentation"');
        }
        continue;
      }

      if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot' || tag === 'tr') {
        if (name === 'align') {
          const al = String(value || '').trim().toLowerCase();
          if (ALLOWED_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
        } else if (name === 'valign') {
          const va = String(value || '').trim().toLowerCase();
          if (ALLOWED_VALIGN_VALUES.has(va)) outAttrs.push(`valign="${va}"`);
        } else if (name === 'bgcolor') {
          const c = sanitizeColorToken(value);
          if (c) outAttrs.push(`bgcolor="${escapeHtmlAttrValue(c)}"`);
        }
        continue;
      }

      if (tag === 'td' || tag === 'th') {
        if (name === 'width' || name === 'height') {
          const dim = sanitizeDimensionAttr(value, { allowPercent: true, maxPx: 1200 });
          if (dim) outAttrs.push(`${name}="${dim}"`);
        } else if (name === 'align') {
          const al = String(value || '').trim().toLowerCase();
          if (ALLOWED_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
        } else if (name === 'valign') {
          const va = String(value || '').trim().toLowerCase();
          if (ALLOWED_VALIGN_VALUES.has(va)) outAttrs.push(`valign="${va}"`);
        } else if (name === 'bgcolor') {
          const c = sanitizeColorToken(value);
          if (c) outAttrs.push(`bgcolor="${escapeHtmlAttrValue(c)}"`);
        } else if (name === 'colspan' || name === 'rowspan') {
          const n = sanitizeSmallIntAttr(value, 1, 20);
          if (n) outAttrs.push(`${name}="${n}"`);
        } else if (name === 'nowrap') {
          outAttrs.push('nowrap');
        }
        continue;
      }

      if (tag === 'col' || tag === 'colgroup') {
        if (name === 'width') {
          const dim = sanitizeDimensionAttr(value, { allowPercent: true, maxPx: 1200 });
          if (dim) outAttrs.push(`width="${dim}"`);
        } else if (name === 'span') {
          const n = sanitizeSmallIntAttr(value, 1, 20);
          if (n) outAttrs.push(`span="${n}"`);
        } else if (name === 'align') {
          const al = String(value || '').trim().toLowerCase();
          if (ALLOWED_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
        } else if (name === 'valign') {
          const va = String(value || '').trim().toLowerCase();
          if (ALLOWED_VALIGN_VALUES.has(va)) outAttrs.push(`valign="${va}"`);
        }
        continue;
      }

      if (tag === 'hr') {
        if (name === 'color') {
          const c = sanitizeColorToken(value);
          if (c) outAttrs.push(`color="${escapeHtmlAttrValue(c)}"`);
        } else if (name === 'size') {
          const n = sanitizeSmallIntAttr(value, 1, 20);
          if (n) outAttrs.push(`size="${n}"`);
        } else if (name === 'width') {
          const dim = sanitizeDimensionAttr(value, { allowPercent: true, maxPx: 1200 });
          if (dim) outAttrs.push(`width="${dim}"`);
        } else if (name === 'align') {
          const al = String(value || '').trim().toLowerCase();
          if (ALLOWED_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
        } else if (name === 'noshade') {
          outAttrs.push('noshade');
        }
        continue;
      }

      if (tag === 'font') {
        if (name === 'color') {
          const c = sanitizeColorToken(value);
          if (c) outAttrs.push(`color="${escapeHtmlAttrValue(c)}"`);
        } else if (name === 'face') {
          const f = cleanPlainAttrText(decodeBasicHtmlEntities(value), 120);
          if (/^[a-zA-Z0-9\s,'"-]+$/.test(f)) {
            outAttrs.push(`face="${escapeHtmlAttrValue(f)}"`);
          }
        } else if (name === 'size') {
          const sz = cleanPlainAttrText(decodeBasicHtmlEntities(value), 6).trim();
          if (/^[+-]?[1-7]$/.test(sz)) outAttrs.push(`size="${sz}"`);
        }
        continue;
      }

      if (name === 'align' && (tag === 'div' || tag === 'p' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4')) {
        const al = String(value || '').trim().toLowerCase();
        if (ALLOWED_ALIGN_VALUES.has(al)) outAttrs.push(`align="${al}"`);
      }
    }

    if (tag === 'table' || tag === 'img') {
      const clampedStyle = enforceResponsiveClampStyle(tag, styleAttrVal);
      if (clampedStyle) {
        if (styleAttrIdx === -1) {
          outAttrs.push(`style="${escapeHtmlAttrValue(clampedStyle)}"`);
        } else {
          outAttrs[styleAttrIdx] = `style="${escapeHtmlAttrValue(clampedStyle)}"`;
        }
      }
    }

    if (tag === 'a' && hasBlankTarget) {
      outAttrs.push('rel="noopener noreferrer"');
    }
    if (tag === 'img' && !safeImgSrc) {
      return '';
    }
    if (tag === 'br') return '<br>';
    return outAttrs.length ? `<${tag} ${outAttrs.join(' ')}>` : `<${tag}>`;
  }).trim();

  if (clean.length > MAX_CLEAN_SIGNATURE_HTML_CHARS) {
    clean = truncateCleanHtmlSafely(clean, MAX_CLEAN_SIGNATURE_HTML_CHARS);
    truncated = true;
  }

  return {
    html: clean,
    strippedDataImagesCount,
    googleMailImagesCount,
    truncated
  };
}

/**
 * Pure zero-dependency HTML sanitizer for Sales email signatures (string return, 100% backwards-compatible).
 */
export function sanitizeEmailSignatureHtml(rawHtml) {
  return sanitizeEmailSignatureHtmlWithMeta(rawHtml).html;
}

/**
 * Build a Gmail Desktop + Mobile compatible 2-column HTML table signature template: [LOGO] | [T/E/W/A].
 * Zero flex/grid, customizable divider/accent color, underlined links.
 */
export function buildTwoColSignatureTemplate({
  name = '',
  title = '',
  company = 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
  phone = '',
  email = '',
  website = 'https://timestravel.vn',
  address = '',
  accentColor = '#9e1b43',
  logoSrc = ''
} = {}) {
  const safeColor = sanitizeColorToken(accentColor) || '#9e1b43';
  const safeName = escapeHtmlText(cleanPlainAttrText(name || 'Họ và tên', 120));
  const safeTitle = escapeHtmlText(cleanPlainAttrText(title || 'Sales Executive', 120));
  const safeCompany = escapeHtmlText(cleanPlainAttrText(company || 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM', 160));
  const safePhone = escapeHtmlText(cleanPlainAttrText(phone || '0900 000 000', 60));
  const cleanEmail = cleanPlainAttrText(email || 'sales@timestravel.vn', 120);
  const safeEmailText = escapeHtmlText(cleanEmail);
  const safeEmailHref = sanitizeSignatureHref(`mailto:${cleanEmail}`);
  const cleanWebRaw = cleanPlainAttrText(website || 'https://timestravel.vn', 200);
  const cleanWebHref = sanitizeSignatureHref(/^https?:\/\//i.test(cleanWebRaw) ? cleanWebRaw : `https://${cleanWebRaw}`);
  const safeWebText = escapeHtmlText(cleanWebRaw);
  const safeAddress = escapeHtmlText(cleanPlainAttrText(address || 'Hà Nội · Đà Nẵng · TP. Hồ Chí Minh', 220));
  const safeLogo = classifyAndSanitizeImgSrc(logoSrc).src;

  const leftCellContent = safeLogo
    ? `<img src="${escapeHtmlAttrValue(safeLogo)}" alt="Times Travel" width="110" style="display: block; max-width: 120px; height: auto; border: 0;">`
    : `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; font-weight: 700; color: ${safeColor}; text-align: center; line-height: 1.3; padding: 6px 4px;">TIMES<br>TRAVEL</div>`;

  const contactRows = [
    safePhone
      ? `<div><strong style="color: ${safeColor};">T:</strong> <span>${safePhone}</span></div>`
      : '',
    safeEmailHref
      ? `<div><strong style="color: ${safeColor};">E:</strong> <a href="${escapeHtmlAttrValue(safeEmailHref)}" style="color: ${safeColor}; text-decoration: underline;">${safeEmailText}</a></div>`
      : '',
    cleanWebHref
      ? `<div><strong style="color: ${safeColor};">W:</strong> <a href="${escapeHtmlAttrValue(cleanWebHref)}" target="_blank" rel="noopener noreferrer" style="color: ${safeColor}; text-decoration: underline;">${safeWebText}</a></div>`
      : '',
    safeAddress
      ? `<div><strong style="color: ${safeColor};">A:</strong> <span>${safeAddress}</span></div>`
      : ''
  ].filter(Boolean).join('');

  return [
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="max-width: 100%; border-collapse: collapse; font-family: Arial, Helvetica, sans-serif; font-size: 13px; color: #1e293b; line-height: 1.45;">`,
    `<tbody><tr>`,
    `<td valign="middle" width="124" style="padding: 4px 16px 4px 0; border-right: 2px solid ${safeColor}; vertical-align: middle;">`,
    leftCellContent,
    `</td>`,
    `<td valign="middle" style="padding: 4px 0 4px 16px; vertical-align: middle;">`,
    `<div style="font-size: 15px; font-weight: 700; color: ${safeColor};">${safeName}</div>`,
    `<div style="font-size: 13px; color: #475569; margin-bottom: 6px;">${safeTitle}</div>`,
    `<div style="font-size: 13px; font-weight: 700; color: #0f172a; margin-bottom: 4px;">${safeCompany}</div>`,
    contactRows,
    `</td>`,
    `</tr></tbody></table>`
  ].join('');
}
