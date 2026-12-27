/**
 * Times Travel CTV v6.11.10 — Unified White-Background A4 Unicode Customer Quote Viewer (functions/q/[[token]].js)
 * Serves https://ctv.timestravel.vn/q/<shareToken>
 * - Strict noindex, nofollow, noarchive (meta + X-Robots-Tag)
 * - Unified Empyrean White-Background A4 Unicode template (100% selectable Vietnamese text, #133C31 emerald accent)
 * - Syncs saved Times Travel company logo from ops_system_config (default mode) OR isolated CTV custom brand (0 Times Travel leak)
 * - Conditional VAT line [1.1]: ONLY shown when snap.vatIncluded === true
 * - Separate "Lựa chọn nâng hạng" block below Total (never added to main total; hidden when empty)
 * - Expired / disabled / invalid token: HTTP 410 Gone with exact message & NO PDF download
 * - 0 external CDN, 0 Emoji Unicode
 */
import {
  loadPublicSharedQuoteByToken,
  stripPhonesFromQuoteText,
  UNAVAILABLE_QUOTE_MESSAGE
} from '../api/quote-share.js';
import { renderQrSvgEdge } from '../_lib/qrSvgEdge.js';

const FORBIDDEN_PUBLIC_RE = /(?<![\p{L}\p{N}_])(?:giá\s*ctv|giá\s*vốn|giá\s*gốc|giá\s*net|tiền\s*lãi|cộng\s*lãi|hoa\s*hồng|thực\s*chi|nội\s*bộ|chiết\s*khấu\s*ctv|commitment|commit\s*20\d\d|quỹ\s*ôm|quy\s*om|ctkm|markup|actual\s*paid|actualpaid|commission|profit|unit\s*net|unitnet|total\s*net|totalnet|\bnett?\b)(?![\p{L}\p{N}_])/iu;

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripTimesTravelPublic(raw) {
  return String(raw ?? '')
    .replace(/https?:\/\/(?:[\w-]+\.)*timestravel\.vn\S*/gi, '')
    .replace(/\b(?:ctv\.)?timestravel\.vn\b/gi, '')
    .replace(/times\s*travel/gi, '')
    .replace(/du\s*lịch\s*nâng\s*tầm\s*trải\s*nghiệm/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s·\-–—|:,]+|[\s·\-–—|:,]+$/g, '')
    .trim();
}

function scrubPublicLine(raw, { isCustomBrand = false } = {}) {
  let s = stripPhonesFromQuoteText(String(raw ?? ''))
    .replace(/\n+/g, ' ')
    .replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '')
    .replace(/(\d)\s+đ(?=[\s/.,;:)\]-]|$)/giu, '$1đ')
    .trim();
  if (!s || FORBIDDEN_PUBLIC_RE.test(s)) return '';
  if (isCustomBrand) s = stripTimesTravelPublic(s);
  return s;
}

function scrubPublicMultiline(raw, { isCustomBrand = false } = {}) {
  const txt = stripPhonesFromQuoteText(String(raw ?? ''))
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((ln) => !FORBIDDEN_PUBLIC_RE.test(ln))
    .map((ln) => ln
      .replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '')
      .replace(/(\d)\s+đ(?=[\s/.,;:)\]-]|$)/giu, '$1đ'))
    .join('\n')
    .trim();
  return isCustomBrand ? stripTimesTravelPublic(txt) : txt;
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

function formatFullViDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (iso) return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}/${iso[1]}`;
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${dmy[3]}`;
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

function buildCustomFooterContact(snap) {
  const c = snap?.brandContacts && typeof snap.brandContacts === 'object' ? snap.brandContacts : {};
  const parts = [];
  if (c.phone) parts.push(`SĐT: ${stripTimesTravelPublic(c.phone)}`);
  if (c.zalo) parts.push(`Zalo: ${stripTimesTravelPublic(c.zalo)}`);
  if (c.website) parts.push(stripTimesTravelPublic(c.website));
  if (c.email) parts.push(stripTimesTravelPublic(c.email));
  if (parts.length) return parts.filter(Boolean).join(' · ');
  return stripTimesTravelPublic(snap?.brandContact || '');
}

function buildHtmlPage({ title, ogTitle, bodyHtml, isUnavailable = false, brandMode = 'times' }) {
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
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 14px 44px;
    background: #F4F7F5;
    color: #1A2B25;
    font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .q-shell {
    max-width: 794px;
    margin: 0 auto;
    background: #FFFFFF;
    border: 1px solid #DCE5E0;
    border-radius: 14px;
    box-shadow: 0 10px 30px rgba(19, 60, 49, 0.08);
    overflow: hidden;
  }
  .q-page {
    padding: 34px 40px 28px;
    background: #FFFFFF;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .q-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding-bottom: 14px;
    border-bottom: 1px solid #DCE5E0;
  }
  .q-top-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .q-brand-logo {
    display: block;
    max-height: 46px;
    max-width: 180px;
    width: auto;
    height: auto;
    object-fit: contain;
  }
  .q-brand-name {
    margin: 0;
    font-size: 21px;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: #133C31;
    line-height: 1.15;
  }
  .q-brand-sub {
    margin: 2px 0 0;
    font-size: 11px;
    color: #556960;
  }
  .q-top-right {
    text-align: right;
    flex-shrink: 0;
  }
  .q-doc-kind {
    margin: 0;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #133C31;
  }
  .q-doc-date {
    margin: 3px 0 0;
    font-size: 11.5px;
    color: #556960;
  }
  .q-hero {
    background: #FFFFFF;
    padding: 4px 0 10px;
    border-bottom: 1px solid #E7EFEA;
  }
  .q-eyebrow {
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #8C6D3F;
  }
  .q-title {
    margin: 0;
    font-size: 26px;
    font-weight: 800;
    line-height: 1.24;
    color: #133C31;
  }
  .q-sub {
    margin: 5px 0 0;
    font-size: 12.5px;
    color: #4D625A;
  }
  .q-sec {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .q-sec-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 10px;
  }
  .q-sec-title {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: #133C31;
  }
  .q-upgrade-diff {
    font-size: 12px;
    font-weight: 700;
    color: #133C31;
    background: #ECF3F0;
    border: 1px solid #C8DDD4;
    border-radius: 999px;
    padding: 2px 10px;
    white-space: nowrap;
  }
  .q-meta-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px 16px;
    padding: 14px 18px;
    background: #F7FAF8;
    border: 1px solid #DCE6E1;
    border-radius: 10px;
  }
  .q-meta-lbl {
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #566B63;
  }
  .q-meta-val {
    font-size: 13px;
    font-weight: 600;
    color: #142620;
    margin-top: 2px;
  }
  .q-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .q-table thead th {
    background: #133C31;
    color: #FFFFFF;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 10px 12px;
    text-align: left;
  }
  .q-table thead th:first-child { border-radius: 8px 0 0 8px; }
  .q-table thead th:last-child { border-radius: 0 8px 8px 0; }
  .q-table.is-upgrade thead th {
    background: #F1F6F3;
    color: #133C31;
    border-top: 1px solid #D5E2DC;
    border-bottom: 1px solid #D5E2DC;
  }
  .q-table th.is-num, .q-table td.is-num { text-align: right; white-space: nowrap; }
  .q-table tbody tr { border-bottom: 1px solid #E3ECE7; }
  .q-table tbody td { padding: 10px 12px; color: #1D2E28; vertical-align: top; }
  .q-table tbody td.is-item { font-weight: 600; color: #142620; }
  .q-table tbody td.is-total { font-weight: 700; color: #133C31; }
  .q-text {
    white-space: pre-wrap;
    word-break: break-word;
    background: #FFFFFF;
    border: 1px solid #DCE5E0;
    border-radius: 10px;
    padding: 14px 16px;
    font-size: 13.5px;
    line-height: 1.6;
    color: #1A2B25;
  }
  .q-combo-intro {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 700;
    color: #133C31;
  }
  .q-combo-list {
    margin: 0 0 12px;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .q-combo-list li.q-leg {
    padding-left: 16px;
    color: #4B5563;
    font-size: 13px;
  }
  .q-combo-prices {
    padding: 13px 16px;
    border-radius: 10px;
    background: #F7FAF8;
    border: 1px solid #DCE6E1;
  }
  .q-combo-price-head {
    margin: 0 0 6px;
    font-size: 13.5px;
    font-weight: 700;
    color: #133C31;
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
  .q-total-box {
    padding: 15px 20px;
    border-radius: 10px;
    background: #133C31;
    color: #FFFFFF;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }
  .q-total-lbl {
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    font-size: 13px;
    color: #FFFFFF;
  }
  .q-total-sub {
    margin: 4px 0 0;
    font-size: 11.5px;
    color: #DCECE6;
  }
  .q-total-val {
    font-weight: 800;
    color: #FFFFFF;
    font-size: 23px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .q-upgrade-box {
    border: 1px solid #DCE6E1;
    border-radius: 10px;
    padding: 13px 16px;
    background: #FAFDFB;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .q-list {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
    color: #263731;
  }
  .q-note {
    margin: 0;
    font-size: 12px;
    color: #556960;
  }
  .q-footer {
    margin-top: 8px;
    padding-top: 12px;
    border-top: 1px solid #DCE5E0;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .q-footer-thanks {
    margin: 0;
    font-size: 12.5px;
    font-weight: 700;
    color: #133C31;
  }
  .q-footer-contact {
    margin: 0;
    font-size: 12px;
    color: #556960;
    text-align: right;
  }
  .q-actions {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .q-btn {
    min-height: 44px;
    padding: 10px 18px;
    border-radius: 10px;
    border: 1px solid #133C31;
    background: #133C31;
    color: #FFFFFF;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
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
    padding: 12px 14px;
    border-radius: 10px;
    background: #FFFBEB;
    border: 1px solid #FDE68A;
    color: #78350F;
    font-size: 13px;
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
    padding: 16px;
    border-radius: 12px;
    background: #FFFDF7;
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
    color: #133C31;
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
    background: #133C31;
    color: #FFFFFF;
    text-decoration: none;
    font-size: 12.5px;
    font-weight: 700;
  }
  @media (max-width: 600px) {
    .q-page { padding: 20px 16px; }
    .q-meta-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .q-title { font-size: 21px; }
  }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .q-shell { box-shadow: none; border: 0; border-radius: 0; max-width: 100%; }
    .q-page { padding: 28px 34px; }
    .q-actions, .q-payqr-banks { display: none !important; }
  }
</style>
</head>
<body>
  <main class="q-shell" data-quote-status="${isUnavailable ? 'unavailable' : 'active'}" data-quote-brand-mode="${escapeHtml(brandMode)}">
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

function buildGalaNotesHtml(galaNotes, { isCustomBrand = false } = {}) {
  if (!Array.isArray(galaNotes) || !galaNotes.length) return '';
  const items = galaNotes
    .map((g) => scrubPublicLine(typeof g === 'string' ? g : (g?.noteText || g?.label || ''), { isCustomBrand }))
    .filter(Boolean);
  if (!items.length) return '';
  return `<div class="q-gala-box" data-quote-gala-notes="1">
    <strong>Lưu ý bữa tối Gala (chưa cộng vào tổng)</strong>
    <ul>${items.map((txt) => `<li>${escapeHtml(txt)}</li>`).join('')}</ul>
  </div>`;
}

function buildUnifiedHeaderHtml({ snap, docKind, reportDateText, companyBrandLogoDataUrl }) {
  const isCustomBrand = snap.brandMode === 'custom';
  let leftHtml = '';
  if (isCustomBrand) {
    const safeBrand = stripTimesTravelPublic(snap.brandName || '') || 'BÁO GIÁ DỊCH VỤ';
    const logoTag = snap.brandLogoDataUrl
      ? `<img class="q-brand-logo" data-q-custom-brand-logo="1" src="${escapeHtml(snap.brandLogoDataUrl)}" alt="${escapeHtml(safeBrand)}">`
      : '';
    leftHtml = `${logoTag}<div><p class="q-brand-name">${escapeHtml(safeBrand)}</p></div>`;
  } else if (companyBrandLogoDataUrl) {
    leftHtml = `<img class="q-brand-logo" data-q-company-brand-logo="1" src="${escapeHtml(companyBrandLogoDataUrl)}" alt="Times Travel">`;
  } else {
    leftHtml = `<div><p class="q-brand-name">TIMES TRAVEL</p><p class="q-brand-sub">Du lịch nâng tầm trải nghiệm</p></div>`;
  }
  const safeKind = isCustomBrand ? (stripTimesTravelPublic(docKind) || 'BÁO GIÁ DỊCH VỤ') : docKind;
  return `<header class="q-top">
    <div class="q-top-left">${leftHtml}</div>
    <div class="q-top-right">
      <p class="q-doc-kind">${escapeHtml(safeKind)}</p>
      ${reportDateText ? `<p class="q-doc-date">Ngày báo giá ${escapeHtml(reportDateText)}</p>` : ''}
    </div>
  </header>`;
}

function buildUnifiedFooterHtml(snap) {
  const isCustomBrand = snap.brandMode === 'custom';
  if (isCustomBrand) {
    const safeBrand = stripTimesTravelPublic(snap.brandName || '');
    const thanks = safeBrand ? `${safeBrand} trân trọng cảm ơn Quý khách.` : 'Trân trọng cảm ơn Quý khách.';
    const contact = buildCustomFooterContact(snap);
    return `<footer class="q-footer">
      <p class="q-footer-thanks">${escapeHtml(thanks)}</p>
      ${contact ? `<p class="q-footer-contact">${escapeHtml(contact)}</p>` : ''}
    </footer>`;
  }
  const sender = scrubPublicLine(snap.senderName || '');
  const contact = sender ? `timestravel.vn · ${sender}` : 'timestravel.vn';
  return `<footer class="q-footer">
    <p class="q-footer-thanks">Times Travel trân trọng cảm ơn Quý khách.</p>
    <p class="q-footer-contact">${escapeHtml(contact)}</p>
  </footer>`;
}

function buildUpgradeOptionsHtml(upgradeOptions, nights, { isCustomBrand = false } = {}) {
  const list = Array.isArray(upgradeOptions) ? upgradeOptions.filter((u) => u && u.roomName && (u.totalPrice > 0 || u.unitPricePerNight > 0)) : [];
  if (!list.length) return '';
  const firstDiff = list[0]?.diffPerNight;
  const allSameDiff = list.every((u) => u.diffPerNight === firstDiff);
  let badgeHtml = '';
  if (allSameDiff && Number.isFinite(firstDiff) && firstDiff !== 0) {
    const badgeLabel = firstDiff > 0
      ? `Thêm +${formatVndSimple(firstDiff)}/đêm`
      : `Tiết kiệm ${formatVndSimple(Math.abs(firstDiff))}/đêm`;
    badgeHtml = `<span class="q-upgrade-diff" data-quote-upgrade-diff="1">${escapeHtml(badgeLabel)}</span>`;
  }
  const nightsLbl = Math.max(1, Number(nights || list[0]?.nights || 1));
  const rowsHtml = list.map((u) => {
    const nameClean = scrubPublicLine(u.roomName, { isCustomBrand });
    const inlineDiff = (!allSameDiff && Number.isFinite(u.diffPerNight) && u.diffPerNight !== 0)
      ? ` (${u.diffPerNight > 0 ? `+${formatVndSimple(u.diffPerNight)}` : `-${formatVndSimple(Math.abs(u.diffPerNight))}`}/đêm)`
      : '';
    const unitStr = u.unitPricePerNight > 0 ? formatVndSimple(u.unitPricePerNight) : '—';
    const totalStr = u.totalPrice > 0 ? formatVndSimple(u.totalPrice) : '—';
    return `<tr>
      <td class="is-item">${escapeHtml(`${nameClean}${inlineDiff}`)}</td>
      <td class="is-num">${escapeHtml(unitStr)}</td>
      <td class="is-num is-total">${escapeHtml(totalStr)}</td>
    </tr>`;
  }).join('');

  return `<section class="q-upgrade-box" data-quote-upgrade-section="1">
    <div class="q-sec-head">
      <h2 class="q-sec-title">Lựa chọn nâng hạng</h2>
      ${badgeHtml}
    </div>
    <table class="q-table is-upgrade">
      <thead>
        <tr>
          <th>Hạng phòng</th>
          <th class="is-num">Đơn giá / đêm</th>
          <th class="is-num">Tổng ${nightsLbl} đêm</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </section>`;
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
    const isCustomBrand = snap.brandMode === 'custom';
    const companyBrandLogoDataUrl = isCustomBrand ? '' : String(q.companyBrandLogoDataUrl || '');
    const ogTitle = scrubPublicLine(snap.previewTitle, { isCustomBrand }) || 'Báo giá du lịch';
    const expiryText = formatViExpiry(q.expiresAt);
    const reportDateText = snap.reportDate || formatFullViDate(q.publishedAt) || formatFullViDate(new Date().toISOString());

    const isStructuredCombo = snap.quoteType === 'combo' && (
      (Array.isArray(snap.perPersonLines) && snap.perPersonLines.some((r) => Number(r?.count || 0) > 0))
      || (Array.isArray(snap.services) && snap.services.length > 0)
      || (Array.isArray(snap.flightItineraryLines) && snap.flightItineraryLines.length > 0)
      || /BÁO GIÁ COMBO/i.test(String(snap.quoteText || ''))
    );

    if (isStructuredCombo) {
      const hotelTitle = scrubPublicLine(snap.hotelName, { isCustomBrand }) || (isCustomBrand ? 'Combo nghỉ dưỡng' : 'Times Travel Combo');
      const compactRange = formatCompactComboRange(snap.fromDate, snap.toDate, snap.dateRangeLabel);
      const subLine = compactRange ? `${hotelTitle.toUpperCase()} | ${compactRange}` : hotelTitle.toUpperCase();

      const rawItin = (Array.isArray(snap.flightItineraryLines) ? snap.flightItineraryLines : [])
        .map((l) => scrubPublicLine(l, { isCustomBrand }))
        .filter(Boolean);
      const flightLegs = rawItin.filter((l) => /^Chiều\s+(?:đi|về)/i.test(l));
      const flightHeader = rawItin.find((l) => !/^Chiều\s+(?:đi|về)/i.test(l)) || '';
      const hasFlight = Boolean(
        flightHeader
        || flightLegs.length > 0
        || /chuyến\s+bay|vé\s+máy\s+bay/i.test(String(snap.quoteText || ''))
      );

      const roomsSummary = scrubPublicLine(snap.roomsSummary, { isCustomBrand })
        || (Array.isArray(snap.rooms)
          ? snap.rooms.map((r) => scrubPublicLine(r?.roomName, { isCustomBrand })).filter(Boolean).join('; ')
          : '');
      const bulletItems = [];
      const seenBullets = new Set();
      const pushBullet = (txt) => {
        const clean = scrubPublicLine(txt, { isCustomBrand });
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
        const cleanSrv = scrubPublicLine(srv, { isCustomBrand });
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
        || (Number.isFinite(snap.grandTotal) && snap.grandTotal > 0 ? formatVndSimple(snap.grandTotal) : ''),
        { isCustomBrand }
      );
      const vatLineHtml = snap.vatIncluded === true
        ? '<p class="q-total-sub" data-quote-vat-line="1">Đã bao gồm thuế VAT và phí dịch vụ theo tiêu chuẩn chương trình.</p>'
        : '';
      const totalHtml = displayTotal
        ? `<div class="q-total-box" data-quote-grand-total-bar="1"><div><div class="q-total-lbl">TỔNG TIỀN TRỌN GÓI</div>${vatLineHtml}</div><span class="q-total-val" data-quote-grand-total-val="1">${escapeHtml(displayTotal)}</span></div>`
        : '';

      const bulletsHtml = bulletItems.length
        ? `<ul class="q-combo-list">${bulletItems.map((it) => (
          it.kind === 'leg'
            ? `<li class="q-leg">${escapeHtml(it.text)}</li>`
            : `<li>• ${escapeHtml(it.text)}</li>`
        )).join('')}</ul>`
        : `<div class="q-text">${escapeHtml(scrubPublicMultiline(snap.quoteText || '', { isCustomBrand }))}</div>`;

      const comboNote = hasFlight
        ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
        : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.';

      const headerHtml = buildUnifiedHeaderHtml({ snap, docKind: 'BÁO GIÁ COMBO', reportDateText, companyBrandLogoDataUrl });
      const upgradeHtml = buildUpgradeOptionsHtml(snap.upgradeOptions, snap.nights, { isCustomBrand });
      const galaHtml = buildGalaNotesHtml(snap.galaNotes, { isCustomBrand });
      const topQrHtml = buildTopPaymentQrHtml(snap.paymentQr);
      const footerHtml = buildUnifiedFooterHtml(snap);

      const html = buildHtmlPage({
        title: ogTitle,
        ogTitle,
        brandMode: snap.brandMode || 'times',
        isUnavailable: false,
        bodyHtml: `<div class="q-page">
          ${headerHtml}
          <section class="q-hero">
            <p class="q-eyebrow">BÁO GIÁ COMBO NGHỈ DƯỠNG</p>
            <h1 class="q-title">${escapeHtml(subLine)}</h1>
          </section>
          ${topQrHtml}
          <section class="q-sec">
            <p class="q-combo-intro">Kính gửi Quý khách, combo bao gồm:</p>
            ${bulletsHtml}
          </section>
          ${priceBlockHtml}
          ${totalHtml}
          ${upgradeHtml}
          ${galaHtml}
          <p class="q-note">${escapeHtml(comboNote)}${expiryText ? ` · Hiệu lực báo giá đến: ${escapeHtml(expiryText)}` : ''}</p>
          ${footerHtml}
          <div class="q-actions">
            <button type="button" class="q-btn" data-action="print-quote-pdf" onclick="window.print()">Tải PDF</button>
          </div>
        </div>`
      });
      return new Response(html, { status: 200, headers });
    }

    // Unified Stay / Hotel Quote Template (Empyrean White A4 Unicode)
    const heading = scrubPublicLine(snap.hotelName, { isCustomBrand }) || ogTitle;
    const starEyebrow = snap.stars
      ? `${/resort|wellness|villa/i.test(heading) ? 'RESORT' : 'KHÁCH SẠN'} ${snap.stars} SAO`
      : '';
    const checkInVi = formatFullViDate(snap.fromDate);
    const checkOutVi = formatFullViDate(snap.toDate);
    const nightsVal = Number(snap.nights || 0);
    const primaryRoom = scrubPublicLine(snap.roomName || snap.rooms?.[0]?.roomName || '', { isCustomBrand });
    const roomsCount = Math.max(1, Number(snap.roomsCount || snap.rooms?.[0]?.qty || 1));

    const metaCells = [];
    if (checkInVi || checkOutVi) {
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Nhận phòng</div><div class="q-meta-val">${escapeHtml(checkInVi || '—')}</div></div>`);
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Trả phòng</div><div class="q-meta-val">${escapeHtml(checkOutVi || '—')}</div></div>`);
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Thời gian</div><div class="q-meta-val">${escapeHtml(nightsVal > 0 ? `${nightsVal} đêm` : (scrubPublicLine(snap.dateRangeLabel, { isCustomBrand }) || '—'))}</div></div>`);
    } else if (snap.dateRangeLabel) {
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Thời gian</div><div class="q-meta-val">${escapeHtml(scrubPublicLine(snap.dateRangeLabel, { isCustomBrand }))}</div></div>`);
    }
    if (primaryRoom) {
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Hạng phòng</div><div class="q-meta-val">${escapeHtml(primaryRoom)}</div></div>`);
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Số phòng</div><div class="q-meta-val">${escapeHtml(`${roomsCount} phòng`)}</div></div>`);
    }
    if (snap.paxSummary) {
      metaCells.push(`<div class="q-meta-item"><div class="q-meta-lbl">Số khách</div><div class="q-meta-val">${escapeHtml(scrubPublicLine(snap.paxSummary, { isCustomBrand }))}</div></div>`);
    }

    const costRows = Array.isArray(snap.costRows) ? snap.costRows.filter((r) => r && r.item) : [];
    let detailSectionHtml = '';
    if (costRows.length > 0) {
      const trs = costRows.map((r) => {
        const unitDisplay = r.displayUnitPrice || (Number.isFinite(r.unitPrice) && r.unitPrice > 0 ? formatVndSimple(r.unitPrice) : '—');
        const totalDisplay = r.displayLineTotal || (Number.isFinite(r.lineTotal) && r.lineTotal > 0 ? formatVndSimple(r.lineTotal) : '—');
        return `<tr>
          <td class="is-item">${escapeHtml(scrubPublicLine(r.item, { isCustomBrand }))}</td>
          <td>${escapeHtml(scrubPublicLine(r.qty || '—', { isCustomBrand }))}</td>
          <td class="is-num">${escapeHtml(unitDisplay)}</td>
          <td class="is-num is-total">${escapeHtml(totalDisplay)}</td>
        </tr>`;
      }).join('');
      detailSectionHtml = `<section class="q-sec" data-quote-cost-table="1">
        <div class="q-sec-head"><h2 class="q-sec-title">Chi tiết chi phí</h2></div>
        <table class="q-table">
          <thead>
            <tr>
              <th>Dịch vụ</th>
              <th>Số lượng</th>
              <th class="is-num">Đơn giá / đêm</th>
              <th class="is-num">Thành tiền</th>
            </tr>
          </thead>
          <tbody>${trs}</tbody>
        </table>
      </section>`;
    } else if (snap.quoteText) {
      detailSectionHtml = `<div class="q-text">${escapeHtml(scrubPublicMultiline(snap.quoteText || '', { isCustomBrand }))}</div>`;
    }

    const cleanGrand = scrubPublicLine(
      snap.displayGrandTotal || (Number.isFinite(snap.grandTotal) && snap.grandTotal > 0 ? formatVndSimple(snap.grandTotal) : ''),
      { isCustomBrand }
    );
    const vatLineHtml = snap.vatIncluded === true
      ? '<p class="q-total-sub" data-quote-vat-line="1">Đã bao gồm thuế VAT và phí dịch vụ theo tiêu chuẩn chương trình.</p>'
      : '';
    const totalHtml = cleanGrand
      ? `<div class="q-total-box" data-quote-grand-total-bar="1"><div><div class="q-total-lbl">TỔNG TIỀN TRỌN GÓI</div>${vatLineHtml}</div><span class="q-total-val" data-quote-grand-total-val="1">${escapeHtml(cleanGrand)}</span></div>`
      : '';

    const upgradeHtml = buildUpgradeOptionsHtml(snap.upgradeOptions, nightsVal, { isCustomBrand });
    const includesList = (Array.isArray(snap.includes) ? snap.includes : []).map((l) => scrubPublicLine(l, { isCustomBrand })).filter(Boolean);
    const includesHtml = includesList.length
      ? `<section class="q-sec"><div class="q-sec-head"><h2 class="q-sec-title">Quyền lợi bao gồm</h2></div><ul class="q-list">${includesList.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul></section>`
      : '';
    const galaHtml = buildGalaNotesHtml(snap.galaNotes, { isCustomBrand });
    const topQrHtml = buildTopPaymentQrHtml(snap.paymentQr);
    const headerHtml = buildUnifiedHeaderHtml({ snap, docKind: 'BÁO GIÁ NGHỈ DƯỠNG', reportDateText, companyBrandLogoDataUrl });
    const footerHtml = buildUnifiedFooterHtml(snap);

    const html = buildHtmlPage({
      title: ogTitle,
      ogTitle,
      brandMode: snap.brandMode || 'times',
      isUnavailable: false,
      bodyHtml: `<div class="q-page">
        ${headerHtml}
        <section class="q-hero">
          ${starEyebrow ? `<p class="q-eyebrow">${escapeHtml(starEyebrow)}</p>` : ''}
          <h1 class="q-title">${escapeHtml(heading)}</h1>
          ${snap.address ? `<p class="q-sub">${escapeHtml(scrubPublicLine(snap.address, { isCustomBrand }))}</p>` : ''}
        </section>
        ${topQrHtml}
        ${metaCells.length ? `<section class="q-sec" data-quote-stay-info="1"><div class="q-sec-head"><h2 class="q-sec-title">Thông tin lưu trú</h2></div><div class="q-meta-grid">${metaCells.join('')}</div></section>` : ''}
        ${detailSectionHtml}
        ${totalHtml}
        ${upgradeHtml}
        ${includesHtml}
        ${galaHtml}
        <p class="q-note">${escapeHtml(scrubPublicLine(snap.disclaimer || '', { isCustomBrand }))}${expiryText ? ` · Hiệu lực báo giá đến: ${escapeHtml(expiryText)}` : ''}</p>
        ${footerHtml}
        <div class="q-actions">
          <button type="button" class="q-btn" data-action="print-quote-pdf" onclick="window.print()">Tải PDF</button>
        </div>
      </div>`
    });

    return new Response(html, { status: 200, headers });
  } catch (_) {
    return new Response(buildUnavailablePageHtml('error'), { status: 410, headers });
  }
}
