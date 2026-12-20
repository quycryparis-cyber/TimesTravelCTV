/**
 * Times Travel CTV v6.8.9 — Public Shared Customer Quote Viewer (functions/q/[[token]].js)
 * Serves https://ctv.timestravel.vn/q/<shareToken>
 * - Strict noindex, nofollow, noarchive (meta + X-Robots-Tag)
 * - Neutral Zalo/OG preview card ("Báo giá du lịch" or selected brand name; 0 internal code / 0 cost leak)
 * - Active quote: displays frozen selling snapshot + clean A4 print-to-PDF button
 * - Expired / disabled / invalid token: HTTP 410 Gone with exact message & NO PDF download
 * - 0 external CDN, 0 Emoji Unicode
 */
import { loadPublicSharedQuoteByToken, UNAVAILABLE_QUOTE_MESSAGE } from '../api/quote-share.js';

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatViExpiry(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function buildHtmlPage({ title, ogTitle, bodyHtml, isUnavailable = false }) {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(ogTitle || 'Báo giá du lịch')}">
<meta property="og:description" content="Thông tin báo giá nghỉ dưỡng và dịch vụ du lịch.">
<title>${escapeHtml(title || 'Báo giá du lịch')}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 14px 40px;
    background: #F8F6F2;
    color: #1F2937;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
    font-size: 14.5px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  .q-shell {
    max-width: 720px;
    margin: 0 auto;
    background: #FFFFFF;
    border: 1px solid #E5E0D8;
    border-radius: 16px;
    box-shadow: 0 8px 28px rgba(17, 24, 39, 0.06);
    overflow: hidden;
  }
  .q-head {
    background: linear-gradient(135deg, #7A1638 0%, #A3164B 100%);
    color: #FFFFFF;
    padding: 20px 22px;
  }
  .q-brand {
    font-size: 11.5px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.88;
    font-weight: 700;
  }
  .q-title {
    margin: 6px 0 0;
    font-size: 20px;
    font-weight: 800;
    line-height: 1.3;
  }
  .q-sub {
    margin: 6px 0 0;
    font-size: 13px;
    opacity: 0.92;
  }
  .q-body {
    padding: 20px 22px;
  }
  .q-meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 10px 14px;
    padding: 12px 14px;
    background: #FAF8F5;
    border: 1px solid #ECE7DF;
    border-radius: 12px;
    margin-bottom: 16px;
  }
  .q-meta-lbl { font-size: 11.5px; color: #6B7280; font-weight: 600; }
  .q-meta-val { font-size: 14px; font-weight: 700; color: #111827; margin-top: 2px; }
  .q-text {
    white-space: pre-wrap;
    word-break: break-word;
    background: #FFFFFF;
    border: 1px solid #E5E7EB;
    border-radius: 12px;
    padding: 16px;
    font-size: 14px;
    line-height: 1.62;
    color: #1F2937;
  }
  .q-total-box {
    margin-top: 16px;
    padding: 14px 16px;
    border-radius: 12px;
    background: #FFF1F5;
    border: 1px solid #FBCFE8;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .q-total-lbl { font-weight: 700; color: #881337; font-size: 14px; }
  .q-total-val { font-weight: 800; color: #881337; font-size: 20px; font-variant-numeric: tabular-nums; }
  .q-note {
    margin-top: 14px;
    font-size: 12.5px;
    color: #6B7280;
  }
  .q-actions {
    margin-top: 18px;
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .q-btn {
    min-height: 44px;
    padding: 10px 18px;
    border-radius: 10px;
    border: 1px solid #7A1638;
    background: #7A1638;
    color: #FFFFFF;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .q-btn-soft {
    background: #FFFFFF;
    color: #7A1638;
    border-color: #D6CEC4;
  }
  .q-unavail {
    padding: 36px 24px;
    text-align: center;
  }
  .q-unavail h1 {
    margin: 0 0 10px;
    font-size: 19px;
    color: #991B1B;
  }
  .q-unavail p {
    margin: 0;
    font-size: 15px;
    color: #374151;
  }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .q-shell { box-shadow: none; border: 0; max-width: 100%; }
    .q-actions { display: none !important; }
  }
</style>
</head>
<body>
  <main class="q-shell" data-quote-status="${isUnavailable ? 'unavailable' : 'active'}">
    ${bodyHtml}
  </main>
</body>
</html>`;
}

export async function onRequestGet(context) {
  const { params, env } = context;
  const fetcher = context.fetcher || fetch;
  const rawParam = Array.isArray(params?.token) ? params.token.join('/') : String(params?.token || '');
  const cleanToken = rawParam.trim();

  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Cache-Control': 'no-store'
  };

  try {
    const res = await loadPublicSharedQuoteByToken(env, cleanToken, fetcher);
    if (!res.ok || !res.quote) {
      const html = buildHtmlPage({
        title: 'Báo giá du lịch',
        ogTitle: 'Báo giá du lịch',
        isUnavailable: true,
        bodyHtml: `<div class="q-unavail">
          <h1>Thông báo báo giá</h1>
          <p>${escapeHtml(UNAVAILABLE_QUOTE_MESSAGE)}</p>
        </div>`
      });
      return new Response(html, { status: 410, headers });
    }

    const q = res.quote;
    const snap = q.snapshot || {};
    const ogTitle = snap.previewTitle || 'Báo giá du lịch';
    const heading = snap.hotelName || ogTitle;
    const expiryText = formatViExpiry(q.expiresAt);
    const metaCards = [];
    if (snap.dateRangeLabel) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Thời gian</div><div class="q-meta-val">${escapeHtml(snap.dateRangeLabel)}</div></div>`);
    if (snap.paxSummary) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Số lượng khách</div><div class="q-meta-val">${escapeHtml(snap.paxSummary)}</div></div>`);
    if (expiryText) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Hiệu lực báo giá đến</div><div class="q-meta-val">${escapeHtml(expiryText)}</div></div>`);
    if (snap.senderName || snap.senderPhone) {
      const contact = [snap.senderName, snap.senderPhone].filter(Boolean).join(' · ');
      metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Tư vấn phụ trách</div><div class="q-meta-val">${escapeHtml(contact)}</div></div>`);
    }

    const totalHtml = snap.displayGrandTotal
      ? `<div class="q-total-box"><span class="q-total-lbl">Tổng tiền trọn gói</span><span class="q-total-val">${escapeHtml(snap.displayGrandTotal)}</span></div>`
      : '';

    const html = buildHtmlPage({
      title: ogTitle,
      ogTitle,
      isUnavailable: false,
      bodyHtml: `
        <header class="q-head">
          <div class="q-brand">${escapeHtml(snap.brandName || 'BÁO GIÁ DU LỊCH')}</div>
          <h1 class="q-title">${escapeHtml(heading)}</h1>
          ${snap.address ? `<p class="q-sub">${escapeHtml(snap.address)}</p>` : ''}
        </header>
        <section class="q-body">
          ${metaCards.length ? `<div class="q-meta-grid">${metaCards.join('')}</div>` : ''}
          <div class="q-text">${escapeHtml(snap.quoteText || '')}</div>
          ${totalHtml}
          <p class="q-note">${escapeHtml(snap.disclaimer || '')}</p>
          <div class="q-actions">
            <button type="button" class="q-btn" data-action="print-quote-pdf" onclick="window.print()">Tải PDF</button>
          </div>
        </section>`
    });

    return new Response(html, { status: 200, headers });
  } catch (_) {
    const html = buildHtmlPage({
      title: 'Báo giá du lịch',
      ogTitle: 'Báo giá du lịch',
      isUnavailable: true,
      bodyHtml: `<div class="q-unavail">
        <h1>Thông báo báo giá</h1>
        <p>${escapeHtml(UNAVAILABLE_QUOTE_MESSAGE)}</p>
      </div>`
    });
    return new Response(html, { status: 410, headers });
  }
}
