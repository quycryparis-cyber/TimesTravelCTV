/**
 * Times Travel CTV v6.8.5 — Direct Workspace Entry Route (functions/KLV.js)
 * Serves SPA shell for https://ctv.timestravel.vn/KLV with:
 *  - <base href="/"> for safe relative module/asset resolution
 *  - data-entry="klv" on <html>
 *  - Inline 0ms FOUC guard hiding CTV portal pricing/chrome before JS boots
 *  - Cache-Control: private, no-store
 * Pure helper rewriteKlvShellHtml(html) exported for unit testing.
 */

const KLV_FOUC_GUARD_STYLE = '<style id="tt-klv-fouc-guard">html[data-entry="klv"] .tt-ctv-shell,html[data-entry="klv"] #portal-shell,html[data-entry="klv"] main.ctv-main,html[data-entry="klv"] header.mast,html[data-entry="klv"] main.wrap,html[data-entry="klv"] #tt-sticky-backbar,html[data-entry="klv"] #tt-side-drawer,html[data-entry="klv"] #demo-banner,html[data-entry="klv"] #tt-ve-fab{display:none!important}</style>';

export function rewriteKlvShellHtml(html) {
  let out = String(html || '');
  if (!out) return out;

  // 1. Ensure data-entry="klv" attribute on <html>
  if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b([^>]*)>/i, (_full, attrs) => {
      const cleaned = String(attrs || '').replace(/\s+data-entry\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      return `<html${cleaned} data-entry="klv">`;
    });
  } else {
    out = `<html lang="vi" data-entry="klv">${out}`;
  }

  // 2. Ensure <base href="/"> inside <head> (only once)
  if (!/<base\b[^>]*>/i.test(out)) {
    if (/<head\b[^>]*>/i.test(out)) {
      out = out.replace(/<head\b([^>]*)>/i, '<head$1><base href="/">');
    } else {
      out = `<base href="/">${out}`;
    }
  }

  // 3. Inject 0ms FOUC guard style before </head>
  if (!/id=["']tt-klv-fouc-guard["']/i.test(out)) {
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${KLV_FOUC_GUARD_STYLE}</head>`);
    } else {
      out = `${KLV_FOUC_GUARD_STYLE}${out}`;
    }
  }

  // 4. Update title for KLV entry tab
  if (/<title>[^<]*<\/title>/i.test(out)) {
    out = out.replace(/<title>[^<]*<\/title>/i, '<title>times travel. · Khu làm việc</title>');
  }

  return out;
}

export async function onRequestGet(context) {
  const { request, env, htmlOverride } = context || {};
  let rawHtml = typeof htmlOverride === 'string' ? htmlOverride : '';

  if (!rawHtml) {
    if (!env?.ASSETS || typeof env.ASSETS.fetch !== 'function') {
      return new Response('KLV_ASSETS_UNAVAILABLE', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, no-store'
        }
      });
    }
    const baseUrl = request?.url || 'https://ctv.timestravel.vn/KLV';
    const indexReq = new Request(new URL('/index.html', baseUrl), {
      method: 'GET',
      headers: { Accept: 'text/html' }
    });
    const assetRes = await env.ASSETS.fetch(indexReq);
    if (!assetRes || !assetRes.ok) {
      return new Response('KLV_SHELL_LOAD_FAILED', {
        status: assetRes?.status || 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, no-store'
        }
      });
    }
    rawHtml = await assetRes.text();
  }

  const rewritten = rewriteKlvShellHtml(rawHtml);
  return new Response(rewritten, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow'
    }
  });
}
