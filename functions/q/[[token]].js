/**
 * Times Travel CTV v6.8.9 — Public Shared Customer Quote Viewer (functions/q/[[token]].js)
 * Serves https://ctv.timestravel.vn/q/<shareToken>
 * - Strict noindex, nofollow, noarchive (meta + X-Robots-Tag)
 * - Neutral Zalo/OG preview card ("Báo giá du lịch" or selected brand name; 0 internal code / 0 cost leak)
 * - Active quote: displays frozen selling snapshot + clean A4 print-to-PDF button
 * - Expired / disabled / invalid token: HTTP 410 Gone with exact message & NO PDF download
 * - 0 external CDN, 0 Emoji Unicode
 */
import {
  loadPublicSharedQuoteByToken,
  stripPhonesFromQuoteText,
  UNAVAILABLE_QUOTE_MESSAGE
} from '../api/quote-share.js';
import { renderQrSvgEdge } from '../_lib/qrSvgEdge.js';

const FORBIDDEN_PUBLIC_RE = /(?<![\p{L}\p{N}_])(?:giá\s*ctv|giá\s*vốn|giá\s*gốc|giá\s*net|tiền\s*lãi|cộng\s*lãi|hoa\s*hồng|thực\s*chi|nội\s*bộ|chiết\s*khấu\s*ctv|markup|actual\s*paid|actualpaid|commission|profit|unit\s*net|unitnet|total\s*net|totalnet|\bnett?\b)(?![\p{L}\p{N}_])/iu;

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scrubPublicLine(raw) {
  const s = stripPhonesFromQuoteText(String(raw ?? ''))
    .replace(/\n+/g, ' ')
    .replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '')
    .replace(/(\d)\s+đ(?=[\s/.,;:)\]-]|$)/giu, '$1đ')
    .trim();
  if (!s || FORBIDDEN_PUBLIC_RE.test(s)) return '';
  return s;
}

function scrubPublicMultiline(raw) {
  return stripPhonesFromQuoteText(String(raw ?? ''))
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((ln) => !FORBIDDEN_PUBLIC_RE.test(ln))
    .map((ln) => ln
      .replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '')
      .replace(/(\d)\s+đ(?=[\s/.,;:)\]-]|$)/giu, '$1đ'))
    .join('\n')
    .trim();
}

function formatShortDdMm(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (iso) return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}`;
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}`;
  const dm = /^(\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (dm) return `${dm[1].padStart(2, '0')}/${dm[2].padStart(2, '0')}`;
  return '';
}

function formatCompactComboRange(fromDate, toDate, fallbackLabel = '') {
  const f = formatShortDdMm(fromDate);
  const t = formatShortDdMm(toDate);
  if (f && t) {
    const fp = f.split('/');
    const tp = t.split('/');
    if (fp[1] === tp[1]) return `${fp[0]}–${tp[0]}/${tp[1]}`;
    return `${f}–${t}`;
  }
  return scrubPublicLine(fallbackLabel);
}

function formatVndSimple(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  return `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

function formatComboSsrPriceRow(row, { singleInline = false } = {}) {
  const count = Math.floor(Number(row?.count || 0));
  if (!row || count <= 0) return '';
  const rawLbl = scrubPublicLine(row.label || 'Người lớn').replace(/\s*\(\s*\d+\s*\)\s*$/, '').trim() || 'Người lớn';
  let unitSuffix = '/người';
  let lowerLbl = 'người lớn';
  if (/em\s*bé/i.test(rawLbl)) {
    unitSuffix = '/bé';
    lowerLbl = 'em bé';
  } else if (/trẻ\s*em/i.test(rawLbl)) {
    unitSuffix = '/trẻ';
    const agePart = rawLbl.replace(/^trẻ\s*em\s*/i, '').replace(/\s*\([^)]*\)\s*/g, '').trim();
    lowerLbl = agePart ? `trẻ em ${agePart}` : 'trẻ em';
  }
  const isFree = Boolean(row.isFreeDisplay || (/em\s*bé/i.test(rawLbl) && row.unitPrice === 0));
  const unitStr = scrubPublicLine(row.displayUnitPrice || formatVndSimple(row.unitPrice) || 'Đang cập nhật');
  if (singleInline) {
    const pricePart = isFree ? 'Miễn phí' : `${unitStr}${unitSuffix}`;
    return `${pricePart} (${count} ${lowerLbl})`;
  }
  const fullLabel = count >= 2 ? `${rawLbl} (${count})` : rawLbl;
  return isFree ? `${fullLabel}: Miễn phí` : `${fullLabel}: ${unitStr}${unitSuffix}`;
}

function normCmp(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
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
  .q-combo-intro {
    margin: 0 0 8px;
    font-size: 14.5px;
    font-weight: 700;
    color: #111827;
  }
  .q-combo-list {
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .q-combo-list li.q-leg {
    padding-left: 16px;
    color: #4B5563;
    font-size: 13.5px;
  }
  .q-combo-prices {
    padding: 14px 16px;
    border-radius: 12px;
    background: #FAF8F5;
    border: 1px solid #ECE7DF;
    margin-top: 12px;
  }
  .q-combo-price-head {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 700;
    color: #111827;
  }
  .q-combo-price-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-variant-numeric: tabular-nums;
  }
  .q-contact {
    margin: 8px 0 0;
    font-size: 13.5px;
    font-weight: 700;
    color: #111827;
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
  .q-unavail .q-unavail-sub {
    margin-top: 8px;
    font-size: 13.5px;
    color: #6B7280;
  }
  .q-gala-box {
    margin-top: 14px;
    padding: 12px 14px;
    border-radius: 12px;
    background: #FFFBEB;
    border: 1px solid #FDE68A;
    color: #78350F;
    font-size: 13.5px;
  }
  .q-gala-box strong {
    display: block;
    margin-bottom: 6px;
    color: #92400E;
  }
  .q-gala-box ul {
    margin: 0;
    padding-left: 18px;
  }
  .q-payqr-top {
    margin: 0 0 18px;
    padding: 16px;
    border-radius: 14px;
    background: linear-gradient(180deg, #FFFDF9 0%, #FFF7ED 100%);
    border: 1.5px solid #D97706;
    display: flex;
    gap: 16px;
    align-items: center;
    flex-wrap: wrap;
  }
  .q-payqr-code {
    flex: 0 0 auto;
    padding: 8px;
    background: #FFFFFF;
    border: 1px solid #E5E7EB;
    border-radius: 10px;
    line-height: 0;
  }
  .q-payqr-code img, .q-payqr-code svg {
    display: block;
    width: 168px;
    height: 168px;
  }
  .q-payqr-info {
    flex: 1 1 240px;
    min-width: 0;
  }
  .q-payqr-eyebrow {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #9A3412;
  }
  .q-payqr-amount {
    margin: 4px 0 8px;
    font-size: 22px;
    font-weight: 800;
    color: #7A1638;
    font-variant-numeric: tabular-nums;
  }
  .q-payqr-meta {
    font-size: 13px;
    color: #1F2937;
    line-height: 1.5;
  }
  .q-payqr-uat {
    margin: 0 0 8px;
    padding: 6px 10px;
    border-radius: 8px;
    background: #FEF2F2;
    border: 1px solid #DC2626;
    color: #991B1B;
    font-size: 12px;
    font-weight: 700;
  }
  .q-payqr-banks {
    margin-top: 10px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .q-payqr-bank-btn {
    display: inline-flex;
    align-items: center;
    padding: 7px 12px;
    border-radius: 8px;
    background: #163A32;
    color: #FFFFFF;
    text-decoration: none;
    font-size: 12.5px;
    font-weight: 700;
  }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .q-shell { box-shadow: none; border: 0; max-width: 100%; }
    .q-actions, .q-payqr-banks { display: none !important; }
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

function buildUnavailablePageHtml(reason = '') {
  const subHint = reason === 'expired'
    ? 'Báo giá đã quá thời hạn 7 ngày. Vui lòng liên hệ trực tiếp người tư vấn đã gửi đường dẫn này để nhận báo giá mới nhất.'
    : 'Vui lòng liên hệ trực tiếp người tư vấn đã gửi đường dẫn này để nhận thông tin cập nhật mới nhất.';
  return buildHtmlPage({
    title: 'Báo giá du lịch',
    ogTitle: 'Báo giá du lịch',
    isUnavailable: true,
    bodyHtml: `<div class="q-unavail">
      <h1>Thông báo báo giá</h1>
      <p>${escapeHtml(UNAVAILABLE_QUOTE_MESSAGE)}</p>
      <p class="q-unavail-sub">${escapeHtml(subHint)}</p>
    </div>`
  });
}

function buildTopPaymentQrHtml(paymentQr) {
  if (!paymentQr || paymentQr.enabled !== true || !paymentQr.qrCode) return '';
  const amount = Math.round(Number(paymentQr.amount) || 0);
  if (amount <= 0) return '';
  const displayAmt = scrubPublicLine(paymentQr.displayAmount || formatVndSimple(amount));
  const qrVisual = paymentQr.qrCodeImage
    ? `<img src="${escapeHtml(paymentQr.qrCodeImage)}" alt="Mã VietQR thanh toán">`
    : renderQrSvgEdge(paymentQr.qrCode, { sizePx: 168, quietModules: 4 });
  if (!qrVisual) return '';

  const bankName = scrubPublicLine(paymentQr.bankName || 'MB Bank') || 'MB Bank';
  const accNo = scrubPublicLine(paymentQr.accountNumber || '9991995119999') || '9991995119999';
  const accHolder = scrubPublicLine(paymentQr.accountHolder || 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM') || 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM';
  const memo = scrubPublicLine(paymentQr.memo || paymentQr.orderCode || paymentQr.quoteCode || '');
  const uatNotice = paymentQr.simulatedUat === true
    ? '<div class="q-payqr-uat">MẪU TEST UAT — CHƯA KÍCH HOẠT THANH TOÁN LIVE</div>'
    : '';
  const bankApps = Array.isArray(paymentQr.deeplinks?.apps) ? paymentQr.deeplinks.apps.slice(0, 6) : [];
  const deeplinksHtml = bankApps.length
    ? `<div class="q-payqr-banks" data-pay-by-bank="1">${bankApps.map((b) => `<a class="q-payqr-bank-btn" href="${escapeHtml(b.url)}" rel="noopener noreferrer">${escapeHtml(`Mở ${b.name}`)}</a>`).join('')}</div>`
    : '';

  return `<section class="q-payqr-top" data-top-payment-qr="1" aria-label="Thông tin thanh toán VietQR">
    <div class="q-payqr-code">${qrVisual}</div>
    <div class="q-payqr-info">
      ${uatNotice}
      <div class="q-payqr-eyebrow">THANH TOÁN NHANH QUA VIETQR</div>
      <div class="q-payqr-amount" data-top-payment-qr-amount="1">${escapeHtml(displayAmt)}</div>
      <div class="q-payqr-meta">
        <div><strong>Ngân hàng:</strong> ${escapeHtml(bankName)}</div>
        <div><strong>Số tài khoản:</strong> ${escapeHtml(accNo)}</div>
        <div><strong>Chủ tài khoản:</strong> ${escapeHtml(accHolder)}</div>
        ${memo ? `<div><strong>Nội dung chuyển khoản:</strong> ${escapeHtml(memo)}</div>` : ''}
      </div>
      ${deeplinksHtml}
    </div>
  </section>`;
}

function buildGalaNotesHtml(galaNotes) {
  if (!Array.isArray(galaNotes) || !galaNotes.length) return '';
  const items = galaNotes
    .map((g) => scrubPublicLine(typeof g === 'string' ? g : (g?.noteText || g?.label || '')))
    .filter(Boolean);
  if (!items.length) return '';
  return `<div class="q-gala-box" data-quote-gala-notes="1">
    <strong>Lưu ý bữa tối Gala (chưa cộng vào tổng)</strong>
    <ul>${items.map((txt) => `<li>${escapeHtml(txt)}</li>`).join('')}</ul>
  </div>`;
}

export async function onRequestGet(context) {
  const { params, env } = context;
  const fetcher = context.fetcher || fetch;
  const rawParam = Array.isArray(params?.token) ? params.token.join('/') : String(params?.token || '');
  const cleanToken = rawParam.trim();

  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'CDN-Cache-Control': 'no-store',
    Pragma: 'no-cache'
  };

  try {
    const res = await loadPublicSharedQuoteByToken(env, cleanToken, fetcher);
    if (!res.ok || !res.quote) {
      return new Response(buildUnavailablePageHtml(res.reason || ''), { status: 410, headers });
    }

    const q = res.quote;
    const snap = q.snapshot || {};
    const ogTitle = scrubPublicLine(snap.previewTitle) || 'Báo giá du lịch';
    const expiryText = formatViExpiry(q.expiresAt);
    const isStructuredCombo = snap.quoteType === 'combo' && (
      (Array.isArray(snap.perPersonLines) && snap.perPersonLines.some((r) => Number(r?.count || 0) > 0))
      || (Array.isArray(snap.services) && snap.services.length > 0)
      || (Array.isArray(snap.flightItineraryLines) && snap.flightItineraryLines.length > 0)
      || /BÁO GIÁ COMBO/i.test(String(snap.quoteText || ''))
    );

    if (isStructuredCombo) {
      const hotelUpper = (scrubPublicLine(snap.hotelName) || 'TIMES TRAVEL').toUpperCase();
      const compactRange = formatCompactComboRange(snap.fromDate, snap.toDate, snap.dateRangeLabel);
      const subLine = compactRange ? `${hotelUpper} | ${compactRange}` : hotelUpper;

      const rawItin = (Array.isArray(snap.flightItineraryLines) ? snap.flightItineraryLines : [])
        .map(scrubPublicLine)
        .filter(Boolean);
      const flightLegs = rawItin.filter((l) => /^Chiều\s+(?:đi|về)/i.test(l));
      const flightHeader = rawItin.find((l) => !/^Chiều\s+(?:đi|về)/i.test(l)) || '';
      const hasFlight = Boolean(
        flightHeader
        || flightLegs.length > 0
        || /chuyến\s+bay|vé\s+máy\s+bay/i.test(String(snap.quoteText || ''))
      );

      const roomsSummary = scrubPublicLine(snap.roomsSummary)
        || (Array.isArray(snap.rooms)
          ? snap.rooms.map((r) => scrubPublicLine(r?.roomName)).filter(Boolean).join('; ')
          : '');
      const bulletItems = [];
      const seenBullets = new Set();
      const pushBullet = (txt) => {
        const clean = scrubPublicLine(txt);
        if (!clean) return;
        const key = normCmp(clean);
        if (seenBullets.has(key)) return;
        seenBullets.add(key);
        bulletItems.push({ kind: 'bullet', text: clean });
      };

      if (roomsSummary) {
        const hasNightsTxt = /\b\d+\s*đêm\b/i.test(roomsSummary);
        pushBullet(!hasNightsTxt && Number(snap.nights) > 0 ? `${snap.nights} đêm ${roomsSummary}` : roomsSummary);
      }
      if (hasFlight) {
        pushBullet(flightHeader || 'Vé máy bay khứ hồi');
        for (const leg of flightLegs) {
          bulletItems.push({ kind: 'leg', text: leg });
        }
      }
      const roomNorm = normCmp(roomsSummary);
      const roomTokens = roomsSummary
        .split(/[;,]+/)
        .map((t) => t.replace(/^(?:P\d+:\s*|\d+\s*[x×]\s*)/i, '').trim())
        .filter((t) => t.length >= 2)
        .map(normCmp);
      const flightNorm = normCmp(flightHeader);
      for (const srv of (Array.isArray(snap.services) ? snap.services : [])) {
        const cleanSrv = scrubPublicLine(srv);
        if (!cleanSrv) continue;
        const cmp = normCmp(cleanSrv);
        if (roomNorm && cmp === roomNorm) continue;
        if (roomTokens.length && roomTokens.includes(cmp)) continue;
        if (flightNorm && cmp === flightNorm) continue;
        pushBullet(cleanSrv);
      }

      const pricedRows = (Array.isArray(snap.perPersonLines) ? snap.perPersonLines : [])
        .filter((r) => r && Math.floor(Number(r.count || 0)) > 0);
      let priceBlockHtml = '';
      if (pricedRows.length === 1) {
        const inlineStr = formatComboSsrPriceRow(pricedRows[0], { singleInline: true });
        priceBlockHtml = `<div class="q-combo-prices"><p class="q-combo-price-head">Giá combo: ${escapeHtml(inlineStr)}</p></div>`;
      } else if (pricedRows.length > 1) {
        const itemsHtml = pricedRows
          .map((r) => formatComboSsrPriceRow(r, { singleInline: false }))
          .filter(Boolean)
          .map((txt) => `<li>• ${escapeHtml(txt)}</li>`)
          .join('');
        priceBlockHtml = `<div class="q-combo-prices"><p class="q-combo-price-head">Giá combo:</p><ul class="q-combo-price-list">${itemsHtml}</ul></div>`;
      }

      const displayTotal = scrubPublicLine(
        snap.displayGrandTotal
        || snap.grandTotalDisplay
        || (Number.isFinite(snap.grandTotal) ? formatVndSimple(snap.grandTotal) : '')
      );
      const totalHtml = displayTotal
        ? `<div class="q-total-box"><span class="q-total-lbl">Tổng:</span><span class="q-total-val">${escapeHtml(displayTotal)}</span></div>`
        : '';

      const bulletsHtml = bulletItems.length
        ? `<ul class="q-combo-list">${bulletItems.map((it) => (
          it.kind === 'leg'
            ? `<li class="q-leg">${escapeHtml(it.text)}</li>`
            : `<li>• ${escapeHtml(it.text)}</li>`
        )).join('')}</ul>`
        : `<div class="q-text">${escapeHtml(scrubPublicMultiline(snap.quoteText || ''))}</div>`;

      const comboNote = hasFlight
        ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
        : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.';

      const galaHtml = buildGalaNotesHtml(snap.galaNotes);
      const topQrHtml = buildTopPaymentQrHtml(snap.paymentQr);

      const html = buildHtmlPage({
        title: ogTitle,
        ogTitle,
        isUnavailable: false,
        bodyHtml: `
          <header class="q-head">
            <div class="q-brand">${escapeHtml(scrubPublicLine(snap.brandName) || 'BÁO GIÁ COMBO NGHỈ DƯỠNG')}</div>
            <h1 class="q-title">BÁO GIÁ COMBO NGHỈ DƯỠNG</h1>
            <p class="q-sub">${escapeHtml(subLine)}</p>
          </header>
          <section class="q-body">
            ${topQrHtml}
            <p class="q-combo-intro">Kính gửi Quý khách, combo bao gồm:</p>
            ${bulletsHtml}
            ${priceBlockHtml}
            ${totalHtml}
            ${galaHtml}
            <p class="q-note">${escapeHtml(comboNote)}</p>
            ${expiryText ? `<p class="q-note">Hiệu lực báo giá đến: ${escapeHtml(expiryText)}</p>` : ''}
            <div class="q-actions">
              <button type="button" class="q-btn" data-action="print-quote-pdf" onclick="window.print()">Tải PDF</button>
            </div>
          </section>`
      });
      return new Response(html, { status: 200, headers });
    }

    const heading = scrubPublicLine(snap.hotelName) || ogTitle;
    const metaCards = [];
    if (snap.dateRangeLabel) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Thời gian</div><div class="q-meta-val">${escapeHtml(scrubPublicLine(snap.dateRangeLabel))}</div></div>`);
    if (snap.paxSummary) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Số lượng khách</div><div class="q-meta-val">${escapeHtml(scrubPublicLine(snap.paxSummary))}</div></div>`);
    if (expiryText) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Hiệu lực báo giá đến</div><div class="q-meta-val">${escapeHtml(expiryText)}</div></div>`);
    if (snap.senderName) {
      const contact = scrubPublicLine(snap.senderName);
      if (contact) metaCards.push(`<div class="q-meta-item"><div class="q-meta-lbl">Tư vấn phụ trách</div><div class="q-meta-val">${escapeHtml(contact)}</div></div>`);
    }

    const cleanGrand = scrubPublicLine(snap.displayGrandTotal);
    const totalHtml = cleanGrand
      ? `<div class="q-total-box"><span class="q-total-lbl">Tổng tiền trọn gói</span><span class="q-total-val">${escapeHtml(cleanGrand)}</span></div>`
      : '';
    const galaHtml = buildGalaNotesHtml(snap.galaNotes);
    const topQrHtml = buildTopPaymentQrHtml(snap.paymentQr);

    const html = buildHtmlPage({
      title: ogTitle,
      ogTitle,
      isUnavailable: false,
      bodyHtml: `
        <header class="q-head">
          <div class="q-brand">${escapeHtml(scrubPublicLine(snap.brandName) || 'BÁO GIÁ DU LỊCH')}</div>
          <h1 class="q-title">${escapeHtml(heading)}</h1>
          ${snap.address ? `<p class="q-sub">${escapeHtml(scrubPublicLine(snap.address))}</p>` : ''}
        </header>
        <section class="q-body">
          ${topQrHtml}
          ${metaCards.length ? `<div class="q-meta-grid">${metaCards.join('')}</div>` : ''}
          <div class="q-text">${escapeHtml(scrubPublicMultiline(snap.quoteText || ''))}</div>
          ${totalHtml}
          ${galaHtml}
          <p class="q-note">${escapeHtml(scrubPublicLine(snap.disclaimer || ''))}</p>
          <div class="q-actions">
            <button type="button" class="q-btn" data-action="print-quote-pdf" onclick="window.print()">Tải PDF</button>
          </div>
        </section>`
    });

    return new Response(html, { status: 200, headers });
  } catch (_) {
    return new Response(buildUnavailablePageHtml('error'), { status: 410, headers });
  }
}
