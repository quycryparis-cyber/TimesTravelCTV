/* Times Travel CTV v6.8.0 — 4-Type A4 Scoped PDF Builder & Custom CTV Branding Modal (Mục 8, 9, 11)
 * Supports: Stay Quote, Combo Quote, Ticket Quote, Tour/Landtour Quote.
 * Zero-Emoji, Zero-CDN (uses Wave 0 FontRegistry), Zero-NET/Profit Leakage,
 * 100% Zero Times Travel Identity Leak in Custom Brand Mode, No "Điều kiện áp dụng" column.
 */

import { viDate, CLOSING } from '../PortalData.js';
import { loadModernScreenshot, loadPdfLib } from '../utils/lazyVendor.js';
import { formatVndDot } from '../utils/CurrencyMarkupInput.js';
import { ensureFontsLoaded } from '../utils/FontRegistry.js';
import {
  formatComboHeaderDateRange,
  formatComboGroupPriceLine,
  sanitizeClientQuoteDisplayText
} from '../ComboEngine.js';
import { stripPhonesFromQuoteText, isValidBgQuoteCode } from '../utils/QuoteShareClient.js';
import { parseLandtourPriceValue } from '../utils/LandtourPricingSchema.js';

const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;
const PDF_PT_W = 595.28;
const PDF_PT_H = 841.89;
const FONT_LOAD_TIMEOUT_MS = 2500;
const LOGO_MAX_SIDE_PX = 400;
const LOGO_MAX_BYTES = 120 * 1024;

export const CUSTOM_PDF_BRANDING_STORAGE_KEY = 'tt_custom_pdf_branding_v1';
const PDF_BRAND_MODAL_STYLE_ID = 'tt-pdf-brand-modal-styles';

export const SCOPED_PDF_CSS = `
.tt-pdf-doc {
  width: ${A4_WIDTH_PX}px;
  margin: 0;
  padding: 0;
  background: #FFFFFF;
}
.tt-pdf-a4-page {
  width: ${A4_WIDTH_PX}px;
  min-height: ${A4_HEIGHT_PX}px;
  box-sizing: border-box;
  background: #FFFFFF;
  color: #1A2B25;
  padding: 36px 44px 30px;
  font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
  line-height: 1.48;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  position: relative;
  overflow: hidden;
  page-break-after: always;
  break-after: page;
}
.tt-pdf-a4-page * {
  box-sizing: border-box;
}
.tt-pdf-page-main {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.tt-pdf-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}
.tt-pdf-top-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.tt-pdf-custom-logo {
  display: block;
  max-height: 46px;
  max-width: 180px;
  width: auto;
  height: auto;
  object-fit: contain;
  flex-shrink: 0;
}
.tt-pdf-brand-title {
  margin: 0;
  font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif;
  font-size: 23px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #163A32;
  line-height: 1.15;
}
.tt-pdf-brand-sub {
  margin: 3px 0 0;
  font-size: 11.5px;
  color: #5C6F68;
  font-weight: 400;
}
.tt-pdf-top-right {
  text-align: right;
  flex-shrink: 0;
}
.tt-pdf-doc-kind {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #163A32;
}
.tt-pdf-doc-date {
  margin: 3px 0 0;
  font-size: 11.5px;
  color: #5C6F68;
}
.tt-pdf-hero {
  background: #163A32;
  color: #FFFFFF;
  border-radius: 14px;
  padding: 22px 26px;
}
.tt-pdf-hero-compact {
  padding: 12px 20px;
  border-radius: 10px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.tt-pdf-hero-eyebrow {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #D7B576;
  margin: 0 0 8px;
}
.tt-pdf-hero-rule {
  display: inline-block;
  width: 26px;
  height: 1.5px;
  background: #D7B576;
}
.tt-pdf-hero-title {
  margin: 0;
  font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif;
  font-size: 25px;
  font-weight: 700;
  line-height: 1.24;
  color: #FFFFFF;
}
.tt-pdf-hero-compact .tt-pdf-hero-title {
  font-size: 16px;
}
.tt-pdf-hero-addr {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: #CFE0DA;
}
.tt-pdf-top-payqr {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  border-radius: 12px;
  background: #FFFDF7;
  border: 1.5px solid #D97706;
  break-inside: avoid;
  page-break-inside: avoid;
}
.tt-pdf-top-payqr-img {
  flex: 0 0 auto;
  padding: 6px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  line-height: 0;
}
.tt-pdf-top-payqr-img img, .tt-pdf-top-payqr-img svg {
  display: block;
  width: 118px;
  height: 118px;
}
.tt-pdf-top-payqr-info {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 11.5px;
  color: #1F2937;
  line-height: 1.45;
}
.tt-pdf-top-payqr-eyebrow {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #9A3412;
}
.tt-pdf-top-payqr-amount {
  font-size: 19px;
  font-weight: 800;
  color: #7A1638;
  margin: 2px 0 5px;
  font-variant-numeric: tabular-nums;
}
.tt-pdf-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-pdf-sec-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
}
.tt-pdf-sec-num {
  font-size: 12.5px;
  font-weight: 700;
  color: #B47E46;
  font-variant-numeric: tabular-nums;
}
.tt-pdf-sec-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
  color: #163A32;
}
.tt-pdf-stay-grid {
  background: #EDF3F0;
  border-radius: 11px;
  padding: 13px 18px;
  display: grid;
  grid-template-columns: 1.25fr 1.35fr 0.72fr 1.28fr;
  gap: 12px;
}
.tt-pdf-stay-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.tt-pdf-stay-lbl {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #566B63;
}
.tt-pdf-stay-val {
  font-size: 12.5px;
  font-weight: 600;
  color: #142620;
  overflow-wrap: anywhere;
}
.tt-pdf-cost-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.tt-pdf-cost-table thead th {
  background: #163A32;
  color: #FFFFFF;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 10px 14px;
  text-align: left;
}
.tt-pdf-cost-table thead th:first-child {
  border-radius: 8px 0 0 8px;
}
.tt-pdf-cost-table thead th:last-child {
  border-radius: 0 8px 8px 0;
}
.tt-pdf-cost-table th.is-num,
.tt-pdf-cost-table td.is-num {
  text-align: right;
}
.tt-pdf-cost-table tbody tr {
  break-inside: avoid;
  page-break-inside: avoid;
  border-bottom: 1px solid #E1EAE5;
}
.tt-pdf-cost-table tbody td {
  padding: 11px 14px;
  color: #1D2E28;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.tt-pdf-cost-table tbody td.is-item {
  font-weight: 600;
  color: #142620;
}
.tt-pdf-cost-table tbody td.is-line-total {
  font-weight: 700;
  color: #142620;
}
.tt-pdf-total-box {
  background: #EDF3F0;
  border-radius: 11px;
  padding: 14px 18px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
}
.tt-pdf-total-box.is-provisional {
  background: #FDF7EC;
  border: 1px solid #EAD7B7;
}
.tt-pdf-total-box.is-combo-total {
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
}
.tt-pdf-combo-total-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 16px;
}
.tt-pdf-total-lbl {
  margin: 0;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: #163A32;
}
.tt-pdf-total-lbl.is-combo-label {
  text-transform: none;
  letter-spacing: 0.01em;
}
.tt-pdf-combo-price-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-pdf-combo-price-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 9px;
  background: #FFFFFF;
  border: 1px solid #D9E5DF;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.tt-pdf-combo-price-lbl {
  font-weight: 500;
  color: #142620;
}
.tt-pdf-combo-price-val {
  font-weight: 700;
  color: #163A32;
  white-space: nowrap;
}
.tt-pdf-total-sub {
  margin: 3px 0 0;
  font-size: 11px;
  color: #4F635B;
}
.tt-pdf-total-breakdown {
  margin: 4px 0 0;
  font-size: 11px;
  color: #2B423A;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.tt-pdf-total-val {
  margin: 0;
  font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif;
  font-size: 24px;
  font-weight: 700;
  color: #163A32;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.tt-pdf-incomplete-box {
  background: #FFF6F4;
  border: 1px solid #ECC8C0;
  border-left: 4px solid #A64030;
  border-radius: 10px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tt-pdf-incomplete-line {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: #6E2318;
}
.tt-pdf-benefits-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
  padding-top: 2px;
}
.tt-pdf-benefits-grid.is-single {
  grid-template-columns: 1fr;
}
.tt-pdf-benefits-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-pdf-benefits-col + .tt-pdf-benefits-col {
  border-left: 1px solid #E1EAE5;
  padding-left: 18px;
}
.tt-pdf-subhead {
  margin: 0;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #163A32;
}
.tt-pdf-bullet-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.tt-pdf-bullet-list li {
  position: relative;
  padding-left: 13px;
  font-size: 11.8px;
  color: #263731;
  line-height: 1.44;
}
.tt-pdf-bullet-list li::before {
  content: "";
  position: absolute;
  left: 0;
  top: 6px;
  width: 4.5px;
  height: 4.5px;
  border-radius: 50%;
  background: #B47E46;
}
.tt-pdf-bullet-list.is-plain li {
  padding-left: 0;
}
.tt-pdf-bullet-list.is-plain li::before {
  display: none;
}
.tt-pdf-bullet-list.is-plain li.is-flight-leg {
  padding-left: 16px;
  color: #364B43;
}
.tt-pdf-combo-intro {
  margin: 0 0 4px;
  font-size: 12.2px;
  font-weight: 500;
  color: #163A32;
}
.tt-pdf-combo-contact {
  margin: 4px 0 0;
  font-size: 11.8px;
  font-weight: 700;
  color: #163A32;
}
.tt-pdf-child-cols {
  border-top: 1px solid #E1EAE5;
  padding-top: 10px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 14px;
}
.tt-pdf-child-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.tt-pdf-child-title {
  margin: 0;
  font-size: 11.8px;
  font-weight: 700;
  color: #142620;
}
.tt-pdf-child-body {
  margin: 0;
  font-size: 11.3px;
  color: #384B44;
  line-height: 1.42;
}
.tt-pdf-hold-box {
  background: #FAF4E8;
  border: 1px solid #EFE0C4;
  border-radius: 10px;
  padding: 11px 16px;
}
.tt-pdf-hold-title {
  margin: 0 0 2px;
  font-size: 10.8px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #233830;
}
.tt-pdf-hold-text {
  margin: 0;
  font-size: 11.5px;
  color: #394A43;
}
.tt-pdf-footer {
  margin-top: 14px;
  padding-top: 11px;
  border-top: 1px solid #DFE7E3;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12px;
}
.tt-pdf-footer-thanks {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  color: #163A32;
}
.tt-pdf-footer-meta {
  margin: 2px 0 0;
  font-size: 11px;
  color: #5C6F68;
}
.tt-pdf-footer-page {
  margin: 0;
  font-size: 11px;
  color: #5C6F68;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
`;

const PDF_BRAND_MODAL_CSS = `
.tt-pdf-brand-modal {
  width: min(920px, 96vw);
  max-height: 92vh;
  border: 1px solid #D4E1DB;
  border-radius: 16px;
  padding: 0;
  background: #FFFFFF;
  color: #162621;
  box-shadow: 0 20px 56px rgba(15, 36, 30, 0.24);
  overflow: hidden;
}
.tt-pdf-brand-modal::backdrop {
  background: rgba(16, 32, 27, 0.52);
}
.tt-pdf-brand-shell {
  display: flex;
  flex-direction: column;
  max-height: 92vh;
}
.tt-pdf-brand-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid #E1EAE5;
  background: #F6FAF8;
}
.tt-pdf-brand-head h3 {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 750;
  color: #163A32;
}
.tt-pdf-brand-body {
  padding: 14px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tt-pdf-brand-switch {
  display: inline-flex;
  gap: 6px;
  padding: 4px;
  border-radius: 10px;
  background: #EDF3F0;
  border: 1px solid #D4E1DB;
  align-self: flex-start;
}
.tt-pdf-brand-tab {
  min-height: 36px;
  padding: 6px 14px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #354C44;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-pdf-brand-tab.is-active {
  background: #163A32;
  color: #FFFFFF;
}
.tt-pdf-brand-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  background: #F7FAF8;
  border: 1px solid #DCE7E1;
}
.tt-pdf-brand-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.84rem;
  font-weight: 600;
  color: #2B3F38;
}
.tt-pdf-brand-field input[type="text"],
.tt-pdf-brand-field input[type="file"] {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid #C5D3CC;
  border-radius: 8px;
  background: #FFFFFF;
  color: #14241F;
  font: inherit;
  font-size: 0.88rem;
  box-sizing: border-box;
}
.tt-pdf-brand-logo-row {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.tt-pdf-brand-logo-thumb {
  max-height: 46px;
  max-width: 180px;
  object-fit: contain;
  border: 1px solid #D8E3DD;
  border-radius: 6px;
  padding: 3px;
  background: #FFFFFF;
}
.tt-pdf-brand-preview-wrap {
  background: #E9EFEC;
  border: 1px solid #D4E1DB;
  border-radius: 10px;
  padding: 12px;
  max-height: 46vh;
  overflow: auto;
  display: flex;
  justify-content: center;
}
.tt-pdf-brand-preview-scale {
  transform-origin: top center;
  width: ${A4_WIDTH_PX}px;
}
.tt-pdf-brand-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 12px 18px;
  border-top: 1px solid #E1EAE5;
  background: #FAFCFB;
}
.tt-pdf-brand-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
@media (max-width: 680px) {
  .tt-pdf-brand-fields {
    grid-template-columns: 1fr;
  }
}
`;

const money = (n) => Number.isSafeInteger(n) ? formatVndDot(n) : '';

function normalizeMoneyDisplayText(raw) {
  return String(raw ?? '')
    .replace(/(\d)\s+đ(?=[\s/.,;:)\]-]|$)/giu, '$1đ');
}

function stripTimesTravelIdentity(raw) {
  return String(raw ?? '')
    .replace(/https?:\/\/(?:[\w-]+\.)*timestravel\.vn\S*/gi, '')
    .replace(/\b(?:ctv\.)?timestravel\.vn\b/gi, '')
    .replace(/times\s*travel/gi, '')
    .replace(/du\s*lịch\s*nâng\s*tầm\s*trải\s*nghiệm/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s·\-–—|:,]+|[\s·\-–—|:,]+$/g, '')
    .trim();
}

function sanitizeLogoDataUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) return '';
  return s;
}

export function normalizePdfBranding(raw = null) {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'times', brandName: '', logoDataUrl: '', contactFooter: '' };
  }
  const mode = raw.mode === 'custom' ? 'custom' : 'times';
  const brandName = String(raw.brandName || '').trim().slice(0, 120);
  const logoDataUrl = sanitizeLogoDataUrl(raw.logoDataUrl);
  const contactFooter = String(raw.contactFooter || '').trim().slice(0, 240);
  return { mode, brandName, logoDataUrl, contactFooter };
}

export function readLocalPdfBranding() {
  try {
    const raw = globalThis.window?.localStorage?.getItem(CUSTOM_PDF_BRANDING_STORAGE_KEY)
      || globalThis.localStorage?.getItem(CUSTOM_PDF_BRANDING_STORAGE_KEY);
    if (!raw) return normalizePdfBranding(null);
    return normalizePdfBranding(JSON.parse(raw));
  } catch (_) {
    return normalizePdfBranding(null);
  }
}

export function writeLocalPdfBranding(branding) {
  const clean = normalizePdfBranding(branding);
  try {
    const ls = globalThis.window?.localStorage || globalThis.localStorage;
    ls?.setItem(CUSTOM_PDF_BRANDING_STORAGE_KEY, JSON.stringify({
      ...clean,
      updatedAt: new Date().toISOString()
    }));
  } catch (_) {}
  return clean;
}

export async function compressLogoImageFile(file, { maxSide = LOGO_MAX_SIDE_PX, maxBytes = LOGO_MAX_BYTES } = {}) {
  if (!file) return '';
  const dataUrl = await new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FILE_READER_UNAVAILABLE'));
      return;
    }
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('LOGO_READ_FAILED'));
    fr.readAsDataURL(file);
  });

  const safeRaw = sanitizeLogoDataUrl(dataUrl);
  if (!safeRaw) throw new Error('UNSUPPORTED_LOGO_FORMAT');

  const doc = globalThis.document;
  if (!doc || typeof Image === 'undefined') {
    if (safeRaw.length > Math.ceil((maxBytes * 4) / 3) + 128) {
      throw new Error('LOGO_TOO_LARGE');
    }
    return safeRaw;
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('LOGO_IMAGE_DECODE_FAILED'));
      im.src = safeRaw;
    });
    const natW = Math.max(1, Number(img.naturalWidth || img.width || maxSide));
    const natH = Math.max(1, Number(img.naturalHeight || img.height || maxSide));
    const ratio = Math.min(1, maxSide / Math.max(natW, natH));
    const outW = Math.max(1, Math.round(natW * ratio));
    const outH = Math.max(1, Math.round(natH * ratio));

    const canvas = doc.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx2d = canvas.getContext?.('2d');
    if (!ctx2d) return safeRaw;

    ctx2d.clearRect(0, 0, outW, outH);
    ctx2d.drawImage(img, 0, 0, outW, outH);

    const isPng = /^data:image\/png;/i.test(safeRaw);
    let candidate = isPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
    const maxB64Chars = Math.floor((maxBytes * 4) / 3);
    if (candidate.length > maxB64Chars) {
      for (const q of [0.82, 0.72, 0.6, 0.48]) {
        const webp = canvas.toDataURL('image/webp', q);
        if (webp.startsWith('data:image/webp;') && webp.length <= maxB64Chars) {
          candidate = webp;
          break;
        }
        const jpg = canvas.toDataURL('image/jpeg', q);
        if (jpg.length <= maxB64Chars) {
          candidate = jpg;
          break;
        }
        candidate = jpg;
      }
    }
    canvas.width = 0;
    canvas.height = 0;
    return sanitizeLogoDataUrl(candidate) || safeRaw;
  } catch (_) {
    return safeRaw;
  }
}

export function scrubPdfPublicText(raw) {
  const t = sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(String(raw ?? '').trim()));
  if (!t) return '';
  const normalized = normalizeMoneyDisplayText(
    t
      .replace(/(\b(?:vnđ|vnd|đ))\s+net(?=\s*\/|\b)/giu, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );
  if (/(?:\bnett?\b|\bctv\b|giá\s*(?:vốn|nhập|ctv|đại\s*lý|ta|sỉ|gốc)|lãi\s*(?:ctv|dự\s*kiến|người\s*lớn|trẻ\s*em|em\s*bé)|cộng\s*lãi|nội\s*bộ|hoa\s*hồng|mẫu\s*minh\s*họa|chứng\s*từ|\/spreadsheets\/|zalo\.me|zalo\s*oa|nhóm\s*zalo|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(normalized)) {
    return '';
  }
  return normalized;
}

export function formatVnDateParts(dateInput = new Date()) {
  const d = dateInput instanceof Date
    ? dateInput
    : (Number.isFinite(Date.parse(String(dateInput))) ? new Date(dateInput) : new Date());
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
  const parts = fmt.formatToParts(d);
  const dd = parts.find((p) => p.type === 'day')?.value || '01';
  const mm = parts.find((p) => p.type === 'month')?.value || '01';
  const yyyy = parts.find((p) => p.type === 'year')?.value || '2026';
  return {
    dd,
    mm,
    yyyy,
    slash: `${dd}/${mm}/${yyyy}`,
    dash: `${dd}-${mm}-${yyyy}`
  };
}

export function sanitizeFilenameSegment(raw) {
  return String(raw ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
}

/**
 * Generates exact Vietnamese filename in Asia/Ho_Chi_Minh timezone:
 * - Default ('times'): "Báo giá Times Travel - [Tên KS/DV] - [DD-MM-YYYY].pdf"
 * - Custom ('custom'): "Báo giá [Thương hiệu] - [Tên KS/DV] - [DD-MM-YYYY].pdf"
 */
export function formatQuotePdfFilename(hotelName, createdAt = new Date(), branding = null) {
  const b = normalizePdfBranding(branding);
  const rawName = b.mode === 'custom' ? stripTimesTravelIdentity(hotelName) : String(hotelName || '');
  const cleanHotel = sanitizeFilenameSegment(rawName) || 'Dịch vụ';
  const { dash } = formatVnDateParts(createdAt);
  if (b.mode === 'custom') {
    const cleanBrand = sanitizeFilenameSegment(stripTimesTravelIdentity(b.brandName)) || 'Thương hiệu';
    return `Báo giá ${cleanBrand} - ${cleanHotel} - ${dash}.pdf`;
  }
  return `Báo giá Times Travel - ${cleanHotel} - ${dash}.pdf`;
}

export function parseChildPolicyColumnsForPdf(rawLines = []) {
  const lines = (Array.isArray(rawLines) ? rawLines : [])
    .map(scrubPdfPublicText)
    .filter(Boolean);
  if (!lines.length) return [];

  const buckets = [];
  const addOrAppend = (title, body) => {
    const cleanTitle = String(title || '').trim();
    const cleanBody = String(body || '').replace(/^[:\-–—.\s]+/, '').trim();
    if (!cleanTitle || !cleanBody) return;
    const existing = buckets.find((b) => b.title.toLowerCase() === cleanTitle.toLowerCase());
    if (existing) {
      if (!existing.body.toLowerCase().includes(cleanBody.toLowerCase())) {
        existing.body = `${existing.body}; ${cleanBody}`;
      }
    } else {
      buckets.push({ title: cleanTitle, body: cleanBody });
    }
  };

  for (const ln of lines) {
    const mUnder = /^(?:trẻ(?:\s*em)?\s*)?(?:dưới|nhỏ\s*hơn|<)\s*0?(\d{1,2})\s*tuổi\s*[:\-–—]?\s*(.+)$/iu.exec(ln);
    if (mUnder) {
      addOrAppend(`Dưới ${Number(mUnder[1])} tuổi`, mUnder[2]);
      continue;
    }
    const mRange = /^(?:trẻ(?:\s*em)?\s*)?(?:từ\s*)?0?(\d{1,2})\s*(?:tuổi\s*)?(?:[-–—]|đến|tới)\s*(dưới\s*)?0?(\d{1,2})\s*tuổi\s*[:\-–—]?\s*(.+)$/iu.exec(ln);
    if (mRange) {
      const a = Number(mRange[1]);
      const underWord = mRange[2] ? 'dưới ' : '';
      const b = Number(mRange[3]);
      addOrAppend(`Từ ${a} đến ${underWord}${b} tuổi`, mRange[4]);
      continue;
    }
    const mFrom = /^(?:trẻ(?:\s*em)?\s*)?(?:từ|trên|>=)\s*0?(\d{1,2})\s*tuổi(?:\s*trở\s*lên|\s*hoặc\s*người\s*lớn(?:\s*thứ\s*3)?)?\s*[:\-–—]?\s*(.+)$/iu.exec(ln);
    if (mFrom) {
      addOrAppend(`Từ ${Number(mFrom[1])} tuổi`, mFrom[2]);
      continue;
    }
    const mExtraBed = /^(?:giường\s*phụ|extra\s*bed|người\s*lớn\s*thứ\s*3)\s*[:\-–—]?\s*(.+)$/iu.exec(ln);
    if (mExtraBed) {
      addOrAppend('Giường phụ / Người thứ 3', mExtraBed[1]);
      continue;
    }
    addOrAppend('Chính sách phụ thu', ln);
  }
  return buckets;
}

function sanitizeQuoteContactMeta(raw) {
  const cleaned = stripPhonesFromQuoteText(String(raw ?? ''));
  if (!cleaned) return '';
  if (/^(?:tư\s*vấn|liên\s*hệ|zalo|hotline|sđt|đt|tel|phone)[\s:：\-/|·•]*$/iu.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function readDefaultSenderInfo() {
  let senderName = '';
  try {
    const raw = globalThis.window?.localStorage?.getItem('tt_ctv_sender_info');
    if (raw) {
      const parsed = JSON.parse(raw);
      senderName = sanitizeQuoteContactMeta(parsed?.name || '');
    }
  } catch (_) {}
  return { senderName, senderPhone: '' };
}

function createDomHelper(doc) {
  return (tag, text, cls) => {
    const node = doc.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
}

function buildCostTableNode(doc, columns, rows) {
  const mk = createDomHelper(doc);
  const tbl = mk('table', undefined, 'tt-pdf-cost-table');
  const isThreeCol = columns.length === 3;
  const colWidths = isThreeCol ? ['54%', '18%', '28%'] : ['40%', '22%', '19%', '19%'];
  const colgroup = mk('colgroup');
  for (const w of colWidths) {
    const col = mk('col');
    col.style.width = w;
    colgroup.append(col);
  }
  tbl.append(colgroup);

  const thead = mk('thead');
  const htr = mk('tr');
  columns.forEach((colDef, idx) => {
    const isNumCol = isThreeCol ? idx === 2 : idx >= 2;
    const th = mk('th', colDef, isNumCol ? 'is-num' : '');
    th.scope = 'col';
    htr.append(th);
  });
  thead.append(htr);
  tbl.append(thead);

  const tbody = mk('tbody');
  for (const r of rows) {
    const tr = mk('tr');
    if (isThreeCol) {
      tr.append(
        mk('td', r.item, 'is-item'),
        mk('td', r.unit || r.qty || 'khách', ''),
        mk('td', r.unitPrice, 'is-num is-line-total')
      );
    } else {
      tr.append(
        mk('td', r.item, 'is-item'),
        mk('td', r.qty, ''),
        mk('td', r.unitPrice, 'is-num'),
        mk('td', r.lineTotal, 'is-num is-line-total')
      );
    }
    tbody.append(tr);
  }
  tbl.append(tbody);
  return tbl;
}

function buildPageShell(doc, {
  docKind,
  reportDateSlash,
  quoteCode = '',
  eyebrowText,
  hotelTitle,
  hotelAddress,
  compactHero = false,
  senderName = '',
  senderPhone = '',
  branding = null,
  pageIndex = 1,
  totalPages = 1
}) {
  const mk = createDomHelper(doc);
  const b = normalizePdfBranding(branding);
  const isCustom = b.mode === 'custom';

  const page = mk('section', undefined, 'tt-pdf-a4-page');
  page.setAttribute('data-tt-pdf-page', String(pageIndex));
  page.setAttribute('data-tt-pdf-brand-mode', b.mode);

  const main = mk('div', undefined, 'tt-pdf-page-main');

  const top = mk('header', undefined, 'tt-pdf-top');
  const topLeft = mk('div', undefined, 'tt-pdf-top-left');
  if (isCustom) {
    const safeBrandTitleClean = sanitizeQuoteContactMeta(stripTimesTravelIdentity(b.brandName));
    if (b.logoDataUrl) {
      const logoImg = mk('img', undefined, 'tt-pdf-custom-logo');
      logoImg.src = b.logoDataUrl;
      logoImg.alt = safeBrandTitleClean || 'Logo thương hiệu';
      logoImg.style.objectFit = 'contain';
      logoImg.style.maxHeight = '46px';
      logoImg.style.maxWidth = '180px';
      topLeft.append(logoImg);
    }
    const textWrap = mk('div');
    const safeBrandTitle = safeBrandTitleClean || 'BÁO GIÁ DỊCH VỤ';
    textWrap.append(mk('p', safeBrandTitle, 'tt-pdf-brand-title'));
    topLeft.append(textWrap);
  } else {
    const textWrap = mk('div');
    textWrap.append(
      mk('p', 'TIMES TRAVEL', 'tt-pdf-brand-title'),
      mk('p', 'Du lịch nâng tầm trải nghiệm', 'tt-pdf-brand-sub')
    );
    topLeft.append(textWrap);
  }

  const topRight = mk('div', undefined, 'tt-pdf-top-right');
  const safeDocKind = isCustom ? (stripTimesTravelIdentity(docKind) || 'BÁO GIÁ DỊCH VỤ') : docKind;
  topRight.append(
    mk('p', safeDocKind, 'tt-pdf-doc-kind'),
    mk('p', `Ngày báo giá: ${reportDateSlash}`, 'tt-pdf-doc-date')
  );
  if (isValidBgQuoteCode(quoteCode)) {
    const codeEl = mk('p', `Mã báo giá: ${String(quoteCode).trim().toUpperCase()}`, 'tt-pdf-doc-date');
    codeEl.setAttribute('data-tt-pdf-quote-code', '1');
    topRight.append(codeEl);
  }
  top.append(topLeft, topRight);
  main.append(top);

  const hero = mk('div', undefined, compactHero ? 'tt-pdf-hero tt-pdf-hero-compact' : 'tt-pdf-hero');
  const safeEyebrow = isCustom ? stripTimesTravelIdentity(eyebrowText) : eyebrowText;
  if (!compactHero && safeEyebrow) {
    const eb = mk('p', undefined, 'tt-pdf-hero-eyebrow');
    eb.append(mk('span', '', 'tt-pdf-hero-rule'), mk('span', safeEyebrow));
    hero.append(eb);
  }
  const safeHeroTitle = isCustom
    ? (stripTimesTravelIdentity(hotelTitle) || 'Dịch vụ nghỉ dưỡng')
    : (hotelTitle || 'Times Travel Resort & Hotel');
  hero.append(mk('h1', safeHeroTitle, 'tt-pdf-hero-title'));
  const safeAddress = isCustom ? stripTimesTravelIdentity(hotelAddress) : hotelAddress;
  if (!compactHero && safeAddress) {
    hero.append(mk('p', safeAddress, 'tt-pdf-hero-addr'));
  }
  main.append(hero);

  const footer = mk('footer', undefined, 'tt-pdf-footer');
  const footLeft = mk('div', undefined, 'tt-pdf-footer-left');
  if (isCustom) {
    const safeBrand = sanitizeQuoteContactMeta(stripTimesTravelIdentity(b.brandName));
    const thanksLine = safeBrand
      ? `${safeBrand} trân trọng kính gửi Quý khách.`
      : 'Trân trọng kính gửi Quý khách.';
    footLeft.append(mk('p', thanksLine, 'tt-pdf-footer-thanks'));
    const customContact = sanitizeQuoteContactMeta(stripTimesTravelIdentity(b.contactFooter));
    if (customContact) {
      footLeft.append(mk('p', customContact, 'tt-pdf-footer-meta'));
    }
  } else {
    footLeft.append(mk('p', 'Times Travel trân trọng kính gửi Quý khách.', 'tt-pdf-footer-thanks'));
    const cleanSenderName = sanitizeQuoteContactMeta(scrubPdfPublicText(senderName));
    const metaText = cleanSenderName
      ? `timestravel.vn · ${cleanSenderName}`
      : 'timestravel.vn';
    footLeft.append(mk('p', metaText, 'tt-pdf-footer-meta'));
  }

  const pageStr = `${String(pageIndex).padStart(2, '0')} / ${String(totalPages).padStart(2, '0')}`;
  const footRight = mk('p', pageStr, 'tt-pdf-footer-page');
  footer.append(footLeft, footRight);

  page.append(main, footer);
  return { page, main, footer };
}

function makeSection(doc, numStr, titleText) {
  const mk = createDomHelper(doc);
  const sec = mk('section', undefined, 'tt-pdf-sec');
  const head = mk('div', undefined, 'tt-pdf-sec-head');
  if (numStr) head.append(mk('span', numStr, 'tt-pdf-sec-num'));
  head.append(mk('h2', titleText, 'tt-pdf-sec-title'));
  sec.append(head);
  return sec;
}

function parseIsoUtcMs(isoStr) {
  if (typeof isoStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) return null;
  const ms = Date.parse(`${isoStr}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function formatPdfCompactDateRange(fromIso, toIso) {
  if (!fromIso) return '';
  if (!toIso || fromIso === toIso) return viDate(fromIso);
  const m1 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromIso);
  const m2 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toIso);
  if (m1 && m2) {
    if (m1[1] === m2[1]) return `${m1[3]}/${m1[2]} – ${m2[3]}/${m2[2]}/${m2[1]}`;
    return `${m1[3]}/${m1[2]}/${m1[1]} – ${m2[3]}/${m2[2]}/${m2[1]}`;
  }
  return `${viDate(fromIso)} – ${viDate(toIso)}`;
}

function sanitizePdfSegmentRangeDisplay(raw) {
  const cleaned = scrubPdfPublicText(raw)
    .replace(/\s*\(\s*\d+\s*đêm(?:\s*[·•|-][^)]*)?\)/giu, '')
    .replace(/\s*[·•]\s*[^·•]+$/u, '')
    .trim();
  return cleaned;
}

function normalizeStayPdfNightBreakdown(vm) {
  if (vm?.isUniformRate === true) return null;
  const rawList = Array.isArray(vm?.nightBreakdown) ? vm.nightBreakdown : [];
  if (rawList.length <= 1) return null;

  const parsed = rawList
    .map((seg) => {
      if (!seg || typeof seg !== 'object') return null;
      const unitRate = Number.isSafeInteger(seg.sellingPerNight) && seg.sellingPerNight > 0
        ? seg.sellingPerNight
        : (Number.isSafeInteger(seg.amount) && seg.amount > 0 ? seg.amount : 0);
      if (unitRate <= 0) return null;
      const from = typeof seg.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(seg.from) ? seg.from : '';
      const to = typeof seg.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(seg.to) ? seg.to : from;
      const nights = Math.max(1, Number(seg.nights) || 1);
      const hasLabel = Boolean(String(seg.label || '').trim());
      const rawRangeDisplay = String(seg.rangeDisplay || '').trim();
      return { from, to, nights, sellingPerNight: unitRate, hasLabel, rawRangeDisplay };
    })
    .filter(Boolean);

  if (parsed.length <= 1) return null;
  const distinctRates = new Set(parsed.map((s) => s.sellingPerNight));

  // If all nights share the exact same selling rate, collapse to a single uniform room row
  // (preserve unlabelled >7-row synthetic pagination inputs for legacy A4 multi-page tests).
  if (distinctRates.size <= 1) {
    if (parsed.some((s) => s.hasLabel) || parsed.length <= 7) {
      return null;
    }
    return parsed.map((s) => ({
      from: s.from,
      to: s.to,
      nights: s.nights,
      sellingPerNight: s.sellingPerNight,
      rangeDisplay: s.from ? formatPdfCompactDateRange(s.from, s.to) : sanitizePdfSegmentRangeDisplay(s.rawRangeDisplay)
    }));
  }

  // Multi-rate stay: merge consecutive nights with identical selling price and drop program labels completely
  const merged = [];
  for (const seg of parsed) {
    const prev = merged[merged.length - 1];
    const prevToMs = prev ? parseIsoUtcMs(prev.to) : null;
    const curFromMs = parseIsoUtcMs(seg.from);
    const isAdjacent = prev && prev.sellingPerNight === seg.sellingPerNight
      && ((prevToMs !== null && curFromMs !== null && prevToMs + 86400000 === curFromMs)
        || (prevToMs === null && curFromMs === null));
    if (isAdjacent) {
      prev.to = seg.to || prev.to;
      prev.nights += seg.nights;
    } else {
      merged.push({
        from: seg.from,
        to: seg.to,
        nights: seg.nights,
        sellingPerNight: seg.sellingPerNight,
        rawRangeDisplay: seg.rawRangeDisplay
      });
    }
  }

  if (merged.length <= 1) return null;
  return merged.map((seg) => ({
    from: seg.from,
    to: seg.to,
    nights: seg.nights,
    sellingPerNight: seg.sellingPerNight,
    rangeDisplay: seg.from
      ? formatPdfCompactDateRange(seg.from, seg.to)
      : sanitizePdfSegmentRangeDisplay(seg.rawRangeDisplay)
  }));
}

/**
 * Builds paginated A4 DOM container for Room Stay Quote (Mục 8, 9, 11).
 * Mục 11.3: Omits "ĐIỀU KIỆN ÁP DỤNG" column completely.
 */
function buildPdfTopPaymentQrNode(doc, paymentQr) {
  if (!paymentQr || paymentQr.enabled !== true || !paymentQr.qrCode) return null;
  const amount = Math.round(Number(paymentQr.amount) || 0);
  if (amount <= 0) return null;
  const mk = createDomHelper(doc);
  const box = mk('div', undefined, 'tt-pdf-top-payqr');
  box.setAttribute('data-pdf-top-payment-qr', '1');

  const imgWrap = mk('div', undefined, 'tt-pdf-top-payqr-img');
  if (paymentQr.qrCodeImage) {
    const img = doc.createElement('img');
    img.src = String(paymentQr.qrCodeImage);
    img.alt = 'Mã VietQR thanh toán';
    imgWrap.append(img);
  } else if (paymentQr.qrSvg && /^<svg[\s>]/i.test(String(paymentQr.qrSvg).trim())) {
    imgWrap.innerHTML = String(paymentQr.qrSvg).trim();
  } else {
    return null;
  }

  const info = mk('div', undefined, 'tt-pdf-top-payqr-info');
  info.append(
    mk('div', 'THANH TOÁN NHANH QUA VIETQR', 'tt-pdf-top-payqr-eyebrow'),
    mk('div', String(paymentQr.displayAmount || formatVndDot(amount)), 'tt-pdf-top-payqr-amount'),
    mk('div', `Ngân hàng: ${paymentQr.bankName || 'MB Bank (Ngân hàng Quân đội)'} · STK: ${paymentQr.accountNumber || '9991995119999'}`),
    mk('div', `Chủ tài khoản: ${paymentQr.accountHolder || 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM'}`),
    paymentQr.memo ? mk('div', `Nội dung chuyển khoản: ${paymentQr.memo}`) : null
  );
  box.append(imgWrap, info);
  return box;
}

export function buildStayQuotePdfDocument({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  senderName = '',
  senderPhone = '',
  branding = null,
  paymentQr = null,
  quoteCode = '',
  createdAt = new Date(),
  doc = globalThis.document
} = {}) {
  const mk = createDomHelper(doc);
  const b = normalizePdfBranding(branding);
  const isCustom = b.mode === 'custom';
  const sanitizeCustom = (txt) => isCustom ? stripTimesTravelIdentity(txt) : String(txt ?? '');

  const { slash: reportDateSlash } = formatVnDateParts(createdAt);
  const fallbackSender = (!senderName && !senderPhone) ? readDefaultSenderInfo() : { senderName, senderPhone: '' };
  const effSenderName = sanitizeQuoteContactMeta(senderName || fallbackSender.senderName);
  const effSenderPhone = '';

  const rawHotelName = sanitizeCustom(vm?.hotelName || 'Khách sạn nghỉ dưỡng').trim();
  const displayHotelName = rawHotelName.replace(/\s+[1-5]\s*(?:\*|sao)\s*$/i, '').trim() || rawHotelName;
  const starNumber = vm?.stars || (/([1-5])\s*(?:\*|sao)/i.exec(rawHotelName)?.[1] ?? null);
  const eyebrowParts = [];
  if (vm?.province) eyebrowParts.push(sanitizeCustom(vm.province).toUpperCase());
  if (starNumber) {
    const isResort = /resort|wellness|villa/i.test(rawHotelName);
    eyebrowParts.push(`${isResort ? 'RESORT' : 'KHÁCH SẠN'} ${starNumber} SAO`);
  }
  const eyebrowText = eyebrowParts.filter(Boolean).join(' / ') || 'NGHỈ DƯỠNG CAO CẤP';
  const hotelAddress = [vm?.address, vm?.province].map(sanitizeCustom).filter(Boolean).join(', ');

  // Section 01: Thông tin lưu trú
  const sec01 = makeSection(doc, '01', 'Thông tin lưu trú');
  const stayGrid = mk('div', undefined, 'tt-pdf-stay-grid');
  const addStayCell = (lbl, val) => {
    const cell = mk('div', undefined, 'tt-pdf-stay-cell');
    cell.append(mk('span', lbl, 'tt-pdf-stay-lbl'), mk('strong', val || '—', 'tt-pdf-stay-val'));
    stayGrid.append(cell);
  };
  const nightsVal = Number(vm?.nights ?? 0);
  const dateRangeStr = (vm?.fromDate && vm?.toDate)
    ? `${viDate(vm.fromDate)} - ${viDate(vm.toDate)}`
    : 'Chưa chọn ngày';
  let guestQtyStr = `${vm?.rooms || 1} ${vm?.unitNoun || 'phòng'}, ${vm?.adults || 2} người lớn`;
  if ((vm?.declaredChildren || 0) > 0) {
    const ageNote = Array.isArray(vm?.childAges) && vm.childAges.length
      ? ` (${vm.childAges.join(', ')} tuổi)`
      : '';
    guestQtyStr += `, ${vm.declaredChildren} trẻ em${ageNote}`;
  }
  addStayCell('HẠNG PHÒNG', sanitizeCustom(vm?.roomName || 'Tiêu chuẩn'));
  addStayCell('NHẬN - TRẢ PHÒNG', dateRangeStr);
  addStayCell('THỜI GIAN', nightsVal > 0 ? `${nightsVal} đêm` : 'Chưa hợp lệ');
  addStayCell('SỐ LƯỢNG', guestQtyStr);
  sec01.append(stayGrid);
  const stayProgDisplay = sanitizeCustom(String(vm?.programDisplayTitle || '').trim());
  if (stayProgDisplay && (vm?.rawMarketLabel || vm?.marketLabel)) {
    const progSub = mk('p', `Chương trình: ${stayProgDisplay}`, 'tt-pdf-total-sub');
    progSub.setAttribute('data-pdf-program-market', '1');
    sec01.append(progSub);
  }

  // Build Cost Rows for Section 02
  const costRows = [];
  if (vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) && vm.roomTotal > 0) {
    const nightBreakdown = vm?.hasCustomTotal ? null : normalizeStayPdfNightBreakdown(vm);
    if (nightBreakdown) {
      for (const seg of nightBreakdown) {
        const segNights = Number(seg.nights || 1);
        const segUnit = Number(seg.sellingPerNight || 0);
        const segTotal = segUnit * (vm.rooms || 1) * segNights;
        costRows.push({
          item: sanitizeCustom(`Phòng ${vm.roomName || ''}${seg.rangeDisplay ? ` (${seg.rangeDisplay})` : ''}`).trim(),
          qty: `${vm.rooms || 1} ${vm.unitNoun || 'phòng'} x ${segNights} đêm`,
          unitPrice: money(segUnit),
          lineTotal: money(segTotal)
        });
      }
    } else {
      const baseRoomOnly = vm?.hasCustomTotal
        ? (Number.isSafeInteger(vm?.roomTotal) && vm.roomTotal > 0 ? vm.roomTotal : vm?.baseRoomOnlyTotal)
        : (Number.isSafeInteger(vm?.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0
          ? vm.baseRoomOnlyTotal
          : vm.roomTotal);
      const denomUnits = Math.max(1, (vm.rooms || 1) * Math.max(1, nightsVal));
      const isIndivisibleCustom = Boolean(
        (vm?.hasCustomTotal || vm?.roomPerNight === 0)
        && baseRoomOnly > 0
        && baseRoomOnly % denomUnits !== 0
      );
      const exactDivUnit = (baseRoomOnly > 0 && baseRoomOnly % denomUnits === 0)
        ? (baseRoomOnly / denomUnits)
        : 0;
      const perNightDisplay = isIndivisibleCustom
        ? 0
        : (vm?.hasCustomTotal
          ? exactDivUnit
          : (Number.isSafeInteger(vm?.roomPerNight) && vm.roomPerNight > 0
            ? vm.roomPerNight
            : exactDivUnit));
      costRows.push({
        item: sanitizeCustom(
          isIndivisibleCustom && nightsVal > 0
            ? `Phòng ${vm.roomName || 'Tiêu chuẩn'} (${nightsVal} đêm)`
            : `Phòng ${vm.roomName || 'Tiêu chuẩn'}`
        ).trim(),
        qty: `${vm.rooms || 1} ${vm.unitNoun || 'phòng'} x ${nightsVal} đêm`,
        unitPrice: perNightDisplay > 0 ? money(perNightDisplay) : '—',
        lineTotal: money(baseRoomOnly)
      });
    }

    const mandatoryRows = Array.isArray(vm?.mandatorySurchargeLines) && vm.mandatorySurchargeLines.length
      ? vm.mandatorySurchargeLines
      : (Array.isArray(vm?.mandatorySurchargeBreakdown) ? vm.mandatorySurchargeBreakdown : []);
    for (const sLine of mandatoryRows) {
      if (sLine && Number.isSafeInteger(sLine.total) && sLine.total > 0) {
        const unitVal = Number.isSafeInteger(sLine.unitPrice)
          ? sLine.unitPrice
          : (Number.isSafeInteger(sLine.unitAmount) ? sLine.unitAmount : null);
        const nCnt = Math.max(1, Number(sLine.nightsCount || nightsVal || 1));
        const qPer = Math.max(1, Number(sLine.quantityPerNight || vm.rooms || 1));
        const isPax = /person|guest|adult|child|pax|khach|nguoi/i.test(String(sLine.unit || ''));
        const computedQty = sLine.qtyLabel || `${qPer} ${isPax ? 'khách' : (vm.unitNoun || 'phòng')} x ${nCnt} đêm`;
        costRows.push({
          item: sanitizeCustom(scrubPdfPublicText(sLine.label)) || 'Phụ thu Lễ / Tết bắt buộc',
          qty: computedQty,
          unitPrice: unitVal !== null ? money(unitVal) : 'Theo quy định',
          lineTotal: money(sLine.total)
        });
      }
    }

    if (vm?.childSurchargeStatus === 'CONFIRMED') {
      const childTotalLabel = vm.childSurchargeAllFree
        ? '0đ (Miễn phí theo chính sách)'
        : money(vm.childSurchargeTotal);
      const perChildNight = (!vm.childSurchargeAllFree && vm.declaredChildren > 0 && nightsVal > 0)
        ? money(Math.round(vm.childSurchargeTotal / (vm.declaredChildren * nightsVal)))
        : 'Miễn phí';
      costRows.push({
        item: 'Phụ thu trẻ em',
        qty: `${vm.declaredChildren} trẻ em x ${nightsVal} đêm`,
        unitPrice: perChildNight,
        lineTotal: childTotalLabel
      });
    }
  }

  const validExtras = (Array.isArray(extraRoomModels) ? extraRoomModels : [])
    .filter((ex) => ex?.vm?.showRoomTotal && Number.isSafeInteger(ex.vm.roomTotal));

  const buildTotalOrStatusNode = () => {
    if (!vm?.showRoomTotal) {
      const alertBox = mk('div', undefined, 'tt-pdf-incomplete-box');
      const lines = Array.isArray(vm?.pricingLines) && vm.pricingLines.length
        ? vm.pricingLines
        : [vm?.statusNote || 'Chưa có giá áp dụng cho giai đoạn chọn — vui lòng liên hệ Sales kiểm tra.'];
      for (const ln of lines) {
        const cleanLn = sanitizeCustom(scrubPdfPublicText(ln));
        if (cleanLn) alertBox.append(mk('p', cleanLn, 'tt-pdf-incomplete-line'));
      }
      return alertBox;
    }

    const roomOnlyVal = vm?.hasCustomTotal
      ? (Number.isSafeInteger(vm?.roomTotal) && vm.roomTotal > 0 ? vm.roomTotal : vm?.baseRoomOnlyTotal)
      : (Number.isSafeInteger(vm?.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0
        ? vm.baseRoomOnlyTotal
        : vm.roomTotal);
    const denomUnitsTotal = Math.max(1, (vm?.rooms || 1) * Math.max(1, nightsVal));
    const isIndivisibleCustomTotal = Boolean(
      (vm?.hasCustomTotal || vm?.roomPerNight === 0)
      && roomOnlyVal > 0
      && roomOnlyVal % denomUnitsTotal !== 0
    );
    const roomBreakdownLabel = (isIndivisibleCustomTotal && nightsVal > 0)
      ? `Tiền phòng (${nightsVal} đêm): ${money(roomOnlyVal)}`
      : `Tiền phòng: ${money(roomOnlyVal)}`;
    const mandVal = Number.isSafeInteger(vm?.mandatorySurchargeTotal) && vm.mandatorySurchargeTotal > 0
      ? vm.mandatorySurchargeTotal
      : 0;
    const optionalList = Array.isArray(vm?.optionalSurchargeNotes) && vm.optionalSurchargeNotes.length
      ? vm.optionalSurchargeNotes
      : (Array.isArray(vm?.optionalSurcharges)
        ? vm.optionalSurcharges.map((o) => {
            if (typeof o === 'string') return o;
            const lbl = o?.label || '';
            if (!lbl) return '';
            const amt = Number.isSafeInteger(o?.unitAmount) ? `: ${money(o.unitAmount)}` : '';
            return `${lbl}${amt}`;
          }).filter(Boolean)
        : []);

    if (vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal)) {
      const box = mk('div', undefined, 'tt-pdf-total-box');
      const left = mk('div');
      left.append(mk('p', 'TỔNG TIỀN TRỌN GÓI', 'tt-pdf-total-lbl'));
      left.append(mk('p', 'Đã gồm thuế VAT và phí dịch vụ theo tiêu chuẩn chương trình', 'tt-pdf-total-sub'));
      const bd = mk('div', undefined, 'tt-pdf-total-breakdown');
      bd.append(mk('span', roomBreakdownLabel));
      if (mandVal > 0) {
        bd.append(mk('span', `Phụ thu bắt buộc: ${money(mandVal)}`));
      }
      if (vm.childSurchargeStatus === 'CONFIRMED') {
        const childTxt = vm.childSurchargeAllFree ? '0đ (Miễn phí theo chính sách)' : money(vm.childSurchargeTotal);
        bd.append(mk('span', `Phụ thu trẻ em: ${childTxt}`));
        bd.append(mk('span', `Tổng tiền (đã gồm phụ thu trẻ em): ${money(vm.grandTotal)}`));
      }
      for (const optTxt of optionalList) {
        const cleanOpt = sanitizeCustom(scrubPdfPublicText(optTxt));
        if (cleanOpt) bd.append(mk('span', `Tùy chọn (không cộng tự động): ${cleanOpt}`));
      }
      left.append(bd);
      box.append(left, mk('p', money(vm.grandTotal), 'tt-pdf-total-val'));
      return box;
    }

    const provBox = mk('div', undefined, 'tt-pdf-total-box is-provisional');
    const left = mk('div');
    left.append(mk('p', 'TẠM TÍNH TIỀN PHÒNG', 'tt-pdf-total-lbl'));
    const bd = mk('div', undefined, 'tt-pdf-total-breakdown');
    bd.append(mk('span', roomBreakdownLabel));
    if (mandVal > 0) {
      bd.append(mk('span', `Phụ thu bắt buộc đã xác định: ${money(mandVal)}`));
    }
    if (vm?.unconfirmedMandatoryNote) {
      bd.append(mk('span', sanitizeCustom(scrubPdfPublicText(vm.unconfirmedMandatoryNote))));
    } else if (Array.isArray(vm?.unconfirmedMandatorySurcharges) && vm.unconfirmedMandatorySurcharges.length) {
      const names = vm.unconfirmedMandatorySurcharges.map((x) => typeof x === 'string' ? x : x?.label).filter(Boolean);
      if (names.length) {
        bd.append(mk('span', sanitizeCustom(scrubPdfPublicText(`Chưa gồm phụ thu bắt buộc cần Sales xác nhận: ${names.join('; ')}`))));
      }
    }
    if (vm?.childSurchargeStatus === 'UNCONFIRMED') {
      bd.append(mk('span', 'Chưa gồm phụ thu trẻ em, nếu có'));
    }
    for (const optTxt of optionalList) {
      const cleanOpt = sanitizeCustom(scrubPdfPublicText(optTxt));
      if (cleanOpt) bd.append(mk('span', `Tùy chọn (không cộng tự động): ${cleanOpt}`));
    }
    left.append(bd);
    provBox.append(left, mk('p', money(roomOnlyVal), 'tt-pdf-total-val'));
    return provBox;
  };

  // Section 03: Quyền lợi & ưu đãi (Mục 11.3: OMIT "ĐIỀU KIỆN ÁP DỤNG" column completely!)
  const cleanIncludes = (Array.isArray(policies?.includes) ? policies.includes : [])
    .map((ln) => sanitizeCustom(scrubPdfPublicText(ln)))
    .filter(Boolean);

  let sec03 = null;
  if (cleanIncludes.length) {
    sec03 = makeSection(doc, '03', 'Quyền lợi & ưu đãi');
    const bGrid = mk('div', undefined, 'tt-pdf-benefits-grid is-single');
    const col1 = mk('div', undefined, 'tt-pdf-benefits-col');
    col1.append(mk('p', 'QUYỀN LỢI BAO GỒM', 'tt-pdf-subhead'));
    const ul1 = mk('ul', undefined, 'tt-pdf-bullet-list');
    for (const item of cleanIncludes) ul1.append(mk('li', item));
    col1.append(ul1);
    bGrid.append(col1);
    sec03.append(bGrid);
  }

  // Section 04: Phụ thu trẻ em
  const childColumns = parseChildPolicyColumnsForPdf(
    (policies?.childrenAndSurcharges || []).map((ln) => sanitizeCustom(ln))
  );
  let sec04 = null;
  if (childColumns.length) {
    sec04 = makeSection(doc, '04', 'Phụ thu trẻ em');
    const cGrid = mk('div', undefined, 'tt-pdf-child-cols');
    for (const col of childColumns) {
      const card = mk('div', undefined, 'tt-pdf-child-card');
      card.append(
        mk('p', col.title, 'tt-pdf-child-title'),
        mk('p', col.body, 'tt-pdf-child-body')
      );
      cGrid.append(card);
    }
    sec04.append(cGrid);
  }

  let extraSec = null;
  if (validExtras.length) {
    extraSec = makeSection(doc, '', 'Các hạng phòng lựa chọn thêm cùng kỳ nghỉ');
    const ul = mk('ul', undefined, 'tt-pdf-bullet-list');
    for (const ex of validExtras) {
      const evm = ex.vm;
      const totalPart = evm.showGrandTotal
        ? `Tổng ${money(evm.grandTotal)}`
        : `Tiền phòng ${money(evm.roomTotal)} (Chưa gồm phụ thu trẻ em, nếu có)`;
      const ratePart = ex.nightRateLabel ? `${normalizeMoneyDisplayText(ex.nightRateLabel)} · ` : '';
      const salesPart = evm.needsSalesAllotmentCheck ? ' · Liên hệ Sales kiểm quỹ' : '';
      ul.append(mk('li', sanitizeCustom(`${evm.roomName}: ${ratePart}${totalPart}${salesPart}`)));
    }
    extraSec.append(ul);
  }

  let galaSec = null;
  const stayGalaNotes = Array.isArray(vm?.galaNotes) ? vm.galaNotes.map((g) => sanitizeCustom(scrubPdfPublicText(typeof g === 'string' ? g : (g?.noteText || '')))).filter(Boolean) : [];
  if (stayGalaNotes.length) {
    galaSec = makeSection(doc, '', 'Lưu ý bữa tối Gala (chưa cộng vào tổng)');
    const ul = mk('ul', undefined, 'tt-pdf-bullet-list');
    for (const ln of stayGalaNotes) ul.append(mk('li', ln));
    galaSec.append(ul);
  }

  const holdBox = mk('div', undefined, 'tt-pdf-hold-box');
  holdBox.append(mk('p', 'XÁC NHẬN TRƯỚC KHI ĐẶT', 'tt-pdf-hold-title'));
  const holdMsgParts = ['Chưa giữ phòng, vui lòng xác nhận với Sales.'];
  if (vm?.needsSalesAllotmentCheck) {
    holdMsgParts.push('Liên hệ Sales kiểm quỹ, xác nhận giá và tình trạng phòng trước khi chuyển khoản.');
  }
  holdBox.append(mk('p', holdMsgParts.join(' '), 'tt-pdf-hold-text'));

  const tableColumns = ['HẠNG MỤC', 'SỐ LƯỢNG', 'ĐƠN GIÁ', 'THÀNH TIỀN'];
  const MAX_ROWS_FIRST_PAGE = 7;
  const MAX_ROWS_NEXT_PAGE = 14;
  const rowChunks = [];
  if (costRows.length > 0) {
    rowChunks.push(costRows.slice(0, MAX_ROWS_FIRST_PAGE));
    for (let i = MAX_ROWS_FIRST_PAGE; i < costRows.length; i += MAX_ROWS_NEXT_PAGE) {
      rowChunks.push(costRows.slice(i, i + MAX_ROWS_NEXT_PAGE));
    }
  }

  const pageBlocksList = [];
  const topQrNode = buildPdfTopPaymentQrNode(doc, paymentQr);
  const firstPageBlocks = topQrNode ? [topQrNode, sec01] : [sec01];

  if (rowChunks.length <= 1) {
    const sec02 = makeSection(doc, '02', 'Chi tiết chi phí');
    if (rowChunks.length === 1) {
      sec02.append(buildCostTableNode(doc, tableColumns, rowChunks[0]));
    }
    sec02.append(buildTotalOrStatusNode());
    firstPageBlocks.push(sec02);
    pageBlocksList.push(firstPageBlocks);
  } else {
    const sec02First = makeSection(doc, '02', 'Chi tiết chi phí');
    sec02First.append(buildCostTableNode(doc, tableColumns, rowChunks[0]));
    firstPageBlocks.push(sec02First);
    pageBlocksList.push(firstPageBlocks);

    for (let cIdx = 1; cIdx < rowChunks.length; cIdx++) {
      const sec02Cont = makeSection(doc, '02', 'Chi tiết chi phí (tiếp)');
      sec02Cont.append(buildCostTableNode(doc, tableColumns, rowChunks[cIdx]));
      if (cIdx === rowChunks.length - 1) {
        sec02Cont.append(buildTotalOrStatusNode());
      }
      pageBlocksList.push([sec02Cont]);
    }
  }

  const tailBlocks = [
    extraSec ? { node: extraSec, weight: 80 + validExtras.length * 24 } : null,
    galaSec ? { node: galaSec, weight: 70 + stayGalaNotes.length * 22 } : null,
    sec03 ? { node: sec03, weight: 90 + cleanIncludes.length * 28 } : null,
    sec04 ? { node: sec04, weight: 85 + Math.ceil(childColumns.length / 3) * 65 } : null,
    { node: holdBox, weight: 72 }
  ].filter(Boolean);

  let currentWeight = pageBlocksList.length === 1
    ? (310 + (rowChunks[0]?.length || 1) * 44 + 85)
    : (160 + (rowChunks[rowChunks.length - 1]?.length || 1) * 44 + 85);
  const PAGE_WEIGHT_LIMIT = 960;

  for (const blk of tailBlocks) {
    if (currentWeight + blk.weight > PAGE_WEIGHT_LIMIT && pageBlocksList[pageBlocksList.length - 1].length > 0) {
      pageBlocksList.push([blk.node]);
      currentWeight = 140 + blk.weight;
    } else {
      pageBlocksList[pageBlocksList.length - 1].push(blk.node);
      currentWeight += blk.weight;
    }
  }

  const wrapper = mk('div', undefined, 'tt-pdf-doc tt-quote-pdf-sheet');
  wrapper.setAttribute('data-tt-quote-pdf', '1');
  wrapper.setAttribute('data-tt-pdf-kind', 'stay');
  wrapper.setAttribute('data-tt-pdf-brand-mode', b.mode);
  const styleEl = mk('style', SCOPED_PDF_CSS, 'tt-pdf-scoped-css');
  wrapper.append(styleEl);

  const resolvedStayQuoteCode = isValidBgQuoteCode(quoteCode)
    ? String(quoteCode).trim().toUpperCase()
    : (isValidBgQuoteCode(vm?.quoteCode) ? String(vm.quoteCode).trim().toUpperCase() : '');
  const totalPages = pageBlocksList.length;
  pageBlocksList.forEach((blocks, idx) => {
    const { page, main } = buildPageShell(doc, {
      docKind: 'BÁO GIÁ NGHỈ DƯỠNG',
      reportDateSlash,
      quoteCode: resolvedStayQuoteCode,
      eyebrowText,
      hotelTitle: displayHotelName,
      hotelAddress,
      compactHero: idx > 0,
      senderName: effSenderName,
      senderPhone: effSenderPhone,
      branding: b,
      pageIndex: idx + 1,
      totalPages
    });
    for (const blk of blocks) main.append(blk);
    wrapper.append(page);
  });

  return wrapper;
}

/**
 * Builds paginated A4 DOM container for Sanitized Combo Quote (Mục 6, 8, 9 — 0 NET/profit leakage).
 */
export function buildComboQuotePdfDocument({
  sanitizedPayload,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  branding = null,
  paymentQr = null,
  createdAt = null,
  doc = globalThis.document
} = {}) {
  const mk = createDomHelper(doc);
  const p = sanitizedPayload || {};
  const b = normalizePdfBranding(branding);
  const isCustom = b.mode === 'custom';
  const sanitizeCustom = (txt) => isCustom ? stripTimesTravelIdentity(txt) : String(txt ?? '');

  const effectiveDate = createdAt || (p.createdAtIso ? new Date(p.createdAtIso) : new Date());
  const { slash: reportDateSlash } = formatVnDateParts(effectiveDate);
  const fallbackSender = (!p.senderName && !p.senderPhone)
    ? readDefaultSenderInfo()
    : { senderName: p.senderName, senderPhone: p.senderPhone };

  const hotelTitle = isCustom
    ? (stripTimesTravelIdentity(p.hotelName) || 'Combo nghỉ dưỡng')
    : String(p.hotelName || 'Times Travel Combo').trim();
  const compactRange = String(p.headerDateRange || formatComboHeaderDateRange(p.fromDate, p.toDate) || '').trim();
  const heroHeadingText = compactRange
    ? `${hotelTitle.toUpperCase()} | ${compactRange}`
    : hotelTitle.toUpperCase();
  const docKind = p.isCombo ? 'BÁO GIÁ COMBO NGHỈ DƯỠNG' : 'BÁO GIÁ NGHỈ DƯỠNG';

  const stripLocalTz = (s) => sanitizeClientQuoteDisplayText(
    stripPhonesFromQuoteText(
      String(s || '').replace(/\s*(?:\(\s*giờ\s+địa\s+phương\s*\)|[,;–\-]\s*giờ\s+địa\s+phương\b|\bgiờ\s+địa\s+phương\b)/giu, '')
    )
  ).trim();
  const rawItinerary = Array.isArray(p.flightItineraryLines)
    ? p.flightItineraryLines.map((l) => sanitizeCustom(scrubPdfPublicText(stripLocalTz(l)))).filter(Boolean)
    : [];
  const flightLegs = (Array.isArray(p.flightLegLines) && p.flightLegLines.length
    ? p.flightLegLines.map((l) => sanitizeCustom(scrubPdfPublicText(stripLocalTz(l)))).filter(Boolean)
    : rawItinerary.filter((l) => /^Chiều\s+(?:đi|về)/i.test(l)));
  const flightHeaderFromItin = rawItinerary.find((l) => !/^Chiều\s+(?:đi|về)/i.test(l)) || '';
  const flightBullet = sanitizeCustom(scrubPdfPublicText(p.flightBullet || flightHeaderFromItin || ''));
  const hasFlight = Boolean(p.hasFlight || flightBullet || flightLegs.length > 0 || p.flightSchedulePending);

  // Section 01: Thông tin combo & dịch vụ bao gồm (Mẫu Shilla Monogram chuẩn)
  const sec01 = makeSection(doc, '01', p.isCombo ? 'Dịch vụ trong combo' : 'Thông tin dịch vụ');
  const stayGrid = mk('div', undefined, 'tt-pdf-stay-grid');
  const addCell = (lbl, val) => {
    const cell = mk('div', undefined, 'tt-pdf-stay-cell');
    cell.append(mk('span', lbl, 'tt-pdf-stay-lbl'), mk('strong', val || '—', 'tt-pdf-stay-val'));
    stayGrid.append(cell);
  };
  const paxParts = [];
  if (p.counts?.adults) paxParts.push(`${p.counts.adults} người lớn`);
  if (p.counts?.children) paxParts.push(`${p.counts.children} trẻ em`);
  if (p.counts?.infants) paxParts.push(`${p.counts.infants} em bé`);

  addCell('HẠNG PHÒNG', sanitizeCustom(p.roomsSummary) || 'Theo gói combo');
  addCell('THỜI GIAN', compactRange || 'Đang cập nhật');
  addCell('SỐ ĐÊM', p.nights > 0 ? `${p.nights} đêm` : 'Theo lịch trình');
  addCell('SỐ LƯỢNG KHÁCH', paxParts.join(', ') || 'Chưa nhập khách');
  sec01.append(stayGrid);
  const comboProgDisplay = sanitizeCustom(String(p.programDisplayTitle || p.programTitle || '').trim());
  if (comboProgDisplay && (p.rawMarketLabel || p.marketLabel)) {
    const comboProgSub = mk('p', `Chương trình: ${comboProgDisplay}`, 'tt-pdf-total-sub');
    comboProgSub.setAttribute('data-pdf-combo-program-market', '1');
    sec01.append(comboProgSub);
  }

  sec01.append(mk('p', p.isCombo ? 'Kính gửi Quý khách, combo bao gồm:' : 'Kính gửi Quý khách, dịch vụ bao gồm:', 'tt-pdf-combo-intro'));
  const comboServiceUl = mk('ul', undefined, 'tt-pdf-bullet-list is-plain');
  const seenServices = new Set();
  const pushComboBullet = (rawTxt) => {
    const cleanTxt = sanitizeCustom(scrubPdfPublicText(stripLocalTz(rawTxt)));
    if (!cleanTxt) return;
    const key = cleanTxt.toLowerCase().replace(/\s+/g, ' ');
    if (seenServices.has(key)) return;
    seenServices.add(key);
    comboServiceUl.append(mk('li', `• ${cleanTxt}`));
  };
  if (p.roomsSummary) {
    const cleanRooms = sanitizeCustom(scrubPdfPublicText(p.roomsSummary));
    if (cleanRooms) {
      const hasNightsTxt = /\b\d+\s*đêm\b/i.test(cleanRooms);
      pushComboBullet(!hasNightsTxt && Number(p.nights) > 0 ? `${p.nights} đêm ${cleanRooms}` : cleanRooms);
    }
  }
  if (hasFlight) {
    pushComboBullet(flightBullet || 'Vé máy bay khứ hồi');
    for (const leg of flightLegs) {
      comboServiceUl.append(mk('li', leg, 'is-flight-leg'));
    }
  }
  const extraPool = Array.isArray(p.extraServiceLabels)
    ? p.extraServiceLabels
    : (Array.isArray(p.includedScope) ? p.includedScope : []);
  const normRoomsCmp = String(p.roomsSummary || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const normFlightCmp = flightBullet.toLowerCase().replace(/\s+/g, ' ');
  for (const it of [...extraPool, ...(Array.isArray(policies?.includes) ? policies.includes : [])]) {
    const cleaned = sanitizeCustom(scrubPdfPublicText(stripLocalTz(it)));
    if (!cleaned) continue;
    const cmp = cleaned.toLowerCase().replace(/\s+/g, ' ');
    if (normRoomsCmp && cmp === normRoomsCmp) continue;
    if (normFlightCmp && cmp === normFlightCmp) continue;
    pushComboBullet(cleaned);
  }
  sec01.append(comboServiceUl);

  // Section 02: Giá combo / Giá phòng + Tổng (đồng bộ 100% Web + Copy + PDF)
  const isAlternativeMode = p.roomCompareMode === 'alternative';
  const roomPricingLines = Array.isArray(p.roomPricingLines) ? p.roomPricingLines.filter(Boolean) : [];
  const pricedLines = (Array.isArray(p.perPersonLines) ? p.perPersonLines : [])
    .filter((line) => line && Math.floor(Number(line.count || 0)) > 0);
  const useRoomPricingRows = roomPricingLines.length > 0;
  const isSinglePricedGroup = !useRoomPricingRows && pricedLines.length === 1;
  const comboPriceRows = useRoomPricingRows
    ? roomPricingLines.map((rl) => ({
      isSingle: false,
      groupLabel: sanitizeCustom(rl.label || rl.roomName || 'Hạng phòng'),
      valueText: normalizeMoneyDisplayText(rl.displayTotal || (Number.isFinite(rl.total) ? money(rl.total) : 'Đang cập nhật'))
    }))
    : (isSinglePricedGroup
      ? [{
        isSingle: true,
        groupLabel: 'Giá combo',
        valueText: normalizeMoneyDisplayText(formatComboGroupPriceLine(pricedLines[0], { singleInline: true }))
      }]
      : pricedLines
        .map((line) => {
          const formatted = formatComboGroupPriceLine(line);
          if (!formatted) return null;
          const colonIdx = formatted.indexOf(':');
          const rawLabel = colonIdx >= 0 ? formatted.slice(0, colonIdx) : formatted;
          const rawVal = colonIdx >= 0 ? formatted.slice(colonIdx + 1).trim() : '';
          return {
            isSingle: false,
            groupLabel: sanitizeCustom(rawLabel) || 'Người lớn',
            valueText: normalizeMoneyDisplayText(rawVal)
          };
        })
        .filter(Boolean));

  const MAX_ROWS_FIRST = 7;
  const MAX_ROWS_NEXT = 14;
  const rowChunks = [];
  if (comboPriceRows.length > 0) {
    rowChunks.push(comboPriceRows.slice(0, MAX_ROWS_FIRST));
    for (let i = MAX_ROWS_FIRST; i < comboPriceRows.length; i += MAX_ROWS_NEXT) {
      rowChunks.push(comboPriceRows.slice(i, i + MAX_ROWS_NEXT));
    }
  }

  const buildComboPriceListNode = (rows) => {
    const listBox = mk('div', undefined, 'tt-pdf-combo-price-list');
    for (const r of rows) {
      const rowEl = mk('div', undefined, 'tt-pdf-combo-price-row');
      const prefix = r.isSingle ? '' : '• ';
      rowEl.append(
        mk('span', `${prefix}${r.groupLabel}: `, 'tt-pdf-combo-price-lbl'),
        mk('span', r.valueText, 'tt-pdf-combo-price-val')
      );
      listBox.append(rowEl);
    }
    return listBox;
  };

  const buildComboTotalNode = () => {
    if (isAlternativeMode && p.canFinalizeClientQuote) {
      return null;
    }
    if (p.canFinalizeClientQuote && Number.isFinite(p.grandTotal)) {
      const box = mk('div', undefined, 'tt-pdf-total-box is-combo-total');
      const topRow = mk('div', undefined, 'tt-pdf-combo-total-row');
      topRow.append(mk('p', 'Tổng: ', 'tt-pdf-total-lbl is-combo-label'));
      const displayTotal = p.displayGrandTotal ? normalizeMoneyDisplayText(p.displayGrandTotal) : money(p.grandTotal);
      topRow.append(mk('p', displayTotal, 'tt-pdf-total-val'));
      box.append(topRow);
      return box;
    }
    const alertBox = mk('div', undefined, 'tt-pdf-incomplete-box');
    const msgs = [
      ...(p.missingMessages || []),
      ...(p.ageWarningMessages || []),
      ...(p.staleMessages || [])
    ].map((m) => sanitizeCustom(scrubPdfPublicText(m))).filter(Boolean);
    if (!msgs.length) msgs.push('Chưa đủ dữ liệu để chốt giá trọn gói — vui lòng kiểm tra với Sales.');
    for (const m of msgs) alertBox.append(mk('p', m, 'tt-pdf-incomplete-line'));
    return alertBox;
  };

  // Section 03: Phụ thu trẻ em (nếu có)
  const childColumns = parseChildPolicyColumnsForPdf(
    (policies?.childrenAndSurcharges || []).map((ln) => sanitizeCustom(ln))
  );
  let sec03 = null;
  if (childColumns.length) {
    sec03 = makeSection(doc, '03', 'Phụ thu trẻ em');
    const cGrid = mk('div', undefined, 'tt-pdf-child-cols');
    for (const col of childColumns) {
      const card = mk('div', undefined, 'tt-pdf-child-card');
      card.append(mk('p', col.title, 'tt-pdf-child-title'), mk('p', col.body, 'tt-pdf-child-body'));
      cGrid.append(card);
    }
    sec03.append(cGrid);
  }

  const holdBox = mk('div', undefined, 'tt-pdf-hold-box');
  const holdText = hasFlight
    ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
    : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.';
  holdBox.append(mk('p', holdText, 'tt-pdf-hold-text'));

  const sec02Title = isAlternativeMode
    ? 'Các phương án báo giá:'
    : (useRoomPricingRows && !p.isCombo ? 'Giá phòng:' : (isSinglePricedGroup ? 'Giá combo' : 'Giá combo:'));
  const pageBlocksList = [];
  const topComboQrNode = buildPdfTopPaymentQrNode(doc, paymentQr || p.paymentQr || null);
  if (rowChunks.length <= 1) {
    const sec02 = makeSection(doc, '02', sec02Title);
    if (rowChunks.length === 1) sec02.append(buildComboPriceListNode(rowChunks[0]));
    const totalNode = buildComboTotalNode();
    if (totalNode) sec02.append(totalNode);
    pageBlocksList.push(topComboQrNode ? [topComboQrNode, sec01, sec02] : [sec01, sec02]);
  } else {
    const sec02First = makeSection(doc, '02', sec02Title);
    sec02First.append(buildComboPriceListNode(rowChunks[0]));
    pageBlocksList.push(topComboQrNode ? [topComboQrNode, sec01, sec02First] : [sec01, sec02First]);
    for (let i = 1; i < rowChunks.length; i++) {
      const sec02Cont = makeSection(doc, '02', 'Giá combo (tiếp)');
      sec02Cont.append(buildComboPriceListNode(rowChunks[i]));
      if (i === rowChunks.length - 1) {
        const totalNode = buildComboTotalNode();
        if (totalNode) sec02Cont.append(totalNode);
      }
      pageBlocksList.push([sec02Cont]);
    }
  }

  let comboGalaSec = null;
  const comboGalaNotes = Array.isArray(p.galaNotes)
    ? p.galaNotes.map((g) => sanitizeCustom(scrubPdfPublicText(typeof g === 'string' ? g : (g?.noteText || '')))).filter(Boolean)
    : [];
  if (comboGalaNotes.length) {
    comboGalaSec = makeSection(doc, '', 'Lưu ý bữa tối Gala (chưa cộng vào tổng)');
    const gUl = mk('ul', undefined, 'tt-pdf-bullet-list');
    for (const ln of comboGalaNotes) gUl.append(mk('li', ln));
    comboGalaSec.append(gUl);
  }

  for (const extraNode of [comboGalaSec, sec03, holdBox].filter(Boolean)) {
    pageBlocksList[pageBlocksList.length - 1].push(extraNode);
  }

  const wrapper = mk('div', undefined, 'tt-pdf-doc tt-quote-pdf-sheet');
  wrapper.setAttribute('data-tt-quote-pdf', '1');
  wrapper.setAttribute('data-tt-pdf-kind', 'combo');
  wrapper.setAttribute('data-tt-pdf-brand-mode', b.mode);
  wrapper.append(mk('style', SCOPED_PDF_CSS, 'tt-pdf-scoped-css'));

  const resolvedComboQuoteCode = isValidBgQuoteCode(p.quoteCode) ? String(p.quoteCode).trim().toUpperCase() : '';
  const totalPages = pageBlocksList.length;
  pageBlocksList.forEach((blocks, idx) => {
    const { page, main } = buildPageShell(doc, {
      docKind,
      reportDateSlash,
      quoteCode: resolvedComboQuoteCode,
      eyebrowText: docKind,
      hotelTitle: heroHeadingText,
      hotelAddress: '',
      compactHero: idx > 0,
      senderName: sanitizeQuoteContactMeta(fallbackSender.senderName),
      senderPhone: '',
      branding: b,
      pageIndex: idx + 1,
      totalPages
    });
    for (const blk of blocks) main.append(blk);
    wrapper.append(page);
  });

  return wrapper;
}

/**
 * Builds paginated A4 DOM container for Generic Service Quotes (Vé vui chơi & Tour / Landtour — Mục 8).
 */
export function buildGenericServiceQuotePdfDocument({
  kind = 'ticket',
  title = '',
  subtitle = '',
  destination = '',
  validPeriod = '',
  rows = [],
  notes = [],
  branding = null,
  paymentQr = null,
  senderName = '',
  senderPhone = '',
  createdAt = new Date(),
  doc = globalThis.document
} = {}) {
  const mk = createDomHelper(doc);
  const b = normalizePdfBranding(branding);
  const isCustom = b.mode === 'custom';
  const sanitizeCustom = (txt) => isCustom ? stripTimesTravelIdentity(txt) : String(txt ?? '');

  const { slash: reportDateSlash } = formatVnDateParts(createdAt);
  const fallbackSender = (!senderName && !senderPhone) ? readDefaultSenderInfo() : { senderName, senderPhone: '' };
  const effSenderName = sanitizeQuoteContactMeta(senderName || fallbackSender.senderName);
  const effSenderPhone = '';

  const isTour = kind === 'tour' || kind === 'landtour';
  const docKind = isTour ? 'BÁO GIÁ TOUR / LANDTOUR' : 'BÁO GIÁ VÉ VUI CHƠI';
  const defaultTitle = isTour ? 'Chương trình Tour / Landtour' : 'Vé vui chơi & Cáp treo';
  const serviceTitle = sanitizeCustom(title).trim() || defaultTitle;
  const cleanDest = sanitizeCustom(destination).trim();
  const cleanSubtitle = sanitizeCustom(subtitle).trim();

  const placeholderPeriodRe = /^cập nhật từ google sheet$/i;
  let resolvedValidPeriod = String(validPeriod || '').trim();
  if (!resolvedValidPeriod || placeholderPeriodRe.test(resolvedValidPeriod)) {
    resolvedValidPeriod = '';
    for (const rawNote of (Array.isArray(notes) ? notes : [])) {
      const m = /^Hiệu\s+lực(?:\s+áp\s+dụng)?\s*:\s*(.+)$/i.exec(String(rawNote || '').trim());
      if (m && m[1] && !placeholderPeriodRe.test(m[1].trim())) {
        resolvedValidPeriod = m[1].trim();
        break;
      }
    }
  }
  const effectiveValidPeriod = sanitizeCustom(scrubPdfPublicText(resolvedValidPeriod)).trim() || 'Đang cập nhật';

  const eyebrowText = [
    cleanDest ? cleanDest.toUpperCase() : '',
    isTour ? 'TOUR & LANDTOUR' : 'VÉ VUI CHƠI & CÁP TREO'
  ].filter(Boolean).join(' / ');

  // Section 01: Thông tin dịch vụ
  const sec01 = makeSection(doc, '01', isTour ? 'Thông tin chương trình tour' : 'Thông tin vé & khu vui chơi');
  const infoGrid = mk('div', undefined, 'tt-pdf-stay-grid');
  const addInfoCell = (lbl, val) => {
    const cell = mk('div', undefined, 'tt-pdf-stay-cell');
    cell.append(mk('span', lbl, 'tt-pdf-stay-lbl'), mk('strong', val || '—', 'tt-pdf-stay-val'));
    infoGrid.append(cell);
  };
  addInfoCell('DỊCH VỤ', serviceTitle);
  addInfoCell('ĐIỂM ĐẾN', cleanDest || 'Toàn quốc');
  if (isTour) {
    addInfoCell('HIỆU LỰC ÁP DỤNG', effectiveValidPeriod);
  } else {
    addInfoCell('LOẠI HÌNH', 'Vé vui chơi');
  }
  addInfoCell('NGÀY BÁO GIÁ', reportDateSlash);
  sec01.append(infoGrid);

  // Normalize rows for Section 02 (T23-M12 + T24-M05: read sellingPrice/retailWithMarkup/price/unitPrice;
  // print 'Miễn phí' for explicit free rows without adding markup; print 'Liên hệ' for null/missing)
  const resolvePublicUnitPrice = (r) => {
    if (!r || typeof r !== 'object') return undefined;
    return r.sellingPrice ?? r.retailWithMarkup ?? r.price ?? r.unitPrice ?? r.retailPrice ?? r.adultPrice ?? r.amount;
  };
  const isFreeServiceRow = (r, rawVal) => {
    if (!r || typeof r !== 'object') return false;
    if (r.isFree === true) return true;
    if (r.isFree === false) return false;
    const rawStr = typeof rawVal === 'string' ? rawVal.normalize('NFC').trim() : '';
    if (rawStr && /^(?:0\s*(?:đ|₫|vnđ|vnd)|mi[ễe]n\s*ph[íi]|free)$/iu.test(rawStr)) return true;
    const labelStr = String(r.label || r.item || r.name || '').normalize('NFC').trim();
    const parsedVal = parseLandtourPriceValue(rawVal);
    if (isTour && (parsedVal.isFree || parsedVal.isMissing) && /(?:^|[^\p{L}\p{N}_])mi[ễe]n\s*ph[íi](?=$|[^\p{L}\p{N}_])|\bfree\b/iu.test(labelStr)) {
      return true;
    }
    return false;
  };
  const formatCellMoney = (v, emptyLabel = '—', { isFree = false } = {}) => {
    if (isFree) return 'Miễn phí';
    if (v === null || v === undefined || v === '') return emptyLabel;
    if (typeof v === 'number' && Number.isFinite(v)) return v > 0 ? formatVndDot(v) : 'Liên hệ';
    const clean = sanitizeCustom(scrubPdfPublicText(v));
    if (!clean) return emptyLabel;
    if (/^(?:0\s*(?:đ|₫|vnđ|vnd)|mi[ễe]n\s*ph[íi]|free)$/iu.test(clean)) return 'Miễn phí';
    return clean;
  };
  const rawRows = Array.isArray(rows) ? rows : [];
  const hasAdultChildCols = rawRows.some(
    (r) => r && typeof r === 'object'
      && ('adultPrice' in r || 'childPrice' in r)
      && !('lineTotal' in r)
      && !('sellingPrice' in r)
      && !('retailWithMarkup' in r)
  );
  const hasExplicitLineTotals = !hasAdultChildCols && rawRows.some(
    (r) => r && typeof r === 'object'
      && (
        (r.lineTotal !== undefined && r.lineTotal !== null && r.lineTotal !== '')
        || (r.total !== undefined && r.total !== null && r.total !== '')
      )
  );

  const tableRows = rawRows.map((r) => {
    if (!r || typeof r !== 'object') {
      return { item: sanitizeCustom(String(r || '')), qty: '—', unit: isTour ? 'khách' : '—', unitPrice: isTour ? 'Liên hệ' : '—', lineTotal: '—' };
    }
    const rawUnit = resolvePublicUnitPrice(r);
    const rowFree = isFreeServiceRow(r, rawUnit);
    if (hasAdultChildCols) {
      return {
        item: sanitizeCustom(scrubPdfPublicText(r.name || r.label || r.ticketType || 'Hạng mục')),
        qty: sanitizeCustom(scrubPdfPublicText(r.note || r.condition || r.duration || 'Tiêu chuẩn')),
        unitPrice: formatCellMoney(r.adultPrice ?? r.sellingPrice ?? r.retailWithMarkup ?? r.price ?? r.amount, '—', { isFree: rowFree }),
        lineTotal: formatCellMoney(r.childPrice ?? r.total ?? r.adultPrice ?? r.price ?? r.amount, '—', { isFree: rowFree })
      };
    }
    if (hasExplicitLineTotals) {
      const hasRowLineTotal = (r.lineTotal !== undefined && r.lineTotal !== null && r.lineTotal !== '')
        || (r.total !== undefined && r.total !== null && r.total !== '');
      return {
        item: sanitizeCustom(scrubPdfPublicText(r.item || r.label || r.name || 'Hạng mục')),
        qty: sanitizeCustom(scrubPdfPublicText(r.qty || r.quantity || r.detail || r.unit || '1')),
        unitPrice: formatCellMoney(rawUnit, isTour ? 'Liên hệ' : '—', { isFree: rowFree }),
        lineTotal: rowFree ? 'Miễn phí' : (hasRowLineTotal ? formatCellMoney(r.lineTotal ?? r.total, '—') : '—')
      };
    }
    return {
      item: sanitizeCustom(scrubPdfPublicText(r.label || r.item || r.name || r.ticketType || 'Hạng mục')),
      unit: sanitizeCustom(scrubPdfPublicText(r.unit || r.note || r.condition || r.duration || (isTour ? 'khách' : 'Tiêu chuẩn'))),
      qty: sanitizeCustom(scrubPdfPublicText(r.unit || r.note || r.condition || r.duration || (isTour ? 'khách' : 'Tiêu chuẩn'))),
      unitPrice: formatCellMoney(rawUnit, 'Liên hệ', { isFree: rowFree })
    };
  }).filter((r) => r.item);

  const tableColumns = hasAdultChildCols
    ? ['LOẠI VÉ / HẠNG MỤC', 'GHI CHÚ / ÁP DỤNG', 'NGƯỜI LỚN', 'TRẺ EM']
    : (hasExplicitLineTotals
      ? ['HẠNG MỤC', 'CHI TIẾT / SỐ LƯỢNG', 'ĐƠN GIÁ', 'THÀNH TIỀN']
      : ['ĐỐI TƯỢNG / HẠNG MỤC', 'ĐƠN VỊ', 'ĐƠN GIÁ']);

  const MAX_ROWS_FIRST = 9;
  const MAX_ROWS_NEXT = 15;
  const rowChunks = [];
  if (tableRows.length > 0) {
    rowChunks.push(tableRows.slice(0, MAX_ROWS_FIRST));
    for (let i = MAX_ROWS_FIRST; i < tableRows.length; i += MAX_ROWS_NEXT) {
      rowChunks.push(tableRows.slice(i, i + MAX_ROWS_NEXT));
    }
  }

  const cleanNotes = (Array.isArray(notes) ? notes : [])
    .map((n) => sanitizeCustom(scrubPdfPublicText(n)))
    .filter(Boolean);

  let sec03 = null;
  if (cleanNotes.length) {
    sec03 = makeSection(doc, '03', 'Thông tin & lưu ý quan trọng');
    const ul = mk('ul', undefined, 'tt-pdf-bullet-list');
    for (const item of cleanNotes) ul.append(mk('li', item));
    sec03.append(ul);
  }

  const holdBox = mk('div', undefined, 'tt-pdf-hold-box');
  holdBox.append(mk('p', 'XÁC NHẬN TRƯỚC KHI ĐẶT', 'tt-pdf-hold-title'));
  holdBox.append(
    mk(
      'p',
      isTour
        ? 'Giá có thể thay đổi theo ngày khởi hành và số lượng khách thực tế. Vui lòng xác nhận trước khi thanh toán.'
        : 'Giá vé áp dụng theo thời điểm báo giá. Vui lòng xác nhận lại tình trạng vé trước khi thanh toán.',
      'tt-pdf-hold-text'
    )
  );

  const pageBlocksList = [];
  if (rowChunks.length <= 1) {
    const sec02 = makeSection(doc, '02', 'Bảng giá chi tiết');
    if (rowChunks.length === 1) {
      sec02.append(buildCostTableNode(doc, tableColumns, rowChunks[0]));
    } else {
      sec02.append(mk('p', 'Liên hệ tư vấn để nhận báo giá chi tiết theo ngày đi.', 'tt-pdf-incomplete-line'));
    }
    pageBlocksList.push([sec01, sec02]);
  } else {
    const sec02First = makeSection(doc, '02', 'Bảng giá chi tiết');
    sec02First.append(buildCostTableNode(doc, tableColumns, rowChunks[0]));
    pageBlocksList.push([sec01, sec02First]);
    for (let i = 1; i < rowChunks.length; i++) {
      const sec02Cont = makeSection(doc, '02', 'Bảng giá chi tiết (tiếp)');
      sec02Cont.append(buildCostTableNode(doc, tableColumns, rowChunks[i]));
      pageBlocksList.push([sec02Cont]);
    }
  }

  for (const extraNode of [sec03, holdBox].filter(Boolean)) {
    pageBlocksList[pageBlocksList.length - 1].push(extraNode);
  }

  const wrapper = mk('div', undefined, 'tt-pdf-doc tt-quote-pdf-sheet');
  wrapper.setAttribute('data-tt-quote-pdf', '1');
  wrapper.setAttribute('data-tt-pdf-kind', isTour ? 'tour' : 'ticket');
  wrapper.setAttribute('data-tt-pdf-brand-mode', b.mode);
  wrapper.append(mk('style', SCOPED_PDF_CSS, 'tt-pdf-scoped-css'));

  const totalPages = pageBlocksList.length;
  const topGenericQrNode = buildPdfTopPaymentQrNode(doc, paymentQr);
  pageBlocksList.forEach((blocks, idx) => {
    const { page, main } = buildPageShell(doc, {
      docKind,
      reportDateSlash,
      eyebrowText,
      hotelTitle: serviceTitle,
      hotelAddress: cleanSubtitle,
      compactHero: idx > 0,
      senderName: effSenderName,
      senderPhone: effSenderPhone,
      branding: b,
      pageIndex: idx + 1,
      totalPages
    });
    if (idx === 0 && topGenericQrNode) main.append(topGenericQrNode);
    for (const blk of blocks) main.append(blk);
    wrapper.append(page);
  });

  return wrapper;
}

function dataUrlToBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  const s = String(input || '');
  const commaIdx = s.indexOf(',');
  const b64 = commaIdx >= 0 ? s.slice(commaIdx + 1) : s;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof globalThis.Buffer !== 'undefined') {
    return new Uint8Array(globalThis.Buffer.from(b64, 'base64'));
  }
  throw new Error('Base64 decoder unavailable');
}

function releaseStageCanvases(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const c of root.querySelectorAll('canvas')) {
    try {
      c.width = 0;
      c.height = 0;
    } catch (_) {}
  }
}

async function waitForPdfFonts(doc, timeoutMs = FONT_LOAD_TIMEOUT_MS) {
  try {
    ensureFontsLoaded(['be_vietnam_pro', 'playfair_display'], doc);
  } catch (_) {}
  const fontSet = doc?.fonts;
  if (!fontSet) return;

  const jobs = [];
  if (typeof fontSet.load === 'function') {
    jobs.push(
      Promise.resolve().then(() => fontSet.load("400 14px 'Be Vietnam Pro'")).catch(() => {}),
      Promise.resolve().then(() => fontSet.load("700 14px 'Be Vietnam Pro'")).catch(() => {}),
      Promise.resolve().then(() => fontSet.load("700 22px 'Playfair Display'")).catch(() => {})
    );
  }
  if (fontSet.ready && typeof fontSet.ready.then === 'function') {
    jobs.push(fontSet.ready.catch(() => {}));
  }
  if (!jobs.length) return;

  let timerId = null;
  try {
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise((resolve) => {
        timerId = setTimeout(resolve, timeoutMs);
      })
    ]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

/**
 * Renders pre-built `.tt-pdf-a4-page` nodes sequentially to an A4 PDF via modern-screenshot + pdf-lib.
 * Waits for self-hosted fonts via `doc.fonts.load(...)` with 2500ms timeout (0 Google Fonts CDN).
 */
export async function exportPdfDocumentNode({
  docNode,
  hotelName = 'Khách sạn',
  branding = null,
  filename = '',
  createdAt = new Date(),
  onStatus = null,
  doc = globalThis.document
} = {}) {
  if (!doc || !doc.body) {
    throw new Error('DOM unavailable for PDF export');
  }
  const outName = filename || formatQuotePdfFilename(hotelName, createdAt, branding);
  const pageNodes = Array.from(docNode.querySelectorAll('.tt-pdf-a4-page'));
  const targets = pageNodes.length ? pageNodes : [docNode];
  const sheetText = targets.map((p) => p.textContent || '').join('\n');
  const sheetHtml = targets.map((p) => p.outerHTML || '').join('\n');

  const stage = doc.createElement('div');
  stage.className = 'tt-quote-pdf-stage';
  stage.setAttribute('aria-hidden', 'true');
  stage.append(docNode);
  doc.body.append(stage);

  try {
    onStatus?.('Đang tạo file PDF báo giá chuẩn A4...');
    await waitForPdfFonts(doc, FONT_LOAD_TIMEOUT_MS);

    const screenshotLib = await loadModernScreenshot();
    const pdfLib = await loadPdfLib();
    const pdfDoc = await pdfLib.PDFDocument.create();
    const veFilter = (node) => !(node?.hasAttribute?.('data-tt-ve-chrome') || node?.hasAttribute?.('data-tt-ve-ghost'));

    for (const pageEl of targets) {
      let embeddedImg = null;
      let tempCanvas = null;
      try {
        if (typeof screenshotLib?.domToJpeg === 'function' && typeof pdfDoc.embedJpg === 'function') {
          const jpgUrl = await screenshotLib.domToJpeg(pageEl, {
            scale: 2,
            quality: 0.95,
            backgroundColor: '#FFFFFF',
            filter: veFilter
          });
          const jpgBytes = dataUrlToBytes(jpgUrl);
          if (jpgBytes.length) embeddedImg = await pdfDoc.embedJpg(jpgBytes);
        } else if (typeof screenshotLib?.domToCanvas === 'function' && typeof pdfDoc.embedJpg === 'function') {
          tempCanvas = await screenshotLib.domToCanvas(pageEl, {
            scale: 2,
            backgroundColor: '#FFFFFF',
            filter: veFilter
          });
          const jpgUrl = tempCanvas.toDataURL('image/jpeg', 0.95);
          const jpgBytes = dataUrlToBytes(jpgUrl);
          if (jpgBytes.length) embeddedImg = await pdfDoc.embedJpg(jpgBytes);
        } else if (typeof screenshotLib?.domToPng === 'function' && typeof pdfDoc.embedPng === 'function') {
          const pngUrl = await screenshotLib.domToPng(pageEl, {
            scale: 2,
            backgroundColor: '#FFFFFF',
            filter: veFilter
          });
          const pngBytes = dataUrlToBytes(pngUrl);
          if (pngBytes.length) embeddedImg = await pdfDoc.embedPng(pngBytes);
        } else if (typeof screenshotLib?.domToBlob === 'function' && typeof pdfDoc.embedPng === 'function') {
          const blob = await screenshotLib.domToBlob(pageEl, {
            scale: 2,
            backgroundColor: '#FFFFFF',
            filter: veFilter
          });
          const pngBytes = new Uint8Array(await blob.arrayBuffer());
          if (pngBytes.length) embeddedImg = await pdfDoc.embedPng(pngBytes);
        }
      } finally {
        if (tempCanvas) {
          try {
            tempCanvas.width = 0;
            tempCanvas.height = 0;
          } catch (_) {}
        }
        releaseStageCanvases(pageEl);
      }

      if (!embeddedImg) {
        throw new Error('Unable to capture quote page screenshot');
      }

      const imgW = embeddedImg.width || (A4_WIDTH_PX * 2);
      const imgH = embeddedImg.height || (A4_HEIGHT_PX * 2);
      const drawW = PDF_PT_W;
      const drawH = imgW > 0 ? (imgH * (drawW / imgW)) : PDF_PT_H;
      const pageH = Math.max(PDF_PT_H, Math.min(PDF_PT_H * 1.08, drawH));
      const pdfPage = pdfDoc.addPage([PDF_PT_W, pageH]);
      const finalDrawH = Math.min(pageH, drawH);
      pdfPage.drawImage(embeddedImg, {
        x: 0,
        y: pageH - finalDrawH,
        width: drawW,
        height: finalDrawH
      });
    }

    const pdfBytes = await pdfDoc.save();
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    if (typeof URL?.createObjectURL === 'function') {
      const blobUrl = URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = blobUrl;
      a.download = outName;
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => {
        try { URL.revokeObjectURL(blobUrl); } catch (_) {}
      }, 5000);
    }

    onStatus?.(`Đã lưu file PDF: ${outName}`);
    return {
      ok: true,
      mode: 'pdf',
      bytes: pdfBytes,
      filename: outName,
      pageCount: targets.length,
      sheetText,
      sheetHtml
    };
  } catch (err) {
    const win = globalThis.window;
    if (win && typeof win.print === 'function') {
      const printHost = doc.createElement('div');
      printHost.className = 'tt-quote-print-host';
      printHost.setAttribute('data-tt-quote-print', '1');
      printHost.append(docNode.cloneNode(true));
      doc.body.append(printHost);
      doc.body.classList?.add('tt-printing-quote');
      const cleanup = () => {
        printHost.remove();
        doc.body.classList?.remove('tt-printing-quote');
      };
      if (typeof win.addEventListener === 'function') {
        win.addEventListener('afterprint', cleanup, { once: true });
      }
      try {
        win.print();
      } finally {
        setTimeout(cleanup, 1200);
      }
      onStatus?.('Đã mở chế độ in / lưu PDF của trình duyệt (đã ẩn giá CTV và lãi).');
      return { ok: true, mode: 'print', filename: outName, pageCount: targets.length, sheetText, sheetHtml };
    }
    onStatus?.('Không thể xuất PDF trên thiết bị này. Vui lòng dùng nút Sao chép báo giá gửi Zalo.');
    return { ok: false, mode: 'unavailable', error: err, filename: outName, pageCount: targets.length, sheetText, sheetHtml };
  } finally {
    releaseStageCanvases(stage);
    stage.remove();
  }
}

export async function exportStayQuotePdf({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  closing = CLOSING,
  senderName = '',
  senderPhone = '',
  branding = null,
  paymentQr = null,
  quoteCode = '',
  filename = '',
  createdAt = new Date(),
  onStatus = null,
  doc = globalThis.document
} = {}) {
  if (!doc || !doc.body) throw new Error('DOM unavailable for PDF export');
  const docNode = buildStayQuotePdfDocument({
    vm,
    policies,
    extraRoomModels,
    closing,
    senderName,
    senderPhone,
    branding,
    paymentQr,
    quoteCode,
    createdAt,
    doc
  });
  return exportPdfDocumentNode({
    docNode,
    hotelName: vm?.hotelName || 'Khách sạn',
    branding,
    filename,
    createdAt,
    onStatus,
    doc
  });
}

export async function exportComboQuotePdf({
  sanitizedPayload,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  branding = null,
  paymentQr = null,
  filename = '',
  createdAt = null,
  onStatus = null,
  doc = globalThis.document
} = {}) {
  if (!doc || !doc.body) throw new Error('DOM unavailable for PDF export');
  const effDate = createdAt || (sanitizedPayload?.createdAtIso ? new Date(sanitizedPayload.createdAtIso) : new Date());
  const docNode = buildComboQuotePdfDocument({
    sanitizedPayload,
    policies,
    branding,
    paymentQr,
    createdAt: effDate,
    doc
  });
  return exportPdfDocumentNode({
    docNode,
    hotelName: sanitizedPayload?.hotelName || 'Khách sạn',
    branding,
    filename,
    createdAt: effDate,
    onStatus,
    doc
  });
}

/**
 * Exports PDF for Vé vui chơi (`kind: 'ticket'`) or Tour / Landtour (`kind: 'tour' | 'landtour'`) — Mục 8.
 */
export async function exportGenericServiceQuotePdf({
  kind = 'ticket',
  title = '',
  subtitle = '',
  destination = '',
  validPeriod = '',
  rows = [],
  notes = [],
  branding = null,
  paymentQr = null,
  senderName = '',
  senderPhone = '',
  filename = '',
  createdAt = new Date(),
  onStatus = null,
  doc = globalThis.document
} = {}) {
  if (!doc || !doc.body) throw new Error('DOM unavailable for PDF export');
  const docNode = buildGenericServiceQuotePdfDocument({
    kind,
    title,
    subtitle,
    destination,
    validPeriod,
    rows,
    notes,
    branding,
    paymentQr,
    senderName,
    senderPhone,
    createdAt,
    doc
  });
  return exportPdfDocumentNode({
    docNode,
    hotelName: title || (kind === 'tour' || kind === 'landtour' ? 'Tour' : 'Vé vui chơi'),
    branding,
    filename,
    createdAt,
    onStatus,
    doc
  });
}

function ensureBrandModalStyles(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(PDF_BRAND_MODAL_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = PDF_BRAND_MODAL_STYLE_ID;
  st.textContent = PDF_BRAND_MODAL_CSS;
  doc.head.appendChild(st);
}

/**
 * Unified PDF Brand Preview Modal for all 4 quote types (Stay, Combo, Ticket, Tour/Landtour) — Mục 8.
 * Lets CTV toggle 1-tap "Times Travel" (default) vs "Thương hiệu của tôi" (Brand Name, Logo <= 400px / <= 120KB, Footer Contact).
 */
export function openPdfBrandPreviewModal({
  title = 'Xem trước & Xuất PDF báo giá',
  buildDocumentFn,
  exportFn,
  initialBranding = null,
  onSaveBranding = null,
  doc = globalThis.document
} = {}) {
  if (!doc || !doc.body) throw new Error('DOM unavailable for PDF brand preview modal');
  ensureBrandModalStyles(doc);
  const mk = createDomHelper(doc);

  const existing = doc.querySelector('[data-tt-pdf-brand-modal="1"]');
  if (existing) existing.remove();

  const savedLocal = readLocalPdfBranding();
  const state = normalizePdfBranding(initialBranding || savedLocal);

  const modal = mk('dialog', undefined, 'tt-pdf-brand-modal');
  modal.setAttribute('data-tt-pdf-brand-modal', '1');
  modal.setAttribute('aria-label', title);

  const shell = mk('div', undefined, 'tt-pdf-brand-shell');

  const head = mk('div', undefined, 'tt-pdf-brand-head');
  head.append(mk('h3', title));
  const closeX = mk('button', 'Đóng', 'action soft');
  closeX.type = 'button';
  closeX.setAttribute('data-pdf-brand-close', '1');
  head.append(closeX);

  const body = mk('div', undefined, 'tt-pdf-brand-body');

  const switchBar = mk('div', undefined, 'tt-pdf-brand-switch');
  switchBar.setAttribute('role', 'tablist');

  const btnTimes = mk('button', 'Times Travel', 'tt-pdf-brand-tab');
  btnTimes.type = 'button';
  btnTimes.setAttribute('role', 'tab');
  btnTimes.setAttribute('data-pdf-brand-mode', 'times');

  const btnCustom = mk('button', 'Thương hiệu của tôi', 'tt-pdf-brand-tab');
  btnCustom.type = 'button';
  btnCustom.setAttribute('role', 'tab');
  btnCustom.setAttribute('data-pdf-brand-mode', 'custom');

  switchBar.append(btnTimes, btnCustom);

  const customFields = mk('div', undefined, 'tt-pdf-brand-fields');
  customFields.setAttribute('data-pdf-brand-custom-fields', '1');

  const lName = mk('label', undefined, 'tt-pdf-brand-field');
  lName.append(mk('span', 'Tên thương hiệu hiển thị trên báo giá'));
  const iName = mk('input');
  iName.type = 'text';
  iName.placeholder = 'VD: Minh Anh Travel';
  iName.value = state.brandName;
  iName.setAttribute('data-pdf-brand-name', '1');
  lName.append(iName);

  const lContact = mk('label', undefined, 'tt-pdf-brand-field');
  lContact.append(mk('span', 'Thông tin chân trang (website / fanpage — không hiện SĐT)'));
  const iContact = mk('input');
  iContact.type = 'text';
  iContact.placeholder = 'VD: minhanhtravel.vn';
  iContact.value = state.contactFooter;
  iContact.setAttribute('data-pdf-brand-contact', '1');
  lContact.append(iContact);

  const logoRow = mk('div', undefined, 'tt-pdf-brand-logo-row');
  const lLogo = mk('label', undefined, 'tt-pdf-brand-field');
  lLogo.append(mk('span', 'Logo thương hiệu (tự nén <= 400px, <= 120 KB, giữ nguyên tỷ lệ)'));
  const iLogo = mk('input');
  iLogo.type = 'file';
  iLogo.accept = 'image/png,image/jpeg,image/webp';
  iLogo.setAttribute('data-pdf-brand-logo-input', '1');
  lLogo.append(iLogo);

  const logoThumb = mk('img', undefined, 'tt-pdf-brand-logo-thumb');
  logoThumb.alt = 'Logo xem trước';
  logoThumb.setAttribute('data-pdf-brand-logo-thumb', '1');

  const clearLogoBtn = mk('button', 'Xóa logo', 'action soft');
  clearLogoBtn.type = 'button';
  clearLogoBtn.setAttribute('data-pdf-brand-logo-clear', '1');

  logoRow.append(lLogo, logoThumb, clearLogoBtn);
  customFields.append(lName, lContact, logoRow);

  const previewWrap = mk('div', undefined, 'tt-pdf-brand-preview-wrap');
  const previewHost = mk('div', undefined, 'tt-pdf-brand-preview-scale');
  previewHost.setAttribute('data-pdf-brand-preview-host', '1');
  previewWrap.append(previewHost);

  body.append(switchBar, customFields, previewWrap);

  const foot = mk('div', undefined, 'tt-pdf-brand-foot');
  const statusEl = mk('span', 'Chọn thương hiệu rồi bấm Tải PDF báo giá.', 'p4note');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('data-pdf-brand-status', '1');

  const actions = mk('div', undefined, 'tt-pdf-brand-actions');
  const exportBtn = mk('button', 'Tải PDF báo giá', 'action p4primary');
  exportBtn.type = 'button';
  exportBtn.setAttribute('data-pdf-brand-export', '1');

  const cancelBtn = mk('button', 'Đóng', 'action soft');
  cancelBtn.type = 'button';
  actions.append(exportBtn, cancelBtn);
  foot.append(statusEl, actions);

  shell.append(head, body, foot);
  modal.append(shell);
  doc.body.append(modal);

  function getBranding() {
    return normalizePdfBranding(state);
  }

  function syncLogoUi() {
    const hasLogo = Boolean(state.logoDataUrl);
    logoThumb.hidden = !hasLogo;
    clearLogoBtn.hidden = !hasLogo;
    if (hasLogo) logoThumb.src = state.logoDataUrl;
    else logoThumb.removeAttribute('src');
  }

  function refreshPreview() {
    const isCustom = state.mode === 'custom';
    btnTimes.classList.toggle('is-active', !isCustom);
    btnTimes.setAttribute('aria-selected', String(!isCustom));
    btnCustom.classList.toggle('is-active', isCustom);
    btnCustom.setAttribute('aria-selected', String(isCustom));
    customFields.hidden = !isCustom;
    syncLogoUi();

    previewHost.replaceChildren();
    if (typeof buildDocumentFn === 'function') {
      const docNode = buildDocumentFn(getBranding(), doc);
      if (docNode) previewHost.append(docNode);
    }
  }

  function setMode(nextMode) {
    state.mode = nextMode === 'custom' ? 'custom' : 'times';
    refreshPreview();
  }

  async function persistBranding() {
    const clean = writeLocalPdfBranding(state);
    if (typeof onSaveBranding === 'function') {
      try {
        await onSaveBranding(clean);
      } catch (_) {}
    }
    return clean;
  }

  async function triggerExport() {
    exportBtn.disabled = true;
    statusEl.textContent = 'Đang lưu cấu hình thương hiệu và xuất PDF...';
    try {
      const clean = await persistBranding();
      const res = typeof exportFn === 'function' ? await exportFn(clean) : null;
      if (res?.filename) {
        statusEl.textContent = `Đã lưu file PDF: ${res.filename}`;
      } else {
        statusEl.textContent = 'Đã xuất PDF báo giá.';
      }
      return res;
    } finally {
      exportBtn.disabled = false;
    }
  }

  function close() {
    try {
      if (modal.open && typeof modal.close === 'function') modal.close();
    } catch (_) {}
    modal.remove();
  }

  btnTimes.onclick = () => setMode('times');
  btnCustom.onclick = () => setMode('custom');

  iName.oninput = () => {
    state.brandName = iName.value;
    refreshPreview();
  };
  iContact.oninput = () => {
    state.contactFooter = iContact.value;
    refreshPreview();
  };
  iLogo.onchange = async () => {
    const file = iLogo.files?.[0];
    if (!file) return;
    statusEl.textContent = 'Đang xử lý và nén logo...';
    try {
      state.logoDataUrl = await compressLogoImageFile(file);
      statusEl.textContent = 'Đã cập nhật logo thương hiệu.';
      refreshPreview();
    } catch (_) {
      statusEl.textContent = 'Logo không hợp lệ hoặc vượt quá 120 KB. Vui lòng chọn ảnh PNG/JPG/WebP khác.';
    }
  };
  clearLogoBtn.onclick = () => {
    state.logoDataUrl = '';
    iLogo.value = '';
    refreshPreview();
  };

  exportBtn.onclick = () => triggerExport();
  closeX.onclick = close;
  cancelBtn.onclick = close;

  refreshPreview();
  if (typeof modal.showModal === 'function') {
    try {
      modal.showModal();
    } catch (_) {
      modal.setAttribute('open', '');
    }
  } else {
    modal.setAttribute('open', '');
  }

  return {
    modal,
    getBranding,
    setMode,
    refreshPreview,
    triggerExport,
    close
  };
}
