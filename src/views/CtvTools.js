/* TimesTravelCTV v6.8.0 | Bộ công cụ Báo giá Nghỉ dưỡng, Xuất PDF Thương hiệu CTV & Tính Combo:
 * 1. Tra kỳ nghỉ & Tạo Báo giá gửi khách (lịch 1 ô, cộng lãi chuẩn dấu chấm, khung hồng 5 ảnh mẫu, nhóm hạng phòng + Xem thêm, tách Chốt đơn & gửi Sales)
 * 2. Xuất "Lưu báo giá PDF" A4 qua hộp xem trước Times Travel / Thương hiệu của tôi (0 lộ giá NET/CTV/lãi, bỏ Điều kiện áp dụng ở Zalo & PDF)
 * 3. Tạo bài đăng Facebook (4 mẫu content) & Tính mốc đêm phòng CTV */

import { publicText, viDate, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { extractSafeCustomerAlbumUrl } from '../utils/AlbumLinkValidator.js';
import * as PricingMod from '../PricingEngine.js';
import {
  resolveRoomRatesForStay,
  buildPublicQuoteViewModel,
  isNonRoomProgram,
  isNonRoomRowName
} from '../PricingEngine.js';
import { loadModernScreenshot, loadPdfLib } from '../utils/lazyVendor.js';
import { mountDateRangePicker } from '../utils/DateRangePicker.js';
import {
  formatVndDot,
  formatVndNumberDots,
  parseVndInput,
  parseStrictVndInput,
  bindVndMoneyInput,
  MARKUP_PRESETS_ROOM,
  mountCurrencyMarkupInput
} from '../utils/CurrencyMarkupInput.js';
import {
  buildStayQuotePdfDocument,
  exportPdfDocumentNode,
  exportStayQuotePdf,
  openPdfBrandPreviewModal,
  formatQuotePdfFilename,
  normalizePdfBranding,
  readLocalPdfBranding
} from './QuotePdfBuilder.js';
import {
  openQuoteShareSheet,
  issueQuoteCode,
  injectQuoteCodeIntoText,
  isValidBgQuoteCode,
  copyQuoteWithBgCode,
  createQuoteDraftFingerprint,
  createQuoteCodeIdempotencyKey,
  stripPhonesFromQuoteText,
  OFFLINE_COPY_NOTICE,
  BG_CODE_TRACEABILITY_NOTE
} from '../utils/QuoteShareClient.js';
import {
  mountComboQuoteView,
  ensureComboViewStyles,
  writeComboStayHandoff,
  readComboStayHandoff
} from './ComboQuoteView.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';
import {
  addServiceToSharedCart,
  resolveServiceCartScopeKey
} from './ServiceCartDrawer.js';
import {
  parseChildAgesAndBirthdates,
  formatPublicChildAgesLabel,
  stripBirthdatePiiForPublic,
  clearChildAgesIfZero,
  CHILD_AGE_INPUT_PLACEHOLDER,
  CHILD_AGE_INPUT_HINT
} from '../utils/ChildAgeBirthdateParser.js';
import {
  evaluateStayQuoteViaAdapter,
  STAY_PRICING_MODE
} from '../utils/StayPricingAdapter.js';

export { formatQuotePdfFilename };

const QUOTE_MODAL_V68_STYLE_ID = 'tt-quote-modal-v68-styles';
const EXTRA_ROOMS_DEFAULT_VISIBLE = 4;

const QUOTE_MODAL_V68_CSS = `
.tt-qb-pink-shell {
  background: #FFF7F9;
  border: 1px solid #F1CCD7;
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tt-qb-form-v68 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
  align-items: start;
}
.tt-qb-row1-t27 {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
  gap: 10px 12px;
  align-items: start;
}
.tt-qb-row2-t27 {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: minmax(210px, 1.45fr) minmax(0, 1.55fr);
  gap: 8px 10px;
  align-items: end;
}
.tt-qb-row2-t27 .tt-qb-pax-row {
  grid-column: auto;
}
.tt-qb-prog-field .tt-qb-room-prog-sub {
  min-height: 38px;
  width: 100%;
  box-sizing: border-box;
}
.tt-qb-prog-field .tt-qb-prog-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}
.tt-qb-field-v68 {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.84rem;
  font-weight: 600;
  color: #2B3F38;
  min-width: 0;
}
.tt-qb-field-v68.is-full {
  grid-column: 1 / -1;
}
.tt-room-main-label {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  flex-wrap: nowrap;
  white-space: nowrap;
  min-width: 0;
}
.tt-label-hint {
  font-size: 0.76em;
  font-weight: 500;
  color: #6B7280;
  white-space: nowrap;
}
.tt-qb-child-bf-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 9px;
  background: #FFFBEB;
  border: 1px solid #FDE68A;
  font-size: 0.8rem;
  color: #78350F;
}
.tt-qb-child-bf-wrap select {
  min-height: 32px;
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid #D97706;
  background: #FFFFFF;
  color: #1F2937;
  font: inherit;
  font-weight: 600;
}
.tt-qb-room-prog-sub {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.78rem;
  font-weight: 600;
  color: #8C3B55;
  background: #FDECEF;
  border: 1px solid #F3C6D3;
  border-radius: 8px;
  padding: 4px 9px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.tt-qb-pax-row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  align-items: end;
}
.tt-qb-pax-row .tt-qb-field-v68 > span {
  white-space: nowrap;
  line-height: 1.3;
  font-size: 0.82rem;
}
.tt-qb-pax-row input[type="number"] {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.tt-qb-extra-group {
  background: #FFFFFF;
  border: 1px solid #EBD6DD;
  border-radius: 10px;
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.tt-qb-extra-group-title {
  margin: 0;
  font-size: 0.82rem;
  font-weight: 750;
  color: #7D2D48;
  line-height: 1.35;
}
.tt-qb-extra-expand-btn {
  align-self: flex-start;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid #DFB7C4;
  border-radius: 999px;
  background: #FFF4F7;
  color: #7D2D48;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
}
.p4input .tt-qb-multi-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  margin: 0;
  padding: 0;
}
.p4input label.tt-qb-multi-chip,
.p4input .tt-qb-multi-chip {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: center;
  justify-items: start;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 40px;
  padding: 8px 10px;
  margin: 0;
  box-sizing: border-box;
}
.p4input label.tt-qb-multi-chip input[type="checkbox"],
.p4input .tt-qb-multi-chip input[type="checkbox"] {
  width: 18px;
  height: 18px;
  min-width: 18px;
  margin: 0;
  padding: 0;
  flex: 0 0 18px;
  justify-self: start;
}
.tt-qb-multi-room-name {
  min-width: 0;
  font-weight: 650;
  line-height: 1.3;
  overflow-wrap: break-word;
  text-align: left;
}
.tt-qb-multi-room-price {
  white-space: nowrap;
  flex-shrink: 0;
  font-weight: 750;
  color: #7D2D48;
  font-variant-numeric: tabular-nums;
  justify-self: end;
  text-align: right;
}
.tt-qb-preview-field {
  width: 100%;
  margin: 0;
  box-sizing: border-box;
}
.tt-qb-bg-code-banner {
  padding: 8px 11px;
  border-radius: 10px;
  background: #EEF6F2;
  border: 1px solid #C5DDD3;
  color: #163A32;
  font-size: 0.83rem;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.tt-qb-bg-code-banner[hidden] {
  display: none;
}
.tt-qb-bg-code-note {
  font-size: 0.78rem;
  font-weight: 400;
  color: #355248;
}
.tt-qb-preview-field textarea {
  width: 100%;
  box-sizing: border-box;
}
.tt-quote-cta-bar {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  align-items: stretch;
  width: 100%;
}
.tt-quote-cta-bar > .tt-qb-actions-v68,
.tt-quote-cta-bar > .tt-qb-share-bar {
  display: contents;
}
.tt-quote-cta-bar button,
.tt-qb-actions-v68 button {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  box-sizing: border-box;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  line-height: 1.25;
}
.tt-quote-cta-primary {
  grid-column: span 2;
  min-height: 46px;
  font-weight: 750;
}
.tt-quote-cta-bar button[data-tt-copy-quote-zalo="1"] {
  order: 1;
}
.tt-quote-cta-bar button[data-tt-confirm-booking-sales="1"] {
  order: 2;
}
.tt-quote-cta-secondary {
  grid-column: span 1;
  min-height: 40px;
  font-size: 0.86rem;
  font-weight: 600;
  order: 3;
}
.tt-quote-cta-cart {
  grid-column: 1 / -1;
  min-height: 40px;
  font-size: 0.86rem;
  font-weight: 700;
  order: 4;
}
.tt-qb-actions-v68 {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  align-items: stretch;
}
.tt-qb-confirm-btn {
  background: #8E2C4D;
  color: #FFFFFF;
  border: 1px solid #76203E;
}
.tt-qb-share-bar {
  display: flex;
  width: 100%;
}
.tt-qb-share-link-btn {
  width: 100%;
  min-height: 40px;
  border: 1.5px solid #7A1638;
  background: #FFF1F5;
  color: #7A1638;
  font-weight: 700;
}
.tt-qb-confirm-panel {
  background: #FFF9EB;
  border: 1.5px solid #E4C076;
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: #3E2C07;
  font-size: 0.86rem;
}
.tt-qb-confirm-panel[hidden] {
  display: none;
}
.tt-qb-confirm-panel-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
@media (max-width: 767px) {
  .tt-qb-pink-shell {
    padding: 10px;
    gap: 10px;
  }
  .tt-qb-pink-shell > * {
    width: 100%;
    max-width: 100%;
    margin: 0;
    box-sizing: border-box;
  }
  .tt-qb-form-v68 {
    grid-template-columns: 1fr;
  }
  .tt-qb-row1-t27,
  .tt-qb-row2-t27 {
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .tt-qb-pax-row {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .p4input .tt-qb-multi-wrap {
    margin: 0;
    padding: 10px;
    width: 100%;
    box-sizing: border-box;
  }
  .p4input .tt-qb-multi-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }
  .p4input label.tt-qb-multi-chip {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    min-height: 40px;
    padding: 8px 10px;
    box-sizing: border-box;
  }
  .p4input label.tt-qb-multi-chip input[type="checkbox"] {
    width: 18px;
    height: 18px;
    margin: 0;
    flex-shrink: 0;
  }
  .p4input label.tt-qb-multi-chip .tt-qb-multi-room-price {
    text-align: right;
    white-space: nowrap;
  }
  .p4input .tt-ctv-private-price,
  .p4input .tt-quote-public-summary {
    margin: 0;
    padding: 10px;
    width: 100%;
    box-sizing: border-box;
  }
  .tt-quote-cta-bar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }
  .tt-quote-cta-primary {
    grid-column: span 1;
    min-height: 44px;
  }
  .tt-quote-cta-secondary {
    grid-column: span 1;
    min-height: 38px;
  }
  .tt-qb-actions-v68 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
`;

function ensureQuoteModalV68Styles(doc = globalThis.document) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(QUOTE_MODAL_V68_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = QUOTE_MODAL_V68_STYLE_ID;
  st.textContent = QUOTE_MODAL_V68_CSS;
  doc.head.appendChild(st);
}

// Reference lazyVendor loaders directly in CtvTools so v6.4 contract assertions remain 100% intact
export const QUOTE_PDF_VENDOR_LOADERS = Object.freeze({
  loadModernScreenshot,
  loadPdfLib
});

export function normalizeHotelPromoTextNfc(raw) {
  return normalizeBookingTextNfc(raw)
    .replace(/đưọc/g, 'được')
    .replace(/Đưọc/g, 'Được');
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = normalizeHotelPromoTextNfc(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};
const money = (n) => Number.isSafeInteger(n) ? formatVndDot(n) : 'Liên hệ';
const normalizeMoneyDisplay = (raw) => normalizeHotelPromoTextNfc(raw).replace(/(\d)\s+đ(?=[\s/.,;:)\]-]|$)/giu, '$1đ');
const lineText = (x) => normalizeHotelPromoTextNfc(publicText(typeof x === 'string' ? x : x?.text));

const normFold = (s) => String(s ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐ]/g, 'D')
  .replace(/[\u2010-\u2015\u2212]/g, '-')
  .toUpperCase()
  .replace(/\s+/g, ' ')
  .trim();

const canonicalRoomKey = (name) => {
  if (typeof PricingMod.normalizeRoomKey === 'function') {
    return PricingMod.normalizeRoomKey(name);
  }
  return normFold(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
};

/**
 * Mục 6: Strictly returns 0 whenever `!fromIso || !toIso || b <= a` (NEVER coerces `to <= from` to 1 night!).
 */
export function calcNights(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.min(31, Math.max(1, Math.round((b - a) / 86400000)));
}

const stripLeadingBullets = (s) => String(s || '')
  .replace(/^(?:\s*(?:[\u2022\u25AA\u25AB\u25CF\u25E6\u25C6\u25C7\u25A0\u25A1\u2713\u2714\u27A4\u27A2\u25B8\u25BA*]+|[-–—]+)\s*)+/g, '')
  .trim();

export function formatHotelTitleOnce(hotelName, stars) {
  const name = normalizeHotelPromoTextNfc(hotelName || 'Khách sạn').trim();
  if (!stars) return name;
  if (/(?:\b[1-5]\s*(?:\*|sao|star)|\u2605)/i.test(name)) return name;
  return `${name} ${stars} sao`;
}

export function cleanRoomNameForQuote(rawRoom) {
  const s = normalizeHotelPromoTextNfc(rawRoom || '').trim();
  if (!s) return '';
  return s.replace(/\(([^()]*)\)/g, (_, inner) => {
    const areaMatch = String(inner).match(/(\d+(?:[.,]\d+)?(?:\s*[-–—]\s*\d+(?:[.,]\d+)?)?\s*(?:m²|m2|sqm))/i);
    if (areaMatch) {
      return `(${areaMatch[1].replace(/\bm2\b/i, 'm²').replace(/\s+/g, ' ').trim()})`;
    }
    if (/(?:\b\d+\s*(?:phòng|p\b|rms?|twn|dbl|king|twin|giường|căn)\b|\/)/i.test(inner)) {
      return '';
    }
    return `(${inner.trim()})`;
  }).replace(/\s{2,}/g, ' ').trim();
}

const scrubCustomerNetWord = (s) => {
  const t = String(s || '').trim();
  if (!t) return '';
  // Preserve public hospitality tax-inclusive suffix (e.g. "VND 2,650,000 Net/người lớn") with "Net" stripped cleanly
  const normalized = t
    .replace(/(\b(?:vnđ|vnd|đ))\s+nett?(?=\s*\/|\b)/giu, '$1')
    .replace(/(\d{1,3}(?:[.,]\d{3})+|\d{3,4}\s*k)\s*(vnđ|vnd|đ|d)?\s*nett?(?=\s*\/)/giu, (_, amt, cur) => `${amt}${cur ? ` ${cur}` : ''}`)
    .replace(/\s+\//g, '/')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (/(?:\bnett?\b|\bctv\b|giá\s*(?:vốn|nhập|ctv|đại\s*lý|ta|sỉ|gốc)|lãi\s*(?:ctv|dự\s*kiến)|nội\s*bộ|hoa\s*hồng|chứng\s*từ|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(normalized)) {
    return '';
  }
  return normalized;
};

function extractSingleProgramYear(title) {
  const years = [...String(title || '').matchAll(/\b(202[4-9])\b/g)].map((m) => Number(m[1]));
  if (!years.length) return null;
  const unique = [...new Set(years)];
  return unique.length === 1 ? unique[0] : null;
}

function lineConflictsWithProgramYear(line, targetYear) {
  if (!Number.isInteger(targetYear)) return false;
  const years = [...String(line || '').matchAll(/\b(202[4-9])\b/g)].map((m) => Number(m[1]));
  if (!years.length) return false;
  return !years.includes(targetYear);
}

function extractBenefitRequiredMinNights(line) {
  const s = String(line || '');
  const patterns = [
    /(?:từ|tối\s*thiểu|ít\s*nhất|lưu\s*trú\s*từ|đặt\s*từ|ở\s*từ|liên\s*tiếp\s*từ|min(?:imum)?(?:\s*stay)?)\s*0?(\d{1,2})\s*(?:đêm|nights?)\b/iu,
    /\b0?(\d{1,2})\s*(?:đêm|nights?)\s*(?:liên\s*tiếp\s*)?trở\s*lên\b/iu,
    /(?:đặt|ở|lưu\s*trú)\s+[^.;:\n]{0,48}?\btừ\s*0?(\d{1,2})\s*(?:đêm|nights?)\b/iu
  ];
  for (const rx of patterns) {
    const m = rx.exec(s);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 2 && n <= 31) return n;
    }
  }
  return 0;
}

const ROOM_TIER_RANKS = [
  { rank: 8, rx: /\b(?:VILLA|BIET\s*THU|RESIDENCE|PENTHOUSE|PRESIDENTIAL)\b/ },
  { rank: 7, rx: /\b(?:GRAND\s*SUITE|EXECUTIVE\s*SUITE|DUPLEX|OCEAN\s*SUITE|FAMILY\s*SUITE)\b/ },
  { rank: 6, rx: /\b(?:CORNER\s*SUITE)\b/ },
  { rank: 5, rx: /\b(?:JUNIOR\s*SUITE|SUITE)\b/ },
  { rank: 4, rx: /\b(?:CLUB|EXECUTIVE)\b/ },
  { rank: 3, rx: /\b(?:PREMIER\s*DELUXE|GRAND\s*DELUXE|PREMIER)\b/ },
  { rank: 2, rx: /\b(?:DELUXE)\b/ },
  { rank: 1, rx: /\b(?:SUPERIOR|STANDARD|CLASSIC)\b/ }
];

function getRoomTierRank(roomName) {
  const f = normFold(roomName);
  if (!f) return 0;
  for (const tier of ROOM_TIER_RANKS) {
    if (tier.rx.test(f)) return tier.rank;
  }
  return 0;
}

function matchesRoomTierRestriction(lineTextVal, roomName, req = null) {
  const cleanRoom = canonicalRoomKey(roomName);
  if (!cleanRoom) return true;
  const f = normFold(lineTextVal);
  const isVillaSelected = /\bVILLA\b/.test(cleanRoom);
  if (!isVillaSelected && /\b(?:RIENG\s+CHO\s+(?:HANG\s+)?VILLA|CHI\s+AP\s+DUNG\s+(?:CHO\s+)?VILLA)\b/.test(f)) {
    return false;
  }
  const selectedRank = getRoomTierRank(roomName);
  if (req && typeof req === 'object' && req.roomTier) {
    const reqRank = getRoomTierRank(req.roomTier);
    const mode = req.roomTierMode || 'from_tier_up';
    const isUpwardMode = mode === 'from_tier_up' || mode === 'at_least';
    const isExactMode = mode === 'exact_tier' || mode === 'exact';
    if (isUpwardMode && selectedRank > 0 && reqRank > 0) {
      if (selectedRank < reqRank) return false;
    } else if (isExactMode) {
      const reqKey = canonicalRoomKey(req.roomTier);
      if (reqKey && !cleanRoom.includes(reqKey) && !reqKey.includes(cleanRoom)) return false;
    }
  }
  // Universal upward/exact tier pattern: "từ hạng Corner Suite trở lên", "áp dụng từ Deluxe trở lên", "Corner Suite+", "Executive Suite+"
  const mFromTier = /(?:(?:AP\s*DUNG\s*)?TU\s*(?:HANG\s*)?(?:PHONG\s*)?|CHI\s*AP\s*DUNG\s*(?:CHO\s*)?(?:HANG\s*)?)(EXECUTIVE\s*SUITE|GRAND\s*SUITE|FAMILY\s*SUITE|OCEAN\s*SUITE|CORNER\s*SUITE|JUNIOR\s*SUITE|SUITE|CLUB|EXECUTIVE|PREMIER\s*DELUXE|DELUXE|VILLA)\s*(?:TRO\s*LEN|\+|AND\s*ABOVE|OR\s*HIGHER)?/.exec(f);
  if (mFromTier) {
    const reqTier = mFromTier[1];
    const isUpward = /(?:TRO\s*LEN|\+|AND\s*ABOVE|OR\s*HIGHER|TU\s*)/.test(mFromTier[0]);
    const reqRank = getRoomTierRank(reqTier);
    if (selectedRank > 0 && reqRank > 0) {
      if (isUpward ? selectedRank < reqRank : !cleanRoom.includes(reqTier)) {
        return false;
      }
    }
  }
  // Universal Lounge perk restriction when room is below Club/Executive/Suite tier
  if (/\b(?:[A-Z]+\s+)?LOUNGE\b/.test(f) && selectedRank > 0 && selectedRank < 4) {
    if (/\b(?:CLUB\s*LOUNGE|EXECUTIVE\s*LOUNGE|VIP\s*LOUNGE|PRIVATE\s*LOUNGE|QUYEN\s*LOI\s+[A-Z]+\s*LOUNGE)\b/.test(f)
      || /\b(?:CORNER\s*SUITE|SUITE|CLUB|EXECUTIVE|VILLA)\b/.test(f)) {
      return false;
    }
  }
  return true;
}

function resolveMappedUpgradeText(txt, roomName) {
  if (!roomName) return txt;
  const f = normFold(txt);
  if (!/\b(?:NANG\s*\d*\s*HANG|UPGRADE)\b/.test(f)) return txt;
  // Detect multi-pair mapping separated by ; or | e.g. "Nâng 1 hạng: Deluxe -> Deluxe Pool View; Ocean View -> Suite"
  const colonIdx = txt.indexOf(':');
  const body = colonIdx >= 0 ? txt.slice(colonIdx + 1) : txt;
  const prefix = colonIdx >= 0 ? txt.slice(0, colonIdx).trim() : 'Miễn phí nâng 1 hạng phòng';
  const pairs = body.split(/\s*[;|]\s*/).map((s) => s.trim()).filter((s) => /(?:->|→|=>|lên\s+)/iu.test(s));
  if (pairs.length < 2) return txt;
  const wantKey = canonicalRoomKey(roomName);
  const matchedPair = pairs.find((pair) => {
    const srcPart = pair.split(/(?:->|→|=>|\blên\b)/iu)[0] || '';
    const srcKey = canonicalRoomKey(srcPart);
    return srcKey && (wantKey === srcKey || wantKey.includes(srcKey) || srcKey.includes(wantKey));
  });
  if (matchedPair) return `${prefix}: ${matchedPair}`;
  return '';
}

/**
 * Filters benefit/promotion lines so any perk requiring more nights than `stayNights`
 * (e.g. "từ 03 đêm", "tối thiểu 3 đêm", "Đặt Deluxe từ 3 đêm liên tiếp: miễn phí nâng 1 hạng")
 * or restricted to a higher room tier (e.g. Corner Suite+ Club Lounge, Deluxe+ >=2N F&B 500k)
 * is excluded when ineligible, without ever cutting universal inclusions (like Buffet sáng).
 */
export function filterPromotionBenefitsByStay(lines = [], { stayNights = 0, roomName = '', onlyBenefitPerks = false } = {}) {
  const list = Array.isArray(lines) ? lines : [];
  if (!list.length) return [];
  const nights = Number(stayNights || 0);

  const out = [];
  for (const line of list) {
    const txt = normalizeHotelPromoTextNfc(line).trim();
    if (!txt) continue;
    if (nights > 0) {
      const isPerkLine = !onlyBenefitPerks
        || /(?:miễn\s*phí|tặng|nâng\s*\d*\s*hạng|upgrade|massage|spa|đưa\s*đón|voucher|credit|ưu\s*đãi|giảm\s*\d|trà\s*chiều|afternoon\s*tea|lounge|f\s*&\s*b)/iu.test(txt);
      if (isPerkLine) {
        const reqNights = extractBenefitRequiredMinNights(txt);
        if (reqNights > nights) continue;
      }
    }
    if (!matchesRoomTierRestriction(txt, roomName)) continue;
    const resolvedTxt = resolveMappedUpgradeText(txt, roomName);
    if (resolvedTxt) out.push(resolvedTxt);
  }
  return out;
}

function matchProgramTitleLoosely(a, b) {
  const fa = normFold(a);
  const fb = normFold(b);
  if (!fa || !fb) return false;
  if (fa === fb) return true;
  return fa.includes(fb) || fb.includes(fa);
}

/**
 * Mục 5 & Mục 17: Scopes policies, child surcharges, and inclusions strictly to the active program,
 * active program year (`2027` vs `2026`), and `stayNights` minimum-night eligibility.
 * Supports both legacy `(detail, 'Program Title')` and `(detail, { preferredProgramTitle, programId, programYear, stayNights, roomName })`.
 */
export function extractPoliciesForQuote(detail, opts = '') {
  const cfg = typeof opts === 'string'
    ? { preferredProgramTitle: opts }
    : (opts && typeof opts === 'object' ? opts : {});
  const preferredProgramTitle = String(cfg.preferredProgramTitle ?? cfg.programTitle ?? '').trim();
  const preferredProgramId = String(cfg.programId ?? '').trim();
  const stayNights = Number(
    cfg.stayNights ?? (cfg.fromDate && cfg.toDate ? calcNights(cfg.fromDate, cfg.toDate) : 0)
  ) || 0;
  const roomName = String(cfg.roomName ?? '').trim();

  const progs = Array.isArray(detail?.programs) ? detail.programs.filter(Boolean) : [];
  const prog = (preferredProgramId && progs.find((p) => String(p.id || '') === preferredProgramId))
    || (preferredProgramTitle && progs.find((p) => publicText(p.title) === preferredProgramTitle))
    || (preferredProgramTitle && progs.find((p) => matchProgramTitleLoosely(publicText(p.title), preferredProgramTitle)))
    || progs.find((p) => ((p.includes?.length || 0) + (p.surcharges?.length || 0) + (p.children?.length || 0) + (p.conditions?.length || 0) > 0))
    || progs[0]
    || null;

  const resolvedProgTitle = preferredProgramTitle || publicText(prog?.title) || '';
  const targetYear = Number.isInteger(cfg.programYear)
    ? cfg.programYear
    : extractSingleProgramYear(resolvedProgTitle);

  const blocks = detail?.sheetMirror?.mv === 2
    ? (Array.isArray(detail.sheetMirror.blocks) ? detail.sheetMirror.blocks : [])
    : (Array.isArray(detail?.sheetMirror) ? detail.sheetMirror : []);

  const hasProgramBanners = blocks.some((b) => b && b.type === 'program_banner' && String(b.text || '').trim());
  const isMultiProgramHotel = progs.length > 1;
  const progHasOwnPolicies = Boolean(
    prog && ((prog.includes?.length || 0) + (prog.children?.length || 0) + (prog.surcharges?.length || 0) + (prog.conditions?.length || 0) > 0)
  );

  const mirrorInc = [], mirrorChildSur = [], mirrorCond = [];
  if (blocks.length) {
    // Only scan unscoped mirror blocks if single-program hotel OR blocks have program_banner markers matching resolvedProgTitle
    const allowUnscopedMirror = !isMultiProgramHotel || !progHasOwnPolicies;
    let curBucket = '';
    let bannerMatched = !hasProgramBanners && allowUnscopedMirror;

    if (hasProgramBanners && !resolvedProgTitle) {
      bannerMatched = true;
    }

    for (const blk of blocks) {
      if (!blk) continue;
      if (blk.type === 'program_banner') {
        curBucket = '';
        bannerMatched = resolvedProgTitle
          ? matchProgramTitleLoosely(blk.text || '', resolvedProgTitle)
          : true;
        continue;
      }
      if (!bannerMatched) continue;
      if (blk.type === 'section_header') {
        const h = normFold(blk.text || '');
        if (/\b(?:GIA BAO GOM|GIA PHONG BAO GOM|QUYEN LOI BAO GOM|QUYEN LOI|UU DAI|INCLUSIONS)\b/.test(h)) curBucket = 'inc';
        else if (/\b(?:CHINH SACH TRE EM|TRE EM|PHU THU|GIUONG PHU|EXTRA BED|TIEC TOI|GALA|BUA AN BAT BUOC|BUA TOI|BUA AN)\b/.test(h)) curBucket = 'child';
        else if (/\b(?:DIEU KIEN|DIEU KHOAN|NHAN PHONG|TRA PHONG|THONG TIN LUU TRU|HUY PHONG|LUU Y)\b/.test(h)) curBucket = 'cond';
        else curBucket = '';
      } else if (blk.type === 'text_block' && curBucket && Array.isArray(blk.lines)) {
        const target = curBucket === 'inc' ? mirrorInc : (curBucket === 'child' ? mirrorChildSur : mirrorCond);
        for (const ln of blk.lines) {
          const parts = String(ln?.t || '').split(/\r?\n/);
          for (const raw of parts) {
            const cleaned = stripLeadingBullets(scrubCustomerNetWord(raw));
            if (cleaned && !lineConflictsWithProgramYear(cleaned, targetYear)) {
              target.push(cleaned);
            }
          }
        }
      }
    }
  }

  const cleanProgItems = (arr, checkStructReq = false) => {
    const out = [];
    const activeProgId = String(preferredProgramId || prog?.id || '').trim();
    const roomKey = canonicalRoomKey(roomName);
    const roomRank = getRoomTierRank(roomName);
    for (const item of (Array.isArray(arr) ? arr : [])) {
      const req = (item && typeof item === 'object' && item.requirement && typeof item.requirement === 'object')
        ? item.requirement
        : null;
      if (checkStructReq && req) {
        if (req.programId && activeProgId && String(req.programId) !== activeProgId) continue;
        if (stayNights > 0 && Number(req.minNights || 0) > stayNights) continue;
        if (stayNights > 0 && Number(req.maxNights || 0) > 0 && stayNights > Number(req.maxNights)) continue;
        if (roomName && Array.isArray(req.roomTypeIds) && req.roomTypeIds.length) {
          const hitRoom = req.roomTypeIds.some((rt) => {
            const k = canonicalRoomKey(rt);
            return k && (roomKey === k || roomKey.includes(k) || k.includes(roomKey));
          });
          if (!hitRoom) continue;
        }
        if (roomName && req.roomTypeId) {
          const k = canonicalRoomKey(req.roomTypeId);
          if (k && roomKey !== k && !roomKey.includes(k) && !k.includes(roomKey)) continue;
        }
        if (roomName && req.minRoomTier) {
          const reqRank = getRoomTierRank(req.minRoomTier);
          if (roomRank > 0 && reqRank > 0 && roomRank < reqRank) continue;
        }
        if (roomName && req.roomTier) {
          const reqRank = getRoomTierRank(req.roomTier);
          const isUpwardReqMode = req.roomTierMode === 'from_tier_up' || req.roomTierMode === 'at_least';
          if (isUpwardReqMode && roomRank > 0 && reqRank > 0) {
            if (roomRank < reqRank) continue;
          } else if (!matchProgramTitleLoosely(roomName, req.roomTier)) {
            continue;
          }
        }
        if (roomName && req.upgradeMap && typeof req.upgradeMap === 'object') {
          const mapEntries = Object.entries(req.upgradeMap);
          const hitEntry = mapEntries.find(([src]) => {
            const sk = canonicalRoomKey(src);
            return sk && (roomKey === sk || roomKey.includes(sk) || sk.includes(roomKey));
          });
          if (hitEntry && hitEntry[1]) {
            const nextTier = normalizeHotelPromoTextNfc(String(hitEntry[1]).trim());
            const baseLabel = stripLeadingBullets(scrubCustomerNetWord(lineText(item))) || 'Miễn phí nâng 1 hạng phòng';
            const mappedLine = baseLabel.toLowerCase().includes(nextTier.toLowerCase())
              ? baseLabel
              : `${baseLabel}: ${cleanRoomNameForQuote(roomName) || roomName} → ${nextTier}`;
            if (!lineConflictsWithProgramYear(mappedLine, targetYear)) out.push(mappedLine);
            continue;
          } else if (mapEntries.length > 0) {
            continue;
          }
        }
      }
      const raw = lineText(item);
      for (const piece of String(raw || '').split(/\r?\n/)) {
        const cleaned = stripLeadingBullets(scrubCustomerNetWord(piece));
        if (cleaned && !lineConflictsWithProgramYear(cleaned, targetYear)) {
          out.push(cleaned);
        }
      }
    }
    return out;
  };

  const progInc = cleanProgItems(prog?.includes, true);
  const progChildSur = [
    ...cleanProgItems(prog?.children, false),
    ...cleanProgItems(prog?.surcharges, false)
  ];
  const progCond = cleanProgItems(prog?.conditions, true);

  // When a specific program in a multi-program hotel has its own scoped policy fields, prefer them unless mirror had a matching program_banner
  const useProgFirst = isMultiProgramHotel && progHasOwnPolicies && !hasProgramBanners;

  const rawIncludes = (useProgFirst || !mirrorInc.length) ? progInc : mirrorInc;
  const rawChildSur = (useProgFirst || !mirrorChildSur.length) ? progChildSur : mirrorChildSur;
  const rawCond = (useProgFirst || !mirrorCond.length) ? progCond : mirrorCond;

  const filteredIncludes = filterPromotionBenefitsByStay(rawIncludes, { stayNights, roomName, onlyBenefitPerks: false });
  const filteredCond = filterPromotionBenefitsByStay(rawCond, { stayNights, roomName, onlyBenefitPerks: true });

  const dedupe = (arr, limit) => {
    const out = [];
    const seen = new Set();
    for (const s of arr) {
      const k = s.toLowerCase();
      if (!s || seen.has(k)) continue;
      seen.add(k);
      out.push(s);
      if (out.length >= limit) break;
    }
    while (out.length && out[out.length - 1].endsWith(':')) out.pop();
    return out;
  };

  return {
    programId: prog?.id || '',
    programTitle: normalizeHotelPromoTextNfc(publicText(prog?.title) || resolvedProgTitle),
    programYear: targetYear,
    includes: dedupe(filteredIncludes, 8),
    childrenAndSurcharges: dedupe(rawChildSur, 18),
    conditions: dedupe(filteredCond, 6)
  };
}

function parseIsoDateUtc(isoStr) {
  if (typeof isoStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) return null;
  const t = Date.parse(`${isoStr}T00:00:00Z`);
  return Number.isFinite(t) ? t : null;
}

function listStayNightIsos(fromIso, toIso) {
  const n = calcNights(fromIso, toIso);
  if (n <= 0) return [];
  const start = parseIsoDateUtc(fromIso);
  if (start === null) return [];
  return Array.from({ length: n }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}

function extractBlackoutWindowsFromText(text, defaultYear = null) {
  const out = [];
  const raw = String(text || '').replace(/[\u2010-\u2015\u2212]/g, '-');
  const rx = /không\s+áp\s+dụng[^.\n;]{0,60}?(\d{1,2})[/.](\d{1,2})(?:[/.](20\d{2}|\d{2}))?\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})(?:[/.](20\d{2}|\d{2}))?/giu;
  let m;
  while ((m = rx.exec(raw))) {
    let y2 = m[6] ? Number(m[6]) : defaultYear;
    if (y2 && y2 < 100) y2 += 2000;
    if (!y2) continue;
    let y1 = m[3] ? Number(m[3]) : y2;
    if (y1 < 100) y1 += 2000;
    const d1 = String(m[1]).padStart(2, '0'), mo1 = String(m[2]).padStart(2, '0');
    const d2 = String(m[4]).padStart(2, '0'), mo2 = String(m[5]).padStart(2, '0');
    if (!m[3] && Number(mo1) > Number(mo2)) y1 = y2 - 1;
    const from = `${y1}-${mo1}-${d1}`;
    const to = `${y2}-${mo2}-${d2}`;
    if (from <= to) out.push({ from, to });
  }
  return out;
}

export function detectBlackoutNightsForRoomOption(ro, fromDate, toDate, stayEval = null) {
  if (Array.isArray(stayEval?.blackoutNights) && stayEval.blackoutNights.length > 0) {
    return stayEval.blackoutNights;
  }
  if (Array.isArray(stayEval?.blackoutDates) && stayEval.blackoutDates.length > 0) {
    return stayEval.blackoutDates;
  }
  if (stayEval?.status === 'BLACKOUT_DATES') {
    return stayEval.missingDates || listStayNightIsos(fromDate, toDate);
  }

  const nights = listStayNightIsos(fromDate, toDate);
  if (!nights.length) return [];

  // Nights already matched cleanly by an active rate column (e.g. sibling GIÁ LỄ/TẾT when GIÁ HỢP ĐỒNG says "trừ ngày lễ")
  // MUST NOT be falsely flagged as blackout by another column's exclusion.
  const matchedNightSet = new Set(
    (Array.isArray(stayEval?.nights) ? stayEval.nights : [])
      .filter((n) => n && n.matched === true && n.date)
      .map((n) => n.date)
  );
  const matchedHolidayNightSet = new Set(
    (Array.isArray(stayEval?.nights) ? stayEval.nights : [])
      .filter((n) => n && n.matched === true && n.date && /\b(?:CAC\s*NGAY\s*LE|NGAY\s*LE|LE[\s/&-]*TET|GIA\s*LE|HOLIDAYS?|FESTIVE)\b/.test(normFold(n.colLabel || '')))
      .map((n) => n.date)
  );

  const colBlackoutSpans = [];
  for (const r of (ro?.rates || [])) {
    for (const bo of (r?.period?.blackouts || [])) {
      if (bo?.from && bo?.to) colBlackoutSpans.push({ from: bo.from, to: bo.to });
    }
    if (r?.colLabel) {
      colBlackoutSpans.push(...extractBlackoutWindowsFromText(r.colLabel, 2027));
    }
  }
  const progText = [
    ro?.program,
    ...(ro?.prog?.conditions || []).map(lineText),
    ...(ro?.prog?.notes || []).map(lineText)
  ].filter(Boolean).join('\n');
  const progBlackoutSpans = extractBlackoutWindowsFromText(progText, 2027);

  if (!colBlackoutSpans.length && !progBlackoutSpans.length) return [];
  return nights.filter((d) => {
    const hitProg = progBlackoutSpans.some((sp) => d >= sp.from && d <= sp.to);
    if (hitProg && !matchedHolidayNightSet.has(d)) return true;
    if (matchedNightSet.has(d)) return false;
    return colBlackoutSpans.some((sp) => d >= sp.from && d <= sp.to);
  });
}

/**
 * Mục 15 (Sheraton Grand Đà Nẵng) & Mục 7 (Bliss Blackout Protection):
 * Auto-rebinds `currentIdx` to the active program's matching canonical room when the current program
 * is expired or out-of-season (`NO_RATE_FOR_DATES` / `EXPIRED_PROGRAM`), while NEVER rebinding away from a BLACKOUT!
 */
export function findAutoRebindRoomIndex(roomOptions = [], currentIdx = 0, evalFn, {
  fromDate = '',
  toDate = '',
  programFilter = 'ALL'
} = {}) {
  const list = Array.isArray(roomOptions) ? roomOptions : [];
  if (!list.length || typeof evalFn !== 'function') return currentIdx;
  const curRo = list[currentIdx];
  if (!curRo) return 0;

  const curEval = evalFn(curRo);
  if (curEval?.status === 'EXACT') return currentIdx;

  // CRITICAL: Do NOT silently rebind away from a blackout date (Mục 7 Bliss Hội An Winter Promotion)!
  const blackoutHits = detectBlackoutNightsForRoomOption(curRo, fromDate, toDate, curEval);
  if (curEval?.status === 'BLACKOUT_DATES' || blackoutHits.length > 0) {
    return currentIdx;
  }

  if (curEval?.status !== 'NO_RATE_FOR_DATES' && curEval?.status !== 'EXPIRED_PROGRAM') {
    return currentIdx;
  }

  const targetRoomKey = canonicalRoomKey(curRo.room);
  const stripBedTokens = (raw) => canonicalRoomKey(raw)
    .replace(/\b(?:double|twin|king|queen|dbl|twn|or|room|phong|bedroom|bed)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const targetBaseKey = stripBedTokens(curRo.room);

  // Tier 1: Exact canonicalRoomKey match
  let bestIdx = -1;
  if (targetRoomKey) {
    for (let i = 0; i < list.length; i++) {
      if (i === currentIdx) continue;
      const cand = list[i];
      if (!cand) continue;
      if (programFilter !== 'ALL' && cand.program !== programFilter) continue;
      if (canonicalRoomKey(cand.room) !== targetRoomKey) continue;
      const candEval = evalFn(cand);
      if (candEval?.status === 'EXACT') {
        bestIdx = i;
        if (!cand.expired) break;
      }
    }
  }
  if (bestIdx >= 0) return bestIdx;

  // Tier 2: Normalized base room family match (e.g. "Superior Double/ Twin" -> "Superior Double or Twin", "Superior Double" -> "Superior")
  if (targetBaseKey) {
    for (let i = 0; i < list.length; i++) {
      if (i === currentIdx) continue;
      const cand = list[i];
      if (!cand) continue;
      if (programFilter !== 'ALL' && cand.program !== programFilter) continue;
      const candBase = stripBedTokens(cand.room);
      if (!candBase || (candBase !== targetBaseKey && !candBase.includes(targetBaseKey) && !targetBaseKey.includes(candBase))) continue;
      const candEval = evalFn(cand);
      if (candEval?.status === 'EXACT') {
        bestIdx = i;
        if (!cand.expired) break;
      }
    }
  }
  if (bestIdx >= 0) return bestIdx;

  // Tier 3: Fallback to first valid EXACT option (non-blackout program switch across years, e.g. 2026 -> 2027)
  for (let i = 0; i < list.length; i++) {
    if (i === currentIdx) continue;
    const cand = list[i];
    if (!cand) continue;
    if (programFilter !== 'ALL' && cand.program !== programFilter) continue;
    const candEval = evalFn(cand);
    if (candEval?.status === 'EXACT') {
      bestIdx = i;
      if (!cand.expired) break;
    }
  }

  return bestIdx >= 0 ? bestIdx : currentIdx;
}

// View-layer runtime fallback for dd.mm.yy multi-line & conditional <5 rooms / lead-days columns
// when PricingEngine hasn't resolved them yet (safe no-op once PricingEngine resolves EXACT/BLACKOUT_DATES).
function parseDotTwoDigitPeriods(colLabel) {
  const periods = [];
  const clean = String(colLabel || '').replace(/[\u2010-\u2015\u2212]/g, '-');
  const rx = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})\s*-\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/g;
  let m;
  while ((m = rx.exec(clean))) {
    let y1 = Number(m[3]), y2 = Number(m[6]);
    if (y1 < 100) y1 += 2000;
    if (y2 < 100) y2 += 2000;
    const from = `${y1}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    const to = `${y2}-${String(m[5]).padStart(2, '0')}-${String(m[4]).padStart(2, '0')}`;
    if (from <= to) periods.push({ from, to, conflict: false });
  }
  return periods;
}

function parseColumnConditionFallback(colLabel) {
  const f = normFold(colLabel);
  if (!f) return null;
  let minRooms = null, maxRooms = null, minLeadDays = null, maxLeadDays = null;
  const mUnderRooms = /(?:DUOI|<)\s*(\d{1,2})\s*PHONG/.exec(f);
  if (mUnderRooms) maxRooms = Number(mUnderRooms[1]) - 1;
  const mFromRooms = /(?:TU|>=)\s*(\d{1,2})\s*PHONG/.exec(f);
  if (mFromRooms) minRooms = Number(mFromRooms[1]);
  const mLeadRange = /(?:DAT\s*)?(\d{1,2})\s*-\s*(\d{1,3})\s*NGAY\s*TRUOC/.exec(f);
  if (mLeadRange) {
    minLeadDays = Number(mLeadRange[1]);
    maxLeadDays = Number(mLeadRange[2]);
  }
  const mLeadMin = /(?:DAT\s*TRUOC\s*(?:IT\s*NHAT\s*)?|IT\s*NHAT\s*|DAT\s*SOM\s*(?:DAT\s*TRUOC\s*)?)(\d{1,3})\s*NGAY/.exec(f);
  if (mLeadMin && minLeadDays === null) minLeadDays = Number(mLeadMin[1]);
  if (minRooms === null && maxRooms === null && minLeadDays === null && maxLeadDays === null) return null;
  const isOr = /\bHOAC\b/.test(f) && minRooms !== null && minLeadDays !== null;
  return { minRooms, maxRooms, minLeadDays, maxLeadDays, mode: isOr ? 'OR' : 'AND' };
}

function matchesColumnCondition(cond, { rooms = 1, leadDays = 0 } = {}) {
  if (!cond) return true;
  if (cond.mode === 'OR') {
    const roomOk = cond.minRooms !== null && rooms >= cond.minRooms;
    const leadOk = cond.minLeadDays !== null && leadDays >= cond.minLeadDays;
    return roomOk || leadOk;
  }
  if (cond.minRooms !== null && rooms < cond.minRooms) return false;
  if (cond.maxRooms !== null && rooms > cond.maxRooms) return false;
  if (cond.minLeadDays !== null && leadDays < cond.minLeadDays) return false;
  if (cond.maxLeadDays !== null && leadDays > cond.maxLeadDays) return false;
  return true;
}

function evaluateStayLegacyV6(ro, fromDate, toDate, {
  detail = null,
  stayPeriod = '',
  rooms = 1,
  adults = 2,
  children = 0,
  bookingDateIso = ''
} = {}) {
  const nightsCount = calcNights(fromDate, toDate);
  if (nightsCount <= 0) {
    return {
      status: 'INVALID_DATES',
      code: 'INVALID_DATE_RANGE',
      nights: [],
      matchedCount: 0,
      totalNights: 0,
      missingDates: [],
      conflictDates: [],
      blackoutNights: [],
      baseTotalPerRoom: null,
      minNightRate: 0,
      maxNightRate: 0,
      isUniformRate: false,
      segments: [],
      needsSalesAllotmentCheck: false
    };
  }

  const baseOpts = {
    detail: detail || null,
    program: ro.prog || null,
    roomRow: ro.row || null,
    roomName: ro.room || '',
    programTitle: ro.program,
    programKind: ro.programKind,
    expired: ro.expired,
    stayPeriod,
    isVilla: ro.isVilla,
    rooms,
    adults,
    children,
    bookingDateIso,
    market: ro.market || '',
    marketCode: ro.marketCode || ''
  };

  let res = resolveRoomRatesForStay(ro.rates, fromDate, toDate, baseOpts);
  if (res.status === 'STOP_SALE' || res.stopSaleBlocked) {
    return res;
  }

  // Check semantic blackout protection if PricingEngine has not flagged BLACKOUT_DATES yet
  const blackoutHits = detectBlackoutNightsForRoomOption(ro, fromDate, toDate, res);
  if (blackoutHits.length > 0 && res.status !== 'BLACKOUT_DATES') {
    return {
      ...res,
      status: 'BLACKOUT_DATES',
      blackoutNights: blackoutHits,
      baseTotalPerRoom: 0
    };
  }

  // Fallback for dd.mm.yy or conditional columns (<5 rooms vs >=5 rooms / lead days)
  if (res.status === 'NO_RATE_FOR_DATES' || res.status === 'CONFLICT') {
    const checkInMs = parseIsoDateUtc(fromDate);
    const bookMs = parseIsoDateUtc(bookingDateIso);
    const leadDays = (checkInMs !== null && bookMs !== null)
      ? Math.max(0, Math.round((checkInMs - bookMs) / 86400000))
      : 0;

    let enrichedRates = (ro.rates || []).map((r) => {
      if (!r) return r;
      const hasPeriods = Array.isArray(r.period?.periods) && r.period.periods.length > 0;
      if (hasPeriods) return r;
      const dotPeriods = parseDotTwoDigitPeriods(r.colLabel);
      if (!dotPeriods.length) return r;
      return {
        ...r,
        period: { ...(r.period || { blackouts: [], days: '', weekdayCodes: [] }), periods: dotPeriods }
      };
    });

    const anyConditional = enrichedRates.some((r) => parseColumnConditionFallback(r?.colLabel));
    if (anyConditional) {
      const condMatched = enrichedRates.filter((r) => {
        if (!r || !Number.isSafeInteger(r.amount) || r.amount < 250000) return false;
        const c = parseColumnConditionFallback(r.colLabel);
        return matchesColumnCondition(c, { rooms, leadDays });
      });
      if (condMatched.length > 0) {
        const tryCond = resolveRoomRatesForStay(condMatched, fromDate, toDate, baseOpts);
        if (tryCond.status === 'EXACT') return tryCond;
      }
      // HAIAN Suite "Không áp dụng" fallback: fall back to standard (<5 rooms) column when promo column has no numeric rate
      const standardCols = enrichedRates.filter((r) => {
        const c = parseColumnConditionFallback(r?.colLabel);
        return !c || (c.maxRooms !== null && c.minRooms === null);
      });
      if (standardCols.length > 0) {
        const tryStd = resolveRoomRatesForStay(standardCols, fromDate, toDate, baseOpts);
        if (tryStd.status === 'EXACT') return tryStd;
      }
    } else if (enrichedRates !== ro.rates) {
      const tryEnriched = resolveRoomRatesForStay(enrichedRates, fromDate, toDate, baseOpts);
      if (tryEnriched.status === 'EXACT') return tryEnriched;
    }
  }

  return res;
}

function evaluateStayWithViewFallback(ro, fromDate, toDate, {
  hotel = null,
  detail = null,
  stayPeriod = '',
  rooms = 1,
  adults = 2,
  children = 0,
  bookingDateIso = ''
} = {}) {
  const adapterOut = evaluateStayQuoteViaAdapter({
    hotel: hotel || detail || null,
    program: ro?.prog || null,
    roomOption: ro || null,
    roomRow: ro?.row || null,
    roomName: ro?.room || '',
    fromDate,
    toDate,
    rooms,
    adults,
    children,
    bookingDateIso,
    stayPeriod,
    detail,
    legacyEvaluator: () => evaluateStayLegacyV6(ro, fromDate, toDate, {
      detail,
      stayPeriod,
      rooms,
      adults,
      children,
      bookingDateIso
    })
  });
  const baseRes = adapterOut?.result && typeof adapterOut.result === 'object'
    ? { ...adapterOut.result }
    : {};
  baseRes.pricingMode = adapterOut?.mode || STAY_PRICING_MODE.LEGACY_V6;
  baseRes.adapterVer = adapterOut?.adapterVer || '';
  if (adapterOut?.blocked) {
    baseRes.blocked = true;
    baseRes.blockQuoteActions = true;
    if (!baseRes.blockCode && adapterOut.blockCode) baseRes.blockCode = adapterOut.blockCode;
    if (!baseRes.unconfirmedReason && adapterOut.blockReason) baseRes.unconfirmedReason = adapterOut.blockReason;
  }
  return baseRes;
}

/**
 * Resolves the default room index from real hotel room options:
 * - Prefers exact match (with valid EXACT rate first) when preferredRoomName actually exists in roomOptions
 * - Otherwise picks the first room option with a valid EXACT rate, falling back to index 0 (never fabricating 'Deluxe').
 */
export function resolveDefaultStayRoomIndex(roomOptions = [], evalFn = null, preferredRoomName = '') {
  const list = Array.isArray(roomOptions) ? roomOptions : [];
  if (!list.length) return 0;
  const safeEval = typeof evalFn === 'function' ? evalFn : () => ({ status: 'NO_RATE_FOR_DATES' });
  const pref = String(preferredRoomName || '').trim();
  if (pref) {
    const wantKey = canonicalRoomKey(pref);
    const exactPriced = list.findIndex(
      (r) => r && (r.room === pref || canonicalRoomKey(r.room) === wantKey) && safeEval(r)?.status === 'EXACT'
    );
    if (exactPriced >= 0) return exactPriced;
    const exactNamed = list.findIndex(
      (r) => r && (r.room === pref || canonicalRoomKey(r.room) === wantKey)
    );
    if (exactNamed >= 0) return exactNamed;
  }
  const firstPriced = list.findIndex((r) => r && safeEval(r)?.status === 'EXACT');
  return firstPriced >= 0 ? firstPriced : 0;
}

function checkOccupancyCompatibility({ row, roomName, program, rooms = 1, adults = 2, children = 0, childAges = [] } = {}) {
  if (typeof PricingMod.evaluateOccupancyForStay === 'function') {
    try {
      const out = PricingMod.evaluateOccupancyForStay({ roomRow: row, roomName, program, rooms, adults, children, rawChildAges: childAges });
      if (out && out.ok === false) {
        return {
          exceeded: true,
          code: out.code || 'CAPACITY_EXCEEDED',
          message: out.message || 'Số lượng khách vượt định mức sức chứa của hạng phòng — vui lòng tăng số phòng, đổi hạng phù hợp hoặc liên hệ Sales kiểm tra.'
        };
      }
      if (out && out.ok === true) {
        return {
          exceeded: false,
          status: out.status || 'OK',
          requiresChildAgeCheck: Boolean(out.requiresChildAgeCheck),
          message: out.message || ''
        };
      }
    } catch (_) {}
  }

  if (!row || !row.occupancy) return { exceeded: false, message: '' };
  const safeRooms = Math.max(1, Number(rooms) || 1);
  const safeAdults = Math.max(1, Number(adults) || 1);
  const safeKids = Math.max(0, Number(children) || 0);

  if (typeof row.occupancy === 'object' && row.occupancy !== null) {
    const maxA = Number(row.occupancy.maxAdults || 0);
    const maxC = row.occupancy.maxChildren !== undefined ? Number(row.occupancy.maxChildren) : 2;
    if (maxA > 0 && (safeAdults > maxA * safeRooms || safeKids > maxC * safeRooms)) {
      return {
        exceeded: true,
        message: `Số lượng khách (${safeAdults} người lớn${safeKids ? `, ${safeKids} trẻ em` : ''}) vượt định mức sức chứa (${maxA} người lớn/phòng) — vui lòng tăng số phòng, đổi hạng phù hợp hoặc liên hệ Sales kiểm tra.`
      };
    }
    return { exceeded: false, message: '' };
  }

  const raw = String(row.occupancy || '').trim();
  if (!raw) return { exceeded: false, message: '' };
  const mRange = /(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*(?:nl|người\s*lớn|khách|adult|pax|a\b)/iu.exec(raw);
  const mAdult = mRange ? null : /(\d{1,2})\s*(?:nl|người\s*lớn|adult|a\b)/iu.exec(raw);
  const mChild = /(\d{1,2})\s*(?:te|trẻ(?:\s*em)?|child|c\b)/iu.exec(raw);
  const maxAdults = mRange ? Number(mRange[2]) : (mAdult ? Number(mAdult[1]) : 0);
  const maxKids = mChild ? Number(mChild[1]) : null;

  if (maxAdults > 0 && safeAdults > maxAdults * safeRooms) {
    return {
      exceeded: true,
      message: `Số lượng khách (${safeAdults} người lớn) vượt định mức sức chứa (${maxAdults} người lớn/phòng) — vui lòng tăng số phòng, đổi hạng phù hợp hoặc liên hệ Sales kiểm tra.`
    };
  }
  if (maxKids !== null && safeKids > maxKids * safeRooms) {
    return {
      exceeded: true,
      message: `Số lượng trẻ em (${safeKids} trẻ) vượt định mức tối đa của hạng phòng (${maxKids} trẻ/phòng) — vui lòng liên hệ Sales kiểm tra.`
    };
  }
  return { exceeded: false, message: '' };
}

function resolveProgramAndRowMeta(detail, programTitle = '', roomName = '') {
  const progs = Array.isArray(detail?.programs) ? detail.programs : [];
  const prog = (programTitle && progs.find((p) => p && publicText(p.title) === programTitle))
    || (programTitle && progs.find((p) => p && matchProgramTitleLoosely(publicText(p.title), programTitle)))
    || progs.find((p) => p && p.expired !== true && !isNonRoomProgram(p))
    || progs[0]
    || null;
  let row = null;
  if (prog && roomName) {
    const wantKey = canonicalRoomKey(roomName);
    for (const tbl of (prog.prices || [])) {
      const hit = (tbl?.rows || []).find((r) => r && (publicText(r.room) === roomName || canonicalRoomKey(r.room) === wantKey));
      if (hit) { row = hit; break; }
    }
  }
  return {
    prog,
    row,
    structuredChildBands: row?.childFee?.bands ?? row?.childRules ?? prog?.childFee?.bands ?? prog?.childRules ?? null,
    defaultChildUnit: row?.childFee?.unit ?? prog?.childFee?.unit ?? 'VND/child/night',
    programKind: prog?.kind || '',
    expired: prog?.expired === true
  };
}

function formatGuestSummaryLine(vm) {
  let kidPart = '';
  if (vm.declaredChildren > 0) {
    if (vm.childAges.length === vm.declaredChildren && vm.childAges.length > 0) {
      kidPart = ` · ${vm.declaredChildren} trẻ em (tuổi: ${vm.childAges.join(', ')})`;
    } else if (vm.childAges.length > 0) {
      kidPart = ` · ${vm.declaredChildren} trẻ em (đã nhập tuổi: ${vm.childAges.join(', ')}, chưa đủ tuổi các bé)`;
    } else {
      kidPart = ` · ${vm.declaredChildren} trẻ em (chưa nhập tuổi)`;
    }
  }
  return `${vm.rooms} ${vm.unitNoun} · ${vm.adults} người lớn${kidPart}`;
}

function formatCompactSegmentRange(fromIso, toIso) {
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

function sanitizeSegmentRangeDisplay(raw) {
  return String(raw || '')
    .replace(/\s*\(\s*\d+\s*đêm(?:\s*[·•|-][^)]*)?\)/giu, '')
    .replace(/\s*[·•]\s*[^·•]+$/u, '')
    .trim();
}

export function normalizeClientNightBreakdown(nightBreakdown) {
  const rawList = Array.isArray(nightBreakdown) ? nightBreakdown : [];
  if (!rawList.length) {
    return { isMultiRate: false, isUniform: true, uniformRate: 0, segments: null };
  }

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
      const rawRangeDisplay = String(seg.rangeDisplay || '').trim();
      return { from, to, nights, sellingPerNight: unitRate, rawRangeDisplay };
    })
    .filter(Boolean);

  if (!parsed.length) {
    return { isMultiRate: false, isUniform: true, uniformRate: 0, segments: null };
  }

  // Merge adjacent nights sharing the exact same selling price (ignoring program/season labels)
  const merged = [];
  for (const seg of parsed) {
    const prev = merged[merged.length - 1];
    const prevToMs = prev ? parseIsoDateUtc(prev.to) : null;
    const curFromMs = parseIsoDateUtc(seg.from);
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

  const distinctRates = new Set(merged.map((s) => s.sellingPerNight));
  if (distinctRates.size <= 1) {
    return {
      isMultiRate: false,
      isUniform: true,
      uniformRate: merged[0]?.sellingPerNight || 0,
      segments: null
    };
  }

  const cleanSegments = merged.map((seg) => ({
    from: seg.from,
    to: seg.to,
    nights: seg.nights,
    sellingPerNight: seg.sellingPerNight,
    rangeDisplay: seg.from
      ? formatCompactSegmentRange(seg.from, seg.to)
      : sanitizeSegmentRangeDisplay(seg.rawRangeDisplay)
  }));

  return {
    isMultiRate: true,
    isUniform: false,
    uniformRate: 0,
    segments: cleanSegments
  };
}

function formatMergedNightBreakdownLine(seg, unit) {
  const dateStr = seg.rangeDisplay || formatCompactSegmentRange(seg.from, seg.to);
  const rateStr = `${money(seg.sellingPerNight)}/${unit}`;
  if (Number(seg.nights) > 1) {
    return `- ${dateStr} (${seg.nights} đêm): ${rateStr}`;
  }
  return `- ${dateStr}: ${rateStr}`;
}

function formatUniformRoomTotalLine({ unitRate, rooms, nights, total, unit, unitNoun, provisional = false, hasCustomTotal = false }) {
  if (provisional) {
    return `Tạm tính tiền phòng: ${money(total)}`;
  }
  if (
    Number.isSafeInteger(unitRate)
    && unitRate > 0
    && rooms > 0
    && nights > 0
    && unitRate * rooms * nights === total
  ) {
    return `Tiền phòng: ${money(unitRate)}/${unit} × ${rooms} ${unitNoun} × ${nights} đêm = ${money(total)}`;
  }
  if (hasCustomTotal && nights > 0) {
    return `Tiền phòng (${nights} đêm): ${money(total)}`;
  }
  return `Tiền phòng: ${money(total)}`;
}

function buildNormalizedPublicPricingLines(vm) {
  const rawLines = Array.isArray(vm?.pricingLines) ? vm.pricingLines.map(normalizeMoneyDisplay) : [];
  if (!vm?.showRoomTotal) {
    const out = [...rawLines];
    if (vm?.rateStatus === 'NO_RATE_FOR_DATES' || vm?.rateStatus === 'PARTIAL') {
      if (!out.some((l) => l.includes('Liên hệ kiểm quỹ & xác nhận theo giai đoạn chọn'))) {
        out.push('Liên hệ kiểm quỹ & xác nhận theo giai đoạn chọn');
      }
    }
    return out;
  }

  const isCustom = Boolean(
    vm.hasCustomTotal
    || (vm.roomPerNight === 0 && rawLines.some((ln) => /^Tiền phòng\s*\(\d+\s*đêm\):/i.test(ln)))
  );
  const nb = isCustom ? { isMultiRate: false, isUniform: true, uniformRate: 0, segments: null } : normalizeClientNightBreakdown(vm.nightBreakdown);
  const isProvisional = vm.provisionalRoomLabel === 'Tạm tính tiền phòng'
    || rawLines.some((ln) => /^Tạm tính tiền phòng:/i.test(ln));
  const roomOnlyVal = isCustom
    ? (Number.isSafeInteger(vm.roomTotal) && vm.roomTotal > 0
      ? vm.roomTotal
      : (Number.isSafeInteger(vm.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0 ? vm.baseRoomOnlyTotal : 0))
    : (Number.isSafeInteger(vm.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0
      ? vm.baseRoomOnlyTotal
      : (Number.isSafeInteger(vm.roomTotal) && vm.roomTotal > 0 ? vm.roomTotal : 0));
  const rooms = Math.max(1, Number(vm.rooms) || 1);
  const nights = Math.max(1, Number(vm.nights) || 1);
  const unit = vm.unit || (vm.unitNoun === 'villa' ? 'villa/đêm' : 'phòng/đêm');
  const unitNoun = vm.unitNoun || (unit.startsWith('villa') ? 'villa' : 'phòng');

  const tailLines = [];
  let inOldBreakdown = false;
  for (const ln of rawLines) {
    if (/^Chi tiết đơn giá theo ngày:/i.test(ln)) {
      inOldBreakdown = true;
      continue;
    }
    if (inOldBreakdown && /^-\s/.test(ln)) {
      continue;
    }
    inOldBreakdown = false;
    if (/^Đơn giá:/i.test(ln)) continue;
    if (/^(?:Tiền phòng(?:\s*\([^)]*\))?|Tạm tính tiền phòng):/i.test(ln)) continue;
    tailLines.push(ln);
  }

  const headLines = [];
  if (nb.isMultiRate && nb.segments?.length) {
    headLines.push('Chi tiết đơn giá theo ngày:');
    for (const seg of nb.segments) {
      headLines.push(formatMergedNightBreakdownLine(seg, unit));
    }
    headLines.push(`${isProvisional ? 'Tạm tính tiền phòng' : 'Tiền phòng'}: ${money(roomOnlyVal)}`);
  } else {
    const exactDivRate = (roomOnlyVal > 0 && rooms > 0 && nights > 0 && roomOnlyVal % (rooms * nights) === 0)
      ? roomOnlyVal / (rooms * nights)
      : 0;
    const effUnitRate = isCustom
      ? exactDivRate
      : (nb.uniformRate
        || (Number.isSafeInteger(vm.roomPerNight) && vm.roomPerNight > 0 ? vm.roomPerNight : 0)
        || exactDivRate);
    headLines.push(formatUniformRoomTotalLine({
      unitRate: effUnitRate,
      rooms,
      nights,
      total: roomOnlyVal,
      unit,
      unitNoun,
      provisional: isProvisional,
      hasCustomTotal: isCustom
    }));
  }

  return [...headLines, ...tailLines].map(normalizeMoneyDisplay);
}

export function formatPublicPricingLines(vm) {
  return buildNormalizedPublicPricingLines(vm);
}

function formatExtraRoomLine(extra) {
  const vm = extra?.vm;
  if (!vm || !vm.showRoomTotal) return '';
  const name = cleanRoomNameForQuote(vm.roomName) || vm.roomName;
  const nightStr = extra.nightRateLabel || (vm.roomPerNight > 0 ? `${money(vm.roomPerNight)}/${vm.unit}` : '');
  let totalStr = '';
  if (vm.childSurchargeStatus === 'CONFIRMED') {
    const childStr = vm.childSurchargeAllFree ? '0đ (Miễn phí theo chính sách)' : money(vm.childSurchargeTotal);
    totalStr = `Tiền phòng ${money(vm.roomTotal)} · Phụ thu trẻ em ${childStr} · Tổng ${money(vm.grandTotal)}`;
  } else if (vm.childSurchargeStatus === 'UNCONFIRMED') {
    totalStr = `Tiền phòng ${money(vm.roomTotal)} (Chưa gồm phụ thu trẻ em, nếu có)`;
  } else {
    totalStr = `Tổng ${money(vm.grandTotal)}`;
  }
  const salesStr = vm.needsSalesAllotmentCheck ? ' · Liên hệ Sales kiểm quỹ' : '';
  return `- ${name}: ${nightStr ? `${nightStr} · ` : ''}${totalStr}${salesStr}`;
}

export function buildClientQuoteModel({
  hotel,
  detail,
  roomName,
  programTitle = '',
  programId = '',
  programKind = '',
  expired = undefined,
  fromDate,
  toDate,
  rooms = 1,
  adults = 2,
  children = 0,
  declaredChildren = undefined,
  childAges = [],
  rawChildAges = undefined,
  sellingTotal = 0,
  sellingPerNight = 0,
  roomTotal = undefined,
  roomPerNight = undefined,
  customClientTotal = 0,
  nightBreakdown = null,
  rateStatus = 'EXACT',
  isVilla = false,
  structuredChildBands = undefined,
  defaultChildUnit = undefined,
  childPolicyLines = undefined,
  allowChildTextParser = true,
  childBreakfastChoice = 'unconfirmed',
  needsSalesAllotmentCheck = null,
  missingDates = [],
  conflictDates = [],
  blackoutNights = [],
  stopSaleBlocked = false,
  stopSaleNights = [],
  stopSaleReason = '',
  adapterBlocked = false,
  adapterBlockCode = null,
  adapterBlockReason = '',
  pricingMode = STAY_PRICING_MODE.LEGACY_V6,
  adapterVer = '',
  rawMarketLabel = '',
  marketLabel = '',
  programDisplayTitle = ''
}) {
  const nights = calcNights(fromDate, toDate);
  const meta = resolveProgramAndRowMeta(detail, programTitle, roomName);
  const policies = extractPoliciesForQuote(detail, {
    preferredProgramTitle: programTitle,
    programId: programId || meta.prog?.id || '',
    stayNights: nights,
    roomName,
    fromDate,
    toDate
  });

  const safeRooms = Math.max(1, Number.isSafeInteger(Number(rooms)) ? Number(rooms) : 1);
  const declaredKids = declaredChildren !== undefined ? declaredChildren : children;
  const rawAgesInput = rawChildAges !== undefined ? rawChildAges : childAges;

  // 1. Invalid Date Gate (toDate <= fromDate -> nights === 0)
  if (nights <= 0 || rateStatus === 'INVALID_DATES') {
    const baseVm = buildPublicQuoteViewModel({
      hotelName: hotel?.fullHotelName || hotel?.hotelName || '',
      stars: hotel?.stars ?? null,
      address: detail?.address || hotel?.address || '',
      province: hotel?.province || '',
      roomName: cleanRoomNameForQuote(roomName) || roomName || '',
      programTitle,
      programKind: programKind || meta.programKind || '',
      fromDate,
      toDate,
      nights: 1,
      rooms: safeRooms,
      adults,
      declaredChildren: declaredKids,
      rawChildAges: rawAgesInput,
      rateStatus: 'NO_RATE_FOR_DATES',
      roomTotal: 0,
      isVilla: Boolean(isVilla),
      needsSalesAllotmentCheck: false
    });
    const vm = {
      ...baseVm,
      nights: 0,
      rateStatus: 'INVALID_DATES',
      showRoomTotal: false,
      showGrandTotal: false,
      roomTotal: null,
      roomPerNight: null,
      grandTotal: null,
      statusNote: 'Ngày trả phòng phải sau ngày nhận phòng',
      pricingLines: ['Ngày trả phòng phải sau ngày nhận phòng']
    };
    return { vm, policies };
  }

  // 2. Occupancy Check (Mục 8 Legacy Hội An) + Stop Sale (T21-M22D) + FIT Room Limit (T21-M22A)
  const occCheck = checkOccupancyCompatibility({
    row: meta.row,
    roomName,
    program: meta.prog,
    rooms: safeRooms,
    adults,
    children: declaredKids,
    childAges: rawAgesInput
  });
  const fitCheck = typeof PricingMod.evaluateFitRoomLimit === 'function'
    ? PricingMod.evaluateFitRoomLimit({ program: meta.prog, rooms: safeRooms })
    : { exceeded: false, message: '' };
  const ssEval = (!stopSaleBlocked && typeof PricingMod.evaluateStopSaleForStay === 'function' && (detail || meta.prog))
    ? PricingMod.evaluateStopSaleForStay({
      detail,
      program: meta.prog,
      roomRow: meta.row,
      roomName,
      fromDate,
      toDate
    })
    : null;
  const effStopSaleBlocked = Boolean(stopSaleBlocked || rateStatus === 'STOP_SALE' || ssEval?.blocked);
  const effStopSaleNights = Array.isArray(stopSaleNights) && stopSaleNights.length
    ? stopSaleNights
    : (ssEval?.stopSaleNights || []);
  const effStopSaleReason = stopSaleReason || ssEval?.stopSaleReason || '';

  const effectiveExpired = expired !== undefined ? Boolean(expired) : meta.expired;
  let effectiveRateStatus = effectiveExpired ? 'EXPIRED_PROGRAM' : String(rateStatus || 'EXACT');
  if (effStopSaleBlocked) {
    effectiveRateStatus = 'STOP_SALE';
  } else if (fitCheck.exceeded) {
    effectiveRateStatus = 'FIT_LIMIT_EXCEEDED';
  } else if (occCheck.exceeded) {
    effectiveRateStatus = 'CAPACITY_EXCEEDED';
  }

  const effectiveCustomTotal = (
    effectiveExpired
    || effectiveRateStatus === 'CONFLICT'
    || effectiveRateStatus === 'BLACKOUT_DATES'
    || effectiveRateStatus === 'CAPACITY_EXCEEDED'
    || effectiveRateStatus === 'STOP_SALE'
    || effectiveRateStatus === 'FIT_LIMIT_EXCEEDED'
  )
    ? 0
    : (Number.isSafeInteger(customClientTotal) && customClientTotal > 0 ? customClientTotal : 0);

  // 3. Evaluate Mandatory vs Optional Holiday/Meal Surcharges (Mục 6, Thẻ 19 #18 & Thẻ 20 #4.2 Gala Note-Only)
  let mandatorySurchargeTotal = 0;
  let mandatorySurchargeLines = [];
  let galaNotes = [];
  let hasUnconfirmedMandatory = false;
  let unconfirmedMandatoryNote = '';
  let unconfirmedReason = '';
  let optionalSurchargeNotes = [];
  let mealOptions = [];
  let evaluatedStaySurcharges = null;

  if (effectiveRateStatus === 'EXACT' && effectiveCustomTotal <= 0 && (meta.prog || detail)) {
    if (typeof PricingMod.evaluateStaySurcharges === 'function') {
      try {
        const surOut = PricingMod.evaluateStaySurcharges({
          program: meta.prog,
          detail,
          roomRow: meta.row || null,
          roomName,
          programTitle,
          fromDate,
          toDate,
          rooms: safeRooms,
          adults,
          children: declaredKids,
          rawChildAges: rawAgesInput
        });
        if (surOut) {
          evaluatedStaySurcharges = surOut;
          if (Array.isArray(surOut.galaNotes) && surOut.galaNotes.length) {
            galaNotes = surOut.galaNotes;
          }
          if (Array.isArray(surOut.mealOptions) && surOut.mealOptions.length) {
            mealOptions = surOut.mealOptions;
          }
          if (Number.isSafeInteger(surOut.mandatoryTotal) && surOut.mandatoryTotal > 0) {
            mandatorySurchargeTotal = surOut.mandatoryTotal;
          } else if (Number.isSafeInteger(surOut.knownMandatoryTotal) && surOut.knownMandatoryTotal > 0) {
            mandatorySurchargeTotal = surOut.knownMandatoryTotal;
          }
          if (Array.isArray(surOut.mandatoryItems)) {
            mandatorySurchargeLines = surOut.mandatoryItems;
          }
          if (
            surOut.hasUnconfirmedMandatory
            || surOut.hasUnconfirmedMandatorySurcharge
            || surOut.status === 'UNCONFIRMED_MANDATORY'
            || (Array.isArray(surOut.unconfirmedMandatoryItems) && surOut.unconfirmedMandatoryItems.length > 0)
          ) {
            hasUnconfirmedMandatory = true;
            unconfirmedReason = surOut.unconfirmedReason || 'Cần Sales kiểm phụ thu';
            const missingNames = (surOut.unconfirmedMandatoryItems || [])
              .map((x) => typeof x === 'string' ? x : x?.label)
              .filter(Boolean);
            unconfirmedMandatoryNote = surOut.unconfirmedNote
              || (missingNames.length
                ? `${unconfirmedReason} — Chưa gồm phụ thu bắt buộc cần Sales xác nhận: ${missingNames.join('; ')}`
                : `${unconfirmedReason} — Còn khoản phụ thu Lễ/Tết bắt buộc chưa đủ căn cứ tự tính — vui lòng liên hệ Sales xác nhận.`);
          }
          if (Array.isArray(surOut.optionalItems) && surOut.optionalItems.length) {
            const seenOpt = new Set();
            const hasMealAddon = surOut.optionalItems.some((o) => o && typeof o === 'object' && o.category === 'meal_addon');
            optionalSurchargeNotes = [];
            for (const o of surOut.optionalItems) {
              let lineStr = '';
              if (typeof o === 'string') {
                lineStr = o.trim();
              } else {
                const lbl = String(o?.label || o?.text || '').trim();
                if (!lbl) continue;
                const amt = Number.isSafeInteger(o?.unitAmount) ? `: ${money(o.unitAmount)}` : '';
                lineStr = `${lbl}${amt}`;
              }
              if (!lineStr) continue;
              const k = normFold(lineStr);
              if (seenOpt.has(k)) continue;
              seenOpt.add(k);
              optionalSurchargeNotes.push(lineStr);
            }
            if (hasMealAddon && !optionalSurchargeNotes.some((n) => /Dịch vụ bữa ăn bổ sung tùy chọn/i.test(n))) {
              optionalSurchargeNotes.unshift('Dịch vụ bữa ăn bổ sung tùy chọn — chưa cộng vào giá phòng');
            }
          }
        }
      } catch (_) {}
    }
  }

  const hasCustomTotal = effectiveCustomTotal > 0;
  const denomUnits = safeRooms * nights;
  const baseRoomOnlyTotal = hasCustomTotal
    ? effectiveCustomTotal
    : (Number.isSafeInteger(roomTotal) && roomTotal > 0
      ? roomTotal
      : (Number.isSafeInteger(sellingTotal) && sellingTotal > 0
        ? sellingTotal
        : (Number.isSafeInteger(sellingPerNight) && sellingPerNight > 0 ? sellingPerNight * safeRooms * nights : 0)));
  const baseRoomTotal = hasCustomTotal
    ? effectiveCustomTotal
    : (hasUnconfirmedMandatory
      ? baseRoomOnlyTotal
      : (baseRoomOnlyTotal + mandatorySurchargeTotal));
  const normalizedNb = normalizeClientNightBreakdown(hasCustomTotal ? null : nightBreakdown);
  const baseRoomPerNight = hasCustomTotal
    ? (denomUnits > 0 && effectiveCustomTotal % denomUnits === 0 ? effectiveCustomTotal / denomUnits : 0)
    : (Number.isSafeInteger(roomPerNight) && roomPerNight > 0
      ? roomPerNight
      : (Number.isSafeInteger(sellingPerNight) && sellingPerNight > 0
        ? sellingPerNight
        : (normalizedNb.isUniform && normalizedNb.uniformRate > 0 ? normalizedNb.uniformRate : 0)));

  const enrichedBreakdown = normalizedNb.segments;

  const resolvedBands = structuredChildBands !== undefined ? structuredChildBands : meta.structuredChildBands;
  const resolvedChildUnit = defaultChildUnit || meta.defaultChildUnit || 'VND/child/night';
  const resolvedPolicyLines = Array.isArray(childPolicyLines) ? childPolicyLines : policies.childrenAndSurcharges;
  const resolvedSalesCheck = needsSalesAllotmentCheck !== null
    ? Boolean(needsSalesAllotmentCheck)
    : (PricingMod.classifyProgramAllotmentNeed(programTitle, programKind || meta.programKind || '') || /\bTOP\s*ACCOUNT\b/i.test(programTitle));

  const resolvedProgDisplayTitle = programDisplayTitle
    || (typeof PricingMod.formatProgramTitleWithMarket === 'function'
      ? PricingMod.formatProgramTitleWithMarket(programTitle, rawMarketLabel, marketLabel)
      : programTitle);

  const vm = buildPublicQuoteViewModel({
    hotelName: hotel?.fullHotelName || hotel?.hotelName || '',
    stars: hotel?.stars ?? null,
    address: detail?.address || hotel?.address || '',
    province: hotel?.province || '',
    roomName: cleanRoomNameForQuote(roomName) || roomName || '',
    programTitle,
    programDisplayTitle: resolvedProgDisplayTitle,
    rawMarketLabel,
    marketLabel,
    programKind: programKind || meta.programKind || '',
    fromDate,
    toDate,
    nights,
    rooms: safeRooms,
    adults,
    declaredChildren: declaredKids,
    rawChildAges: rawAgesInput,
    rateStatus: (effectiveRateStatus === 'BLACKOUT_DATES' || effectiveRateStatus === 'CAPACITY_EXCEEDED')
      ? 'NO_RATE_FOR_DATES'
      : effectiveRateStatus,
    roomTotal: baseRoomTotal,
    roomPerNight: baseRoomPerNight,
    nightBreakdown: enrichedBreakdown,
    isVilla: Boolean(isVilla),
    customClientTotal: effectiveCustomTotal,
    structuredChildBands: resolvedBands,
    defaultChildUnit: resolvedChildUnit,
    childPolicyLines: resolvedPolicyLines,
    allowChildTextParser,
    childBreakfastChoice,
    staySurcharges: evaluatedStaySurcharges,
    mandatorySurchargeStatus: hasUnconfirmedMandatory ? 'UNCONFIRMED_MANDATORY' : undefined,
    mandatorySurchargeTotal: hasUnconfirmedMandatory ? null : mandatorySurchargeTotal,
    roomTotalIncludesMandatorySurcharges: !hasUnconfirmedMandatory && mandatorySurchargeTotal > 0,
    needsSalesAllotmentCheck: resolvedSalesCheck,
    missingDates,
    conflictDates,
    stopSaleBlocked: effStopSaleBlocked,
    stopSaleNights: effStopSaleNights,
    stopSaleReason: effStopSaleReason,
    fitLimitExceeded: fitCheck.exceeded,
    fitLimitMessage: fitCheck.message
  });

  // Enrich VM for BLACKOUT_DATES, CAPACITY_EXCEEDED, STOP_SALE, FIT_LIMIT_EXCEEDED, and Mandatory Surcharges without breaking v6.4 contracts
  vm.hasCustomTotal = hasCustomTotal;
  vm.baseRoomOnlyTotal = vm.showRoomTotal ? (hasCustomTotal ? effectiveCustomTotal : baseRoomOnlyTotal) : null;
  if (hasCustomTotal && vm.showRoomTotal) {
    vm.roomPerNight = baseRoomPerNight;
  }
  vm.nightBreakdown = enrichedBreakdown;
  vm.isUniformRate = !normalizedNb.isMultiRate;
  vm.mandatorySurchargeTotal = hasUnconfirmedMandatory ? null : mandatorySurchargeTotal;
  vm.mandatorySurchargeLines = mandatorySurchargeLines;
  vm.galaNotes = Array.isArray(galaNotes) && galaNotes.length ? galaNotes : (Array.isArray(vm.galaNotes) ? vm.galaNotes : []);
  vm.hasUnconfirmedMandatorySurcharge = Boolean(hasUnconfirmedMandatory);
  vm.pricingMode = pricingMode || STAY_PRICING_MODE.LEGACY_V6;
  vm.adapterVer = adapterVer || '';
  vm.blockCode = adapterBlocked ? (adapterBlockCode || 'BLOCK_UNSTRUCTURED_RULE') : null;
  vm.unconfirmedReason = hasUnconfirmedMandatory
    ? (unconfirmedReason || 'Cần Sales kiểm phụ thu')
    : (adapterBlocked && adapterBlockReason
      ? adapterBlockReason
      : (effStopSaleBlocked
        ? `Dừng bán (Stop Sale)${effStopSaleReason ? `: ${effStopSaleReason}` : ''}`
        : (fitCheck.exceeded
          ? fitCheck.message
          : (occCheck.exceeded ? occCheck.message : ''))));
  vm.blockQuoteActions = Boolean(hasUnconfirmedMandatory || adapterBlocked || effStopSaleBlocked || fitCheck.exceeded || occCheck.exceeded);
  vm.mandatorySurchargeVerification = evaluatedStaySurcharges?.mandatorySurchargeVerification
    || (hasUnconfirmedMandatory ? 'UNCONFIRMED' : (mandatorySurchargeTotal > 0 ? 'VERIFIED_CTV' : 'NONE'));
  vm.optionalSurchargeNotes = optionalSurchargeNotes;
  vm.mealOptions = mealOptions;
  vm.blackoutNights = Array.isArray(blackoutNights) ? [...blackoutNights] : [];

  if (effectiveRateStatus === 'STOP_SALE') {
    const ssNightsStr = effStopSaleNights.length ? ` (${effStopSaleNights.map(viDate).join(', ')})` : '';
    const ssTxt = `Hạng phòng đang Dừng bán (Stop Sale)${ssNightsStr}${effStopSaleReason ? ` — ${effStopSaleReason}` : ''}. Không thể chốt hay sao chép báo giá — vui lòng liên hệ Sales kiểm tra hoặc chọn hạng phòng khác.`;
    vm.rateStatus = 'STOP_SALE';
    vm.stopSaleBlocked = true;
    vm.stopSaleNights = [...effStopSaleNights];
    vm.stopSaleReason = effStopSaleReason;
    vm.showRoomTotal = false;
    vm.showGrandTotal = false;
    vm.roomTotal = null;
    vm.grandTotal = null;
    vm.statusNote = ssTxt;
    vm.pricingLines = [ssTxt];
  } else if (effectiveRateStatus === 'FIT_LIMIT_EXCEEDED') {
    vm.rateStatus = 'FIT_LIMIT_EXCEEDED';
    vm.fitLimitExceeded = true;
    vm.fitLimitMessage = fitCheck.message;
    vm.showRoomTotal = false;
    vm.showGrandTotal = false;
    vm.roomTotal = null;
    vm.grandTotal = null;
    vm.statusNote = fitCheck.message;
    vm.pricingLines = [fitCheck.message];
  } else if (effectiveRateStatus === 'BLACKOUT_DATES') {
    const boText = vm.blackoutNights.length
      ? `Kỳ lưu trú có đêm không áp dụng chương trình khuyến mãi (${vm.blackoutNights.map(viDate).join(', ')}) — vui lòng chọn giai đoạn khác hoặc liên hệ Sales kiểm tra.`
      : 'Giai đoạn chọn nằm trong ngày loại trừ (blackout) của chương trình — vui lòng liên hệ Sales kiểm tra.';
    vm.rateStatus = 'BLACKOUT_DATES';
    vm.showRoomTotal = false;
    vm.showGrandTotal = false;
    vm.roomTotal = null;
    vm.grandTotal = null;
    vm.statusNote = boText;
    vm.pricingLines = [boText, ...(resolvedSalesCheck ? ['Liên hệ Sales kiểm quỹ'] : [])];
  } else if (effectiveRateStatus === 'CAPACITY_EXCEEDED') {
    vm.rateStatus = 'CAPACITY_EXCEEDED';
    vm.showRoomTotal = false;
    vm.showGrandTotal = false;
    vm.roomTotal = null;
    vm.grandTotal = null;
    vm.statusNote = occCheck.message;
    vm.pricingLines = [occCheck.message];
  } else if (vm.showRoomTotal && hasUnconfirmedMandatory) {
    // Mục 6: Missing mandatory holiday/gala fee -> "Tạm tính tiền phòng", forbid "Tổng tiền trọn gói"!
    vm.showGrandTotal = false;
    vm.grandTotal = null;
    vm.provisionalRoomLabel = 'Tạm tính tiền phòng';
    vm.unconfirmedMandatoryNote = unconfirmedMandatoryNote;
    vm.pricingLines = vm.pricingLines
      .filter((ln) => !/^Tổng tiền/i.test(ln))
      .map((ln) => ln.replace(/^Tiền phòng:/, 'Tạm tính tiền phòng:'));
    if (!vm.pricingLines.some((ln) => /Chưa gồm phụ thu.*bắt buộc|Còn khoản phụ thu/i.test(ln))) {
      vm.pricingLines.push(unconfirmedMandatoryNote);
    }
  } else if (vm.showRoomTotal && mandatorySurchargeTotal > 0) {
    // Show explicit mandatory surcharge breakdown line before grand total
    const surDesc = mandatorySurchargeLines.length
      ? mandatorySurchargeLines.map((s) => `${s.label || 'Phụ thu Lễ/Tết bắt buộc'}: ${money(s.total)}`).join(' · ')
      : `Phụ thu Lễ/Tết bắt buộc: ${money(mandatorySurchargeTotal)}`;
    const idxTotal = vm.pricingLines.findIndex((ln) => /^Tổng tiền/i.test(ln));
    const roomLineIdx = vm.pricingLines.findIndex((ln) => /^Tiền phòng:/i.test(ln));
    if (roomLineIdx >= 0) {
      vm.pricingLines[roomLineIdx] = `Tiền phòng: ${money(baseRoomOnlyTotal)}`;
    }
    if (!vm.pricingLines.some((ln) => ln.startsWith('Phụ thu bắt buộc') || ln === surDesc)) {
      if (idxTotal >= 0) {
        vm.pricingLines.splice(idxTotal, 0, surDesc);
      } else {
        vm.pricingLines.push(surDesc);
      }
    }
  }
  if (vm.showRoomTotal && optionalSurchargeNotes.length) {
    for (const optNote of optionalSurchargeNotes) {
      const optLine = `Tùy chọn (không cộng tự động): ${optNote}`;
      if (!vm.pricingLines.some((ln) => ln.includes(optNote))) {
        const salesIdx = vm.pricingLines.findIndex((ln) => /^Liên hệ Sales kiểm quỹ/i.test(ln));
        if (salesIdx >= 0) vm.pricingLines.splice(salesIdx, 0, optLine);
        else vm.pricingLines.push(optLine);
      }
    }
  }
  if (vm.showRoomTotal && Array.isArray(vm.galaNotes) && vm.galaNotes.length) {
    if (!vm.pricingLines.some((ln) => /^Lưu ý bữa tối Gala/i.test(ln))) {
      const salesIdx = vm.pricingLines.findIndex((ln) => /^Liên hệ Sales kiểm quỹ/i.test(ln));
      const galaLines = [
        'Lưu ý bữa tối Gala (chưa cộng vào tổng):',
        ...vm.galaNotes.map((g) => (g?.noteText ? `- ${g.noteText}` : '')).filter(Boolean)
      ];
      if (salesIdx >= 0) vm.pricingLines.splice(salesIdx, 0, ...galaLines);
      else vm.pricingLines.push(...galaLines);
    }
  }

  if (vm.showRoomTotal) {
    vm.pricingLines = buildNormalizedPublicPricingLines(vm);
  } else if (Array.isArray(vm.pricingLines)) {
    vm.pricingLines = vm.pricingLines.map(normalizeMoneyDisplay);
  }
  return { vm, policies };
}

export function renderClientQuoteText({
  vm,
  policies,
  extraRoomModels = [],
  closing = CLOSING,
  hotel = null,
  detail = null,
  mediaDoc = null,
  albumUrl = ''
}) {
  if (vm?.rateStatus === 'INVALID_DATES' || Number(vm?.nights) <= 0) {
    return 'Ngày trả phòng phải sau ngày nhận phòng';
  }

  const lines = [
    `BÁO GIÁ NGHỈ DƯỠNG · ${formatHotelTitleOnce(vm?.hotelName, vm?.stars)}`
  ];
  const loc = [vm?.address, vm?.province].filter(Boolean).join(' · ');
  if (loc) lines.push(`Địa chỉ: ${loc}`);
  lines.push('');

  const cleanRoom = cleanRoomNameForQuote(vm?.roomName);
  if (cleanRoom) lines.push(`Hạng phòng: ${cleanRoom}`);
  if (vm?.programDisplayTitle && (vm?.rawMarketLabel || vm?.marketLabel)) {
    lines.push(`Chương trình: ${normalizeHotelPromoTextNfc(vm.programDisplayTitle)}`);
  }
  lines.push(`Ngày ở: ${viDate(vm?.fromDate)} – ${viDate(vm?.toDate)} (${vm?.nights || 1} đêm)`);
  lines.push(`Số lượng: ${formatGuestSummaryLine(vm)}`);

  for (const pl of formatPublicPricingLines(vm)) {
    lines.push(pl);
  }
  if (vm?.showRoomTotal) {
    lines.push('Lưu ý: Chưa giữ phòng, vui lòng xác nhận với Sales.');
  }

  const extraLines = (Array.isArray(extraRoomModels) ? extraRoomModels : [])
    .map(formatExtraRoomLine)
    .filter(Boolean);
  if (extraLines.length) {
    lines.push('', 'Các hạng phòng lựa chọn thêm cùng kỳ nghỉ:', ...extraLines);
  }

  const pol = policies || { includes: [], childrenAndSurcharges: [], conditions: [] };
  if (pol.includes?.length) {
    lines.push('', 'Giá đã bao gồm:');
    for (const s of pol.includes) lines.push(`- ${normalizeMoneyDisplay(s)}`);
  }
  if (pol.childrenAndSurcharges?.length) {
    lines.push('', 'Chính sách trẻ em & phụ thu cần lưu ý:');
    for (const s of pol.childrenAndSurcharges) lines.push(`- ${normalizeMoneyDisplay(s)}`);
  }
  // Mục 11.3: Deliberately omit "Điều kiện áp dụng" block from Zalo client copy (source table remains untouched)
  const safeAlbumUrl = extractSafeCustomerAlbumUrl(
    detail?.albumUrl,
    hotel?.albumUrl,
    mediaDoc?.sourceUrl,
    mediaDoc?.albumUrl,
    albumUrl
  );
  if (safeAlbumUrl) {
    lines.push('', `Album ảnh khách sạn: ${safeAlbumUrl}`, closing || CLOSING);
  } else {
    lines.push('', closing || CLOSING);
  }
  return normalizeHotelPromoTextNfc(stripPhonesFromQuoteText(lines.join('\n')));
}

export function buildClientQuoteText(opts = {}) {
  const { vm, policies } = buildClientQuoteModel(opts);
  return renderClientQuoteText({
    vm,
    policies,
    extraRoomModels: Array.isArray(opts.extraRoomModels) ? opts.extraRoomModels : [],
    closing: opts.closing,
    hotel: opts.hotel || null,
    detail: opts.detail || null,
    mediaDoc: opts.mediaDoc || null,
    albumUrl: opts.albumUrl || ''
  });
}

export function buildClientQuotePdfNode({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  closing = CLOSING,
  senderName = '',
  senderPhone = '',
  branding = null,
  createdAt = new Date(),
  doc = globalThis.document
}) {
  let normalizedVm = vm;
  if (vm && typeof vm === 'object' && vm.showRoomTotal) {
    const isCustom = Boolean(vm.hasCustomTotal);
    const nb = isCustom
      ? { isMultiRate: false, isUniform: true, uniformRate: 0, segments: null }
      : normalizeClientNightBreakdown(vm.nightBreakdown);
    const baseOnly = isCustom
      ? (Number.isSafeInteger(vm.roomTotal) && vm.roomTotal > 0 ? vm.roomTotal : vm.baseRoomOnlyTotal)
      : (Number.isSafeInteger(vm.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0 ? vm.baseRoomOnlyTotal : vm.roomTotal);
    const denom = Math.max(1, Number(vm.rooms || 1)) * Math.max(1, Number(vm.nights || 1));
    const effRoomPerNight = isCustom
      ? (Number.isSafeInteger(baseOnly) && baseOnly > 0 && baseOnly % denom === 0 ? baseOnly / denom : 0)
      : (nb.uniformRate || vm.roomPerNight);
    normalizedVm = {
      ...vm,
      baseRoomOnlyTotal: baseOnly,
      nightBreakdown: nb.segments,
      isUniformRate: !nb.isMultiRate,
      roomPerNight: effRoomPerNight
    };
  }
  return buildStayQuotePdfDocument({
    vm: normalizedVm,
    policies,
    extraRoomModels,
    closing,
    senderName,
    senderPhone,
    branding,
    createdAt,
    doc
  });
}

export async function exportClientQuotePdf({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  closing = CLOSING,
  senderName = '',
  senderPhone = '',
  branding = null,
  filename = '',
  createdAt = new Date(),
  onStatus
} = {}) {
  const doc = globalThis.document;
  if (!doc || !doc.body) {
    throw new Error('DOM unavailable for PDF export');
  }
  const outName = filename || formatQuotePdfFilename(vm?.hotelName || 'Khách sạn', createdAt, branding);
  const docNode = buildClientQuotePdfNode({
    vm,
    policies,
    extraRoomModels,
    closing,
    senderName,
    senderPhone,
    branding,
    createdAt,
    doc
  });
  return exportPdfDocumentNode({
    docNode,
    hotelName: vm?.hotelName || 'Khách sạn',
    branding,
    filename: outName,
    createdAt,
    onStatus,
    doc
  });
}

function todayVnIso(offsetDays = 0) {
  const vnNow = new Date(Date.now() + (7 * 3600000) + (offsetDays * 86400000));
  return vnNow.toISOString().slice(0, 10);
}

/**
 * Enhances the standalone `#p4-quote` route (`Tra kỳ nghỉ/ Tính combo` tab in index.html / catalog.html)
 * with a 1-tap `Tra kỳ nghỉ` | `Tính combo` switcher so CTV can enter `Tính combo` immediately without searching rooms first!
 */
export function mountInlineStayComboModeSwitch(quoteSection = null) {
  const doc = globalThis.document;
  if (!doc) return null;
  const sec = quoteSection || doc.getElementById('p4-quote');
  if (!sec || sec.querySelector('[data-tt-stay-combo-bar="1"]')) return null;

  ensureComboViewStyles(doc);
  const searchWrap = sec.querySelector('.search.search-body');
  const quotesWrap = sec.querySelector('#p4-quotes');
  const selectedLine = sec.querySelector('#p4-selected');
  if (!searchWrap) return null;

  const heading = sec.querySelector('.entry-home h1');
  if (heading) heading.textContent = 'Tra kỳ nghỉ/ Tính combo';

  const bar = el('div', undefined, 'tt-mode-switch-bar');
  bar.setAttribute('data-tt-stay-combo-bar', '1');
  bar.setAttribute('role', 'tablist');

  const btnStay = btn('Tra kỳ nghỉ', () => switchMode('stay'), 'tt-mode-switch-btn is-active');
  btnStay.setAttribute('role', 'tab');
  btnStay.setAttribute('aria-selected', 'true');
  btnStay.setAttribute('data-tt-mode-tab', 'stay');

  const btnCombo = btn('Tính combo', () => switchMode('combo'), 'tt-mode-switch-btn');
  btnCombo.setAttribute('role', 'tab');
  btnCombo.setAttribute('aria-selected', 'false');
  btnCombo.setAttribute('data-tt-mode-tab', 'combo');

  bar.append(btnStay, btnCombo);
  searchWrap.parentNode.insertBefore(bar, searchWrap);

  const comboHost = el('div', undefined, 'tt-inline-combo-host');
  comboHost.hidden = true;
  searchWrap.parentNode.insertBefore(comboHost, quotesWrap ? quotesWrap.nextSibling : null);

  let comboInst = null;

  function switchMode(mode) {
    const isCombo = mode === 'combo';
    btnStay.classList.toggle('is-active', !isCombo);
    btnStay.setAttribute('aria-selected', String(!isCombo));
    btnCombo.classList.toggle('is-active', isCombo);
    btnCombo.setAttribute('aria-selected', String(isCombo));

    searchWrap.hidden = isCombo;
    if (quotesWrap) quotesWrap.hidden = isCombo;
    if (selectedLine) selectedLine.hidden = isCombo;
    comboHost.hidden = !isCombo;

    if (isCombo && !comboInst) {
      const storedHandoff = readComboStayHandoff({ storage: doc?.defaultView?.sessionStorage || globalThis?.sessionStorage });
      const qVal = doc.getElementById('query')?.value?.trim() || storedHandoff?.hotelName || '';
      const ciVal = doc.getElementById('ci')?.value || storedHandoff?.fromDate || todayVnIso(1);
      const coVal = doc.getElementById('co')?.value || storedHandoff?.toDate || todayVnIso(3);
      const unitsVal = Number(doc.getElementById('units')?.value || storedHandoff?.roomCount || storedHandoff?.rooms || 1);
      const adultsVal = Number(doc.getElementById('adults')?.value || storedHandoff?.adults || 2);
      const kidsVal = Number(doc.getElementById('kids')?.value || storedHandoff?.children || 0);
      const infantsEl = doc.getElementById('infants');
      const infantsVal = Number(infantsEl?.value || storedHandoff?.infants || 0);
      // #4: one shared "Tuổi bé / Ngày sinh" text (accepts ages, birthdates or mixed); cleared when 0 kids.
      const ageInputs = kidsVal > 0
        ? Array.from(doc.querySelectorAll('#child-ages-shared, #age-fields input, #age-fields select'))
          .map((n) => String(n.value || '').trim())
          .filter((v) => v !== '')
        : [];
      const childAgesJoined = ageInputs.length
        ? ageInputs.join(', ')
        : (kidsVal > 0 && storedHandoff?.childAges ? String(storedHandoff.childAges) : '');
      const stayPayload = {
        hotelId: storedHandoff?.hotelId || '',
        hotelName: qVal,
        fromDate: ciVal,
        toDate: coVal,
        rooms: unitsVal,
        roomCount: unitsVal,
        roomName: storedHandoff?.roomName || '',
        adults: adultsVal,
        children: kidsVal,
        infants: infantsVal,
        childAges: childAgesJoined,
        childAgesRaw: childAgesJoined,
        inheritedFromStay: Boolean(qVal || storedHandoff)
      };
      writeComboStayHandoff(stayPayload, doc?.defaultView?.sessionStorage || globalThis?.sessionStorage);

      const bridge = globalThis?.window?.__ttComboCatalogBridge || null;
      const bridgeHotels = typeof bridge?.getHotels === 'function' ? bridge.getHotels() : [];
      const bridgeLoadDetail = typeof bridge?.loadDetail === 'function' ? bridge.loadDetail : null;

      comboInst = mountComboQuoteView(comboHost, {
        hotels: Array.isArray(bridgeHotels) ? bridgeHotels : [],
        loadDetail: bridgeLoadDetail,
        authState: typeof bridge?.getUser === 'function' ? bridge.getUser() : null,
        assignedSalesEmail: typeof bridge?.getAssignedSalesEmail === 'function' ? bridge.getAssignedSalesEmail() : '',
        activeSalesList: typeof bridge?.getActiveSalesList === 'function' ? bridge.getActiveSalesList() : [],
        isInternalSalesCheckoutActor: bridge?.isInternalSalesCheckoutActor,
        onSalesCheckoutToKlv: bridge?.onSalesCheckoutToKlv,
        stayContext: stayPayload,
        initial: stayPayload,
        onSwitchToStay: () => switchMode('stay')
      });
    } else if (isCombo && comboInst) {
      const bridge = globalThis?.window?.__ttComboCatalogBridge || null;
      const bridgeHotels = typeof bridge?.getHotels === 'function' ? bridge.getHotels() : [];
      if (Array.isArray(bridgeHotels) && bridgeHotels.length > 0 && typeof comboInst.setHotels === 'function') {
        comboInst.setHotels(bridgeHotels);
      }
    }
  }

  return { switchMode, bar, comboHost };
}

// Auto-mount inline switcher on `#p4-quote` when running in browser page
if (typeof globalThis.document !== 'undefined' && globalThis.document?.getElementById?.('p4-quote')) {
  try { mountInlineStayComboModeSwitch(); } catch (_) {}
}

export function formatRoomOptionMarketLabel(ro, { isDuplicateRoomName = false, isDuplicateProgRoom = false, hasMixedMarkets = false } = {}) {
  const progNote = isDuplicateRoomName && ro?.program ? ` — ${ro.program}` : '';
  const marketLabel = ro?.rawMarketLabel
    || ro?.marketLabel
    || (typeof PricingMod.resolveMarketTagLabel === 'function' ? PricingMod.resolveMarketTagLabel(ro?.market || '') : '');
  const baseText = `${ro?.room || ''}${progNote}`;
  const alreadyHasMarket = marketLabel && normFold(baseText).includes(normFold(marketLabel));
  const marketBadge = marketLabel && !alreadyHasMarket && (isDuplicateRoomName || isDuplicateProgRoom || hasMixedMarkets)
    ? ` [${marketLabel}]`
    : '';
  return `${baseText}${marketBadge}`;
}

export function openClientQuoteModal({
  hotel,
  detail,
  mediaDoc = null,
  loadMedia = null,
  hotels = [],
  loadDetail = null,
  authState = null,
  assignedSalesEmail = '',
  activeSalesList = [],
  openBookingModal = null,
  isInternalSalesCheckoutActor = false,
  onSalesCheckoutToKlv = null,
  canManageProfit = undefined,
  initialBranding = null,
  onSaveBranding = null,
  initial: rawInitial = {},
  initialTab = '',
  initialMode = '',
  stayContext = null,
  quoteShareOptions = null,
  onCopy,
  onSaveQuote,
  onAskSales
}) {
  const initial = {
    ...(stayContext && typeof stayContext === 'object' ? stayContext : {}),
    ...(rawInitial && typeof rawInitial === 'object' ? rawInitial : {})
  };
  const dlg = document.getElementById('tt-quote-builder-modal');
  const body = document.getElementById('tt-quote-builder-body');
  const titleEl = document.getElementById('tt-quote-builder-title');
  const startInCombo = initialTab === 'combo'
    || initialMode === 'combo'
    || initial.mode === 'combo'
    || initial.tab === 'combo'
    || initial.initialMode === 'combo';
  if (!dlg || !body || (!hotel && !startInCombo)) return;

  ensureComboViewStyles(document);
  ensureQuoteModalV68Styles(document);
  const hotelLabel = normalizeHotelPromoTextNfc(hotel ? (hotel.fullHotelName || hotel.hotelName || '') : '');
  if (titleEl) {
    titleEl.textContent = hotelLabel
      ? `Tra kỳ nghỉ & Tạo báo giá · ${hotelLabel}`
      : 'Tra kỳ nghỉ & Tạo báo giá';
  }
  if (typeof body._ttCleanupV68 === 'function') {
    try { body._ttCleanupV68(); } catch (_) {}
  }
  body.replaceChildren();

  // Top Mode Switcher Bar: `Tra kỳ nghỉ` | `Tính combo`
  const modeBar = el('div', undefined, 'tt-mode-switch-bar');
  modeBar.setAttribute('role', 'tablist');
  modeBar.setAttribute('data-tt-modal-mode-bar', '1');
  const stayTabBtn = btn('Tra kỳ nghỉ', () => setModalMode('stay'), 'tt-mode-switch-btn is-active');
  stayTabBtn.setAttribute('data-quote-mode', 'stay');
  stayTabBtn.setAttribute('role', 'tab');
  const comboTabBtn = btn('Tính combo', () => setModalMode('combo', true), 'tt-mode-switch-btn');
  comboTabBtn.setAttribute('data-quote-mode', 'combo');
  comboTabBtn.setAttribute('role', 'tab');
  modeBar.append(stayTabBtn, comboTabBtn);

  const stayPane = el('div', undefined, 'tt-qb-stay-pane tt-qb-pink-shell');
  const comboPane = el('div', undefined, 'tt-qb-combo-pane');
  comboPane.hidden = true;

  body.append(modeBar, stayPane, comboPane);

  const collectRoomOptions = (includeExpired) => {
    const out = [];
    for (const p of (detail?.programs || [])) {
      if (!p || isNonRoomProgram(p)) continue;
      if (!includeExpired && p.expired === true) continue;
      if (includeExpired && p.expired !== true) continue;
      for (const tbl of (p.prices || [])) {
        const rawRows = Array.isArray(tbl?.rows) ? tbl.rows : [];
        const weekdayMerged = typeof PricingMod.mergeSplitWeekdayRoomRows === 'function'
          ? PricingMod.mergeSplitWeekdayRoomRows(rawRows)
          : rawRows;
        const rows = typeof PricingMod.expandMixedMarketRoomRows === 'function'
          ? PricingMod.expandMixedMarketRoomRows(weekdayMerged, { program: p, tableTitle: tbl?.title || tbl?.label || '' })
          : weekdayMerged;
        for (const r of rows) {
          if (isNonRoomRowName(r?.room)) continue;
          const validRates = (r.rates || []).filter((x) => x && Number.isSafeInteger(x.amount) && x.amount >= 250000);
          if (!validRates.length) continue;
          const rn = normalizeHotelPromoTextNfc(publicText(r.room));
          const progTitle = normalizeHotelPromoTextNfc(publicText(p.title));
          const isVilla = /\b(?:villa|biệt\s*thự|pool\s*villa)\b/i.test(rn);
          const market = r.market
            || (typeof PricingMod.detectRowOrProgramMarket === 'function'
              ? PricingMod.detectRowOrProgramMarket({ program: p, row: r, tableTitle: tbl?.title || tbl?.label || '' })
              : String(p.market || '').trim().toLowerCase());
          const marketCode = String(r.marketCode || market || '').trim().toLowerCase();
          const marketLabel = r.marketLabel
            || (typeof PricingMod.resolveMarketTagLabel === 'function'
              ? PricingMod.resolveMarketTagLabel(market)
              : (market === 'domestic' ? 'Nội địa' : (market === 'inbound' ? 'Inbound' : '')));
          const rawMarketLabel = normalizeHotelPromoTextNfc(String(r.rawMarketLabel || '').trim());
          const programDisplayTitle = normalizeHotelPromoTextNfc(
            r.programDisplayTitle
            || (typeof PricingMod.formatProgramTitleWithMarket === 'function'
              ? PricingMod.formatProgramTitleWithMarket(progTitle, rawMarketLabel, '')
              : progTitle)
          );
          out.push({
            room: rn,
            program: progTitle,
            programDisplayTitle: programDisplayTitle || progTitle,
            programId: p.id || '',
            programKind: p.kind || '',
            market,
            marketCode,
            rawMarketLabel,
            marketLabel,
            expired: p.expired === true,
            rates: r.rates || [],
            row: r,
            isVilla,
            childFee: r.childFee || null,
            childRules: r.childRules || null,
            prog: p,
            structuredChildBands: r.childFee?.bands ?? r.childRules ?? p.childFee?.bands ?? p.childRules ?? null,
            defaultChildUnit: r.childFee?.unit ?? p.childFee?.unit ?? 'VND/child/night'
          });
        }
      }
    }
    return out;
  };

  const activeRooms = collectRoomOptions(false);
  const roomOptions = activeRooms.length ? activeRooms : collectRoomOptions(true);
  const hasRealRoomOptions = roomOptions.length > 0;
  const roomNameCounts = new Map();
  const roomProgCounts = new Map();
  const marketSet = new Set();
  for (const ro of roomOptions) {
    roomNameCounts.set(ro.room, (roomNameCounts.get(ro.room) || 0) + 1);
    const rpKey = `${ro.room}::${ro.program}`;
    roomProgCounts.set(rpKey, (roomProgCounts.get(rpKey) || 0) + 1);
    if (ro.marketCode || ro.market) marketSet.add(ro.marketCode || ro.market);
  }
  const hasMixedMarkets = marketSet.size > 1;
  if (hasMixedMarkets) {
    for (const ro of roomOptions) {
      const mktText = ro.rawMarketLabel || ro.marketLabel || '';
      if (mktText && typeof PricingMod.formatProgramTitleWithMarket === 'function') {
        ro.programDisplayTitle = normalizeHotelPromoTextNfc(
          PricingMod.formatProgramTitleWithMarket(ro.program, mktText)
        );
      }
    }
  }
  if (!roomOptions.length) {
    const fallbackInitRoom = cleanRoomNameForQuote(initial.roomName) || String(initial.roomName || '').trim();
    const safePlaceholderRoom = (fallbackInitRoom && fallbackInitRoom.toLowerCase() !== 'deluxe')
      ? fallbackInitRoom
      : 'Hạng phòng tiêu chuẩn';
    roomOptions.push({
      room: safePlaceholderRoom,
      program: 'Bảng giá tham khảo',
      programId: '',
      programKind: '',
      expired: false,
      rates: [],
      row: null,
      isPlaceholder: true,
      isVilla: /\b(?:villa|biệt\s*thự)\b/i.test(hotel?.hotelName || ''),
      childFee: null,
      childRules: null,
      prog: null,
      structuredChildBands: null,
      defaultChildUnit: 'VND/child/night'
    });
  }

  const st = {
    roomIdx: 0,
    programFilter: 'ALL',
    selectedIndices: new Set(),
    expandedExtraGroups: new Set(),
    fromDate: initial.fromDate || initial.checkIn || todayVnIso(0),
    toDate: initial.toDate || initial.checkOut || todayVnIso(2),
    bookingDateIso: initial.bookingDateIso || todayVnIso(0),
    rooms: Number(initial.rooms || initial.roomCount || 1),
    adults: Number(initial.adults || 2),
    children: Number(initial.children || 0),
    // UI-only text typed by CTV (ages and/or birthdates). NEVER copied into public outputs.
    childAges: typeof initial.childAgesRaw === 'string'
      ? initial.childAgesRaw
      : (Array.isArray(initial.childAges)
        ? initial.childAges.join(', ')
        : (typeof initial.childAges === 'string' ? initial.childAges : '')),
    // Integer ages 0..17 only — the SOLE child-age value allowed into quote/PDF/Zalo/share payloads.
    childAgesPublic: [],
    childAgesBlocked: false,
    childBreakfastChoice: 'unconfirmed',
    autoPromotedAdultNotice: '',
    markupPerNight: Number(initial.markupPerNight || 0),
    customClientTotal: initial.customClientTotal ? String(initial.customClientTotal) : ''
  };

  const evalRoStay = (ro) => evaluateStayWithViewFallback(ro, st.fromDate, st.toDate, {
    hotel,
    detail,
    stayPeriod: detail?.stayPeriod,
    rooms: st.rooms,
    adults: st.adults,
    children: st.children,
    bookingDateIso: st.bookingDateIso
  });

  st.roomIdx = resolveDefaultStayRoomIndex(roomOptions, evalRoStay, initial.roomName);

  const uniquePrograms = [...new Set(roomOptions.map((r) => r.programDisplayTitle || r.program).filter(Boolean))];
  const progChipBar = el('div', undefined, 'tt-qb-prog-chips');
  const drawProgChips = () => {
    progChipBar.replaceChildren();
    if (uniquePrograms.length < 2) { progChipBar.hidden = true; return; }
    progChipBar.hidden = false;
    const allChip = btn(
      `Tất cả (${roomOptions.length})`,
      () => { st.programFilter = 'ALL'; drawProgChips(); recalc(true); },
      st.programFilter === 'ALL' ? 'tt-mpill active' : 'tt-mpill'
    );
    progChipBar.append(allChip);
    for (const pName of uniquePrograms) {
      const shortP = pName.length > 36 ? `${pName.slice(0, 36).trim()}...` : pName;
      const c = btn(
        shortP,
        () => { st.programFilter = pName; drawProgChips(); recalc(true); },
        st.programFilter === pName ? 'tt-mpill active' : 'tt-mpill'
      );
      c.title = pName;
      progChipBar.append(c);
    }
  };
  drawProgChips();

  const grid = el('div', undefined, 'p4grid tt-qb-form-v68');
  grid.setAttribute('data-tt-stay-form-grid', 't27-compact');

  const row1 = el('div', undefined, 'tt-qb-row1-t27');
  row1.setAttribute('data-tt-stay-row', '1');

  const lProg = el('div', undefined, 'tt-qb-field-v68 tt-qb-prog-field');
  lProg.setAttribute('data-tt-quote-program-field', '1');
  lProg.append(el('span', 'Chương trình'));
  const roomProgSub = el('div', '', 'tt-qb-room-prog-sub');
  roomProgSub.setAttribute('data-tt-quote-program-badge', '1');
  lProg.append(roomProgSub, progChipBar);

  const lRoom = el('label', undefined, 'tt-qb-field-v68 tt-qb-room-field');
  lRoom.setAttribute('data-tt-quote-room-field', '1');
  const mainRoomLbl = el('span', undefined, 'tt-room-main-label');
  mainRoomLbl.append(
    document.createTextNode('Hạng phòng chính '),
    el('span', '(bấm để thay đổi)', 'tt-label-hint')
  );
  lRoom.append(mainRoomLbl);
  const sRoom = el('select');
  const multiRoomWrap = el('div', undefined, 'tt-qb-multi-wrap');

  const syncRoomDropdownLabels = () => {
    const filtered = roomOptions
      .map((ro, idx) => ({ ro, idx }))
      .filter(({ ro }) => st.programFilter === 'ALL' || (ro.programDisplayTitle || ro.program) === st.programFilter || ro.program === st.programFilter);
    if (filtered.length && !filtered.some((x) => x.idx === st.roomIdx)) {
      st.roomIdx = filtered[0].idx;
    }

    // Mục 15: Auto-Rebind st.roomIdx to active program's matching room if current program is expired/out-of-season (and NOT blackout!)
    if (calcNights(st.fromDate, st.toDate) > 0) {
      const reboundIdx = findAutoRebindRoomIndex(roomOptions, st.roomIdx, evalRoStay, {
        fromDate: st.fromDate,
        toDate: st.toDate,
        programFilter: st.programFilter
      });
      if (reboundIdx !== st.roomIdx) {
        st.roomIdx = reboundIdx;
        st.selectedIndices.delete(reboundIdx);
      }
    }

    const curVal = String(st.roomIdx);
    const mainRo = roomOptions[st.roomIdx] || roomOptions[0];
    const mainRoomKey = canonicalRoomKey(mainRo?.room || '');
    const mainProgDisplay = mainRo?.programDisplayTitle || mainRo?.program || '';
    roomProgSub.textContent = mainProgDisplay;
    roomProgSub.hidden = !mainProgDisplay;

    sRoom.replaceChildren();
    multiRoomWrap.replaceChildren();
    const seenExtraKeys = new Set();
    const extraGroups = new Map();

    filtered.forEach(({ ro, idx }) => {
      const res = evalRoStay(ro);
      // Keep full room name separated from program name + explicit market label (File Chuẩn rawMarketLabel) for duplicate rows
      const displayOptionName = formatRoomOptionMarketLabel(ro, {
        isDuplicateRoomName: (roomNameCounts.get(ro.room) || 0) > 1,
        isDuplicateProgRoom: (roomProgCounts.get(`${ro.room}::${ro.program}`) || 0) > 1,
        hasMixedMarkets
      });
      let priceHint = ' (Chưa có giá ngày chọn)';
      if (res.status === 'STOP_SALE' || res.stopSaleBlocked) {
        priceHint = ' (Dừng bán / Stop Sale)';
      } else if (res.status === 'EXACT') {
        priceHint = res.isUniformRate
          ? ` (CTV: ${money(res.minNightRate)}/đêm)`
          : ` (CTV: ${money(res.minNightRate)}–${money(res.maxNightRate)}/đêm)`;
      } else if (res.status === 'BLACKOUT_DATES') {
        priceHint = ' (Ngày loại trừ khuyến mãi)';
      } else if (res.status === 'MIN_STAY_NOT_MET') {
        priceHint = ` (${res.reason || `Yêu cầu tối thiểu ${res.requiredMinNights || 2} đêm`})`;
      } else if (res.status === 'PARTIAL') {
        priceHint = ` (Thiếu giá ${res.missingDates.length}/${res.totalNights} đêm)`;
      } else if (res.status === 'CONFLICT') {
        priceHint = ' (Mâu thuẫn giá — liên hệ Sales)';
      } else if (res.status === 'EXPIRED_PROGRAM') {
        priceHint = ' (Chương trình hết hiệu lực)';
      } else if (res.status === 'INVALID_DATES') {
        priceHint = ' (Kiểm tra lại ngày nhận - trả)';
      }
      const o = el('option', `${displayOptionName}${priceHint}`);
      o.value = String(idx);
      if (ro.rawMarketLabel || ro.marketLabel) o.setAttribute('data-market', ro.rawMarketLabel || ro.marketLabel);
      sRoom.append(o);

      // Mục 15 & Mục 11: Exclude main room (index + canonical name) and group extra rooms by program (1 program header/group)
      const roKey = canonicalRoomKey(ro.room);
      const groupName = ro.programDisplayTitle || ro.program || 'Chương trình áp dụng';
      if (idx !== st.roomIdx && roKey !== mainRoomKey && res.status === 'EXACT' && !seenExtraKeys.has(`${roKey}::${groupName}::${ro.marketCode || ro.market || ''}`)) {
        seenExtraKeys.add(`${roKey}::${groupName}::${ro.marketCode || ro.market || ''}`);
        if (!extraGroups.has(groupName)) extraGroups.set(groupName, []);
        extraGroups.get(groupName).push({ ro, idx, res });
      }
    });

    if (extraGroups.size > 0) {
      multiRoomWrap.hidden = false;
      const mHead = el('p', 'Chọn thêm hạng phòng khác:', 'p4note tt-qb-multi-head');
      multiRoomWrap.append(mHead);

      for (const [groupName, items] of extraGroups.entries()) {
        const grpBox = el('div', undefined, 'tt-qb-extra-group');
        grpBox.setAttribute('data-tt-extra-group', groupName);
        grpBox.append(el('p', groupName, 'tt-qb-extra-group-title'));

        const mList = el('div', undefined, 'tt-qb-multi-list');
        const isExpanded = st.expandedExtraGroups.has(groupName);
        const visibleCount = isExpanded ? items.length : Math.min(items.length, EXTRA_ROOMS_DEFAULT_VISIBLE);

        items.forEach(({ ro, idx, res }, itemPos) => {
          const lbl = el('label', undefined, 'tt-qb-multi-chip');
          lbl.setAttribute('data-tt-extra-room-row', '1');
          if (itemPos >= visibleCount) lbl.hidden = true;
          const cb = el('input');
          cb.type = 'checkbox';
          cb.checked = st.selectedIndices.has(idx);
          cb.onchange = () => {
            if (cb.checked) st.selectedIndices.add(idx);
            else st.selectedIndices.delete(idx);
            recalc(false);
          };
          const roomNameEl = el('span', cleanRoomNameForQuote(ro.room), 'tt-qb-multi-room-name');
          const roomPriceEl = el('span', `${money(res.minNightRate + st.markupPerNight)}/đêm`, 'tt-qb-multi-room-price');
          lbl.append(cb, roomNameEl, roomPriceEl);
          mList.append(lbl);
        });
        grpBox.append(mList);

        if (items.length > EXTRA_ROOMS_DEFAULT_VISIBLE) {
          const moreCount = items.length - EXTRA_ROOMS_DEFAULT_VISIBLE;
          const expandBtn = btn(
            isExpanded ? 'Thu gọn hạng phòng ↑' : `Xem thêm hạng phòng ↓ (${moreCount})`,
            () => {
              if (st.expandedExtraGroups.has(groupName)) st.expandedExtraGroups.delete(groupName);
              else st.expandedExtraGroups.add(groupName);
              syncRoomDropdownLabels();
            },
            'tt-qb-extra-expand-btn'
          );
          expandBtn.setAttribute('data-tt-extra-expand', '1');
          grpBox.append(expandBtn);
        }
        multiRoomWrap.append(grpBox);
      }
    } else {
      multiRoomWrap.hidden = true;
    }
    sRoom.value = curVal;
  };
  lRoom.append(sRoom);
  row1.append(lProg, lRoom);

  const row2 = el('div', undefined, 'tt-qb-row2-t27');
  row2.setAttribute('data-tt-stay-row', '2');

  // Unified 1-box DateRangePicker (Mục 1) keeping 2 sr-only proxy <input type="date"> for v6.6 compatibility
  const lDates = el('div', undefined, 'tt-qb-field-v68 tt-qb-date-field');
  lDates.setAttribute('data-tt-quote-date-box', '1');
  lDates.append(el('span', 'Ngày nhận – trả phòng'));
  const datePickerHost = el('div');
  lDates.append(datePickerHost);

  const initNightsValid = calcNights(st.fromDate, st.toDate) > 0;
  const datePicker = mountDateRangePicker(datePickerHost, {
    fromDate: st.fromDate,
    toDate: initNightsValid ? st.toDate : '',
    fromInputAttrs: { 'data-tt-quote-from': '1' },
    toInputAttrs: { 'data-tt-quote-to': '1' },
    doc: document,
    onChange: ({ fromDate, toDate }) => {
      st.fromDate = fromDate;
      st.toDate = toDate;
      recalc(true);
      if (!confirmPanel.hidden) {
        if (calcNights(st.fromDate, st.toDate) > 0) openConfirmBookingStep();
        else confirmPanel.hidden = true;
      }
    }
  });
  const iFrom = datePicker.fromInput;
  const iTo = datePicker.toInput;
  if (!initNightsValid) {
    iTo.value = st.toDate;
  }

  // Same-row 3-column pax bar (Phòng/villa + Người lớn + Trẻ em)
  const paxRow = el('div', undefined, 'tt-qb-pax-row');
  const lRooms = el('label', undefined, 'tt-qb-field-v68');
  lRooms.append(el('span', 'Phòng/villa'));
  const iRooms = el('input'); iRooms.type = 'number'; iRooms.min = '1'; iRooms.max = '20'; iRooms.value = String(st.rooms);
  lRooms.append(iRooms);

  const lAdults = el('label', undefined, 'tt-qb-field-v68');
  lAdults.append(el('span', 'Người lớn'));
  const iAdults = el('input'); iAdults.type = 'number'; iAdults.min = '1'; iAdults.max = '40'; iAdults.value = String(st.adults);
  lAdults.append(iAdults);

  const lKids = el('label', undefined, 'tt-qb-field-v68');
  lKids.append(el('span', 'Trẻ em'));
  const iKids = el('input'); iKids.type = 'number'; iKids.min = '0'; iKids.max = '20'; iKids.value = String(st.children);
  lKids.append(iKids);
  paxRow.append(lRooms, lAdults, lKids);

  // Conditional Child Ages field (ONLY visible when children > 0; keeps placeholder matching "trẻ em")
  const lAges = el('label', undefined, 'tt-qb-field-v68 is-full');
  lAges.setAttribute('data-tt-quote-child-ages-wrap', '1');
  lAges.append(el('span', 'Tuổi bé / Ngày sinh'));
  const iAges = el('input');
  iAges.type = 'text';
  iAges.placeholder = `Tuổi trẻ em / ngày sinh · ${CHILD_AGE_INPUT_PLACEHOLDER}`;
  iAges.value = st.childAges;
  iAges.setAttribute('data-tt-quote-child-ages-input', '1');
  const agesHint = el('span', CHILD_AGE_INPUT_HINT, 'p4note');
  const agesPublicNote = el('span', '', 'p4note');
  agesPublicNote.setAttribute('data-tt-quote-child-ages-public', '1');
  agesPublicNote.hidden = true;
  const agesError = el('div', '', 'p4note tt-qb-child-ages-error');
  agesError.style.color = '#B91C1C';
  agesError.setAttribute('role', 'alert');
  agesError.setAttribute('data-tt-quote-child-ages-error', '1');
  agesError.hidden = true;
  const childBfWrap = el('div', undefined, 'tt-qb-child-bf-wrap');
  childBfWrap.setAttribute('data-tt-child-breakfast-wrap', '1');
  childBfWrap.hidden = true;
  const childBfLabel = el('span', '');
  const childBfSelect = el('select');
  childBfSelect.setAttribute('data-tt-child-breakfast-select', '1');
  childBfSelect.onchange = () => {
    st.childBreakfastChoice = childBfSelect.value || 'unconfirmed';
    recalc(false);
  };
  childBfWrap.append(childBfLabel, childBfSelect);
  const promoteAdultBtn = btn('Chuyển sang Người lớn', () => {
    resolveChildAges({ autoPromoteAdults: true });
    recalc(false);
  }, 'action soft');
  promoteAdultBtn.setAttribute('data-tt-promote-adult', '1');
  promoteAdultBtn.hidden = true;
  lAges.append(iAges, agesHint, agesPublicNote, promoteAdultBtn, agesError, childBfWrap);
  lAges.hidden = st.children <= 0;

  // #4, #10 & T21-M21B: parse the shared box on check-in date. Auto-promote >= 12 years old to Adults
  // on initial load, onchange, onblur, or 1-click button (never destructively mutating mid-keystroke).
  const resolveChildAges = ({ autoPromoteAdults = false } = {}) => {
    if (st.children <= 0) {
      clearChildAgesIfZero(0, st);
      st.childAges = '';
      st.childAgesPublic = [];
      st.childAgesBlocked = false;
      iAges.value = '';
      promoteAdultBtn.hidden = true;
    }
    const res = parseChildAgesAndBirthdates(st.childAges, {
      expectedCount: st.children,
      checkInDate: st.fromDate
    });
    const hasAdultAged = Boolean(res.ok && Array.isArray(res.childAgesEntries) && res.childAgesEntries.some((e) => e.age >= 12));
    if (hasAdultAged && autoPromoteAdults) {
      const promoted = res.childAgesEntries.filter((e) => e.age >= 12);
      const remaining = res.childAgesEntries.filter((e) => e.age < 12);
      st.adults = Math.max(1, Number(st.adults || 1)) + promoted.length;
      st.children = remaining.length;
      iAdults.value = String(st.adults);
      iKids.value = String(st.children);
      st.childAges = remaining.map((e) => e.rawToken || String(e.age)).join(', ');
      iAges.value = st.childAges;
      lAges.hidden = st.children <= 0;
      st.childAgesPublic = remaining.map((e) => e.age);
      st.childAgesBlocked = false;
      promoteAdultBtn.hidden = true;
      st.autoPromotedAdultNotice = `Đã tự động chuyển ${promoted.length} khách từ 12 tuổi trở lên sang Người lớn (tổng ${st.adults} NL${st.children > 0 ? `, ${st.children} TE` : ''}).`;
      agesError.textContent = '';
      agesError.hidden = true;
      iAges.setAttribute('aria-invalid', 'false');
      const pubLabelAfter = formatPublicChildAgesLabel(st.childAgesPublic);
      agesPublicNote.textContent = pubLabelAfter
        ? `${st.autoPromotedAdultNotice} Báo giá gửi khách chỉ ghi tuổi: ${pubLabelAfter} (không ghi ngày sinh).`
        : st.autoPromotedAdultNotice;
      agesPublicNote.hidden = false;
      statLine.textContent = st.autoPromotedAdultNotice;
      return { ok: true, childAgesPublic: [...st.childAgesPublic], childAgesEntries: remaining, errors: [], promotedCount: promoted.length };
    }
    st.childAgesPublic = res.ok ? [...res.childAgesPublic] : [];
    st.childAgesBlocked = !res.ok;
    promoteAdultBtn.hidden = !hasAdultAged;
    const errText = res.ok ? '' : res.errors.join(' ');
    agesError.textContent = errText;
    agesError.hidden = !errText;
    iAges.setAttribute('aria-invalid', errText ? 'true' : 'false');
    const pubLabel = res.ok ? formatPublicChildAgesLabel(st.childAgesPublic) : '';
    agesPublicNote.textContent = hasAdultAged
      ? `Khách từ 12 tuổi trở lên tính như Người lớn — rời ô hoặc bấm "Chuyển sang Người lớn" để tự động cập nhật.${pubLabel ? ` (${pubLabel})` : ''}`
      : (pubLabel ? `Báo giá gửi khách chỉ ghi tuổi: ${pubLabel} (không ghi ngày sinh).` : '');
    agesPublicNote.hidden = !agesPublicNote.textContent;
    return res;
  };

  row2.append(lDates, paxRow);
  grid.append(row1, row2, lAges);

  const priceBox = el('div', undefined, 'tt-ctv-private-price');
  priceBox.setAttribute('data-tt-ctv-private-box', '1');
  const ctvLine = el('p', '', 'tt-ctv-cost-line');
  const markupField = el('div', undefined, 'tt-qb-field-v68');
  markupField.append(el('span', 'Cộng lãi / đêm phòng'));
  const markupHost = el('div');
  markupField.append(markupHost);

  const markupInputCtrl = mountCurrencyMarkupInput(markupHost, {
    value: st.markupPerNight,
    presets: MARKUP_PRESETS_ROOM,
    showPresets: true,
    allowEmpty: false,
    placeholder: '0đ',
    ariaLabel: 'Cộng lãi mỗi đêm phòng',
    inputAttrs: { 'data-tt-quote-markup': '1' },
    doc: document,
    onChange: (val) => {
      st.markupPerNight = Number(val || 0);
      st.customClientTotal = '';
      iClientPrice.value = '';
      syncRoomDropdownLabels();
      recalc(false);
    }
  });

  const lClient = el('label', undefined, 'tt-qb-field-v68');
  lClient.append(el('span', 'Giá bán cho khách (tổng cả chuyến)'));
  const iClientPrice = el('input');
  iClientPrice.type = 'text';
  iClientPrice.inputMode = 'numeric';
  iClientPrice.placeholder = 'Tự tính theo giá CTV + lãi';
  iClientPrice.value = st.customClientTotal ? formatVndNumberDots(parseVndInput(st.customClientTotal)) : '';
  const iClientPriceErr = el('span', '', 'p4note');
  iClientPriceErr.style.color = '#B91C1C';
  iClientPriceErr.hidden = true;
  const clientPriceVndCtrl = bindVndMoneyInput(iClientPrice, {
    allowEmpty: true,
    errorEl: iClientPriceErr,
    attachInputListener: false
  });
  lClient.append(iClientPrice, iClientPriceErr);
  priceBox.append(ctvLine, markupField, lClient);

  const stayBgCodeBanner = el('div', undefined, 'tt-qb-bg-code-banner');
  stayBgCodeBanner.setAttribute('data-tt-stay-bg-code-banner', '1');
  stayBgCodeBanner.hidden = true;
  const stayBgCodeLabel = el('strong', '');
  stayBgCodeLabel.setAttribute('data-tt-stay-bg-code', '1');
  const stayBgCodeNote = el('span', BG_CODE_TRACEABILITY_NOTE, 'tt-qb-bg-code-note');
  stayBgCodeNote.setAttribute('data-tt-stay-bg-note', '1');
  stayBgCodeBanner.append(stayBgCodeLabel, stayBgCodeNote);

  const previewLabel = el('label', undefined, 'tt-qb-field-v68 tt-qb-preview-field');
  previewLabel.setAttribute('data-tt-quote-preview-wrap', '1');
  previewLabel.append(el('span', 'Báo giá gửi khách'));
  const salesQrHost = el('div', undefined, 'tt-sales-quote-qr-host');
  salesQrHost.setAttribute('data-stay-sales-qr-host', '1');
  let staySalesQrCtrl = null;

  const previewArea = el('textarea');
  previewArea.rows = 11;
  previewArea.setAttribute('data-tt-quote-preview-area', '1');
  previewLabel.append(salesQrHost, previewArea);

  import('../utils/OpsVietQr.js')
    .then(({ mountSalesOptInQrControl }) => {
      if (!previewLabel.contains(salesQrHost)) return;
      staySalesQrCtrl = mountSalesOptInQrControl({
        container: salesQrHost,
        doc: document,
        touchpoint: 'stay_quote',
        getReferenceCode: () => quoteShareStateRef.quoteCode || '',
        getMaxAmount: () => {
          const vm = currentQuoteState?.vm;
          return Math.max(0, Math.round(Number(vm?.grandTotal ?? vm?.roomTotal ?? 0) || 0));
        }
      });
    })
    .catch(() => {});

  const statLine = el('p', '', 'p4note');
  statLine.setAttribute('role', 'status');

  const surchargeLockBanner = el('div', '', 'p4note tt-qb-surcharge-lock-banner');
  surchargeLockBanner.setAttribute('data-tt-surcharge-lock-banner', '1');
  surchargeLockBanner.setAttribute('role', 'alert');
  surchargeLockBanner.style.color = '#B91C1C';
  surchargeLockBanner.style.fontWeight = '600';
  surchargeLockBanner.hidden = true;

  const quoteShareStateRef = {
    shareToken: '',
    codeShareToken: '',
    quoteCode: '',
    shareUrl: '',
    status: '',
    version: 0,
    quoteVersion: 0,
    expiresAt: '',
    publishedFingerprint: '',
    issuedFingerprint: '',
    pendingClientRequestId: ''
  };
  let inFlightCodeIssue = null;

  const syncStayQuoteCodeBadge = (codeOverride = '') => {
    const candidate = isValidBgQuoteCode(codeOverride)
      ? String(codeOverride).trim().toUpperCase()
      : (isValidBgQuoteCode(quoteShareStateRef.quoteCode) ? String(quoteShareStateRef.quoteCode).trim().toUpperCase() : '');
    if (candidate) {
      quoteShareStateRef.quoteCode = candidate;
      stayBgCodeLabel.textContent = `Mã báo giá: ${candidate}`;
      stayBgCodeNote.textContent = BG_CODE_TRACEABILITY_NOTE;
      stayBgCodeBanner.hidden = false;
    } else {
      stayBgCodeLabel.textContent = '';
      stayBgCodeBanner.hidden = true;
    }
  };

  const hasQuoteAuthOrTransport = () => {
    if (quoteShareOptions && (typeof quoteShareOptions.getToken === 'function' || typeof quoteShareOptions.transport === 'function')) {
      return true;
    }
    try {
      const u = globalThis?.window?.__ttCurrentAuthUser || globalThis?.window?.firebaseAuth?.currentUser || null;
      if (u && typeof u.getIdToken === 'function') return true;
      if (typeof globalThis?.window?.__ttGetFirebaseIdToken === 'function') return true;
      if (globalThis?.window?.__ttHasEdgeSession === true) return true;
      const role = String(globalThis?.window?.__ttSessionRole || globalThis?.sessionStorage?.getItem('tt_access_mode') || '').trim();
      if (role) return true;
      const quickCode = String(
        globalThis?.sessionStorage?.getItem('ctv_access_code')
        || globalThis?.localStorage?.getItem('ctv_access_code')
        || globalThis?.sessionStorage?.getItem('tt_p4_access_code')
        || globalThis?.localStorage?.getItem('tt_p4_access_code')
        || ''
      ).trim();
      if (quickCode) return true;
      if (authState && (authState.unlocked === true || authState.mode === 'quick_code' || authState.source === 'access_code' || authState.hasEdgeSession === true)) {
        return true;
      }
      const docCookie = String(globalThis?.document?.cookie || '');
      if (/(?:^|;\s*)tt_ctv_sess=/.test(docCookie)) return true;
    } catch (_) {}
    return false;
  };

  const getSingleQuoteInternalMeta = () => {
    const vm = currentQuoteState?.vm || null;
    const stayEval = currentQuoteState?.stayEval || null;
    const ro = currentQuoteState?.ro || roomOptions[st.roomIdx] || roomOptions[0];
    const extras = Array.isArray(currentQuoteState?.extraRoomModels) ? currentQuoteState.extraRoomModels : [];
    const baseCtvTotal = stayEval?.status === 'EXACT' && Number.isFinite(Number(currentQuoteState?.ctvTotal))
      ? Math.round(Number(currentQuoteState.ctvTotal))
      : null;
    const clientSellingTotal = vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal)
      ? vm.grandTotal
      : (vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) ? vm.roomTotal : null);
    const roomsMeta = [];
    if (ro?.room) {
      roomsMeta.push({
        roomName: cleanRoomNameForQuote(ro.room) || ro.room,
        qty: Math.max(1, Number(st.rooms) || 1),
        nights: Math.max(1, Number(vm?.nights) || calcNights(st.fromDate, st.toDate) || 1),
        programTitle: ro.program || '',
        roomCtvTotal: baseCtvTotal
      });
    }
    for (const ex of extras) {
      const evm = ex?.vm;
      if (!evm?.roomName) continue;
      roomsMeta.push({
        roomName: cleanRoomNameForQuote(evm.roomName) || evm.roomName,
        qty: Math.max(1, Number(evm.rooms) || 1),
        nights: Math.max(1, Number(evm.nights) || 1),
        programTitle: evm.programTitle || ''
      });
    }
    const authUser = authState?.user || authState || globalThis?.window?.__ttCurrentAuthUser || null;
    const authProfile = authState?.profile || globalThis?.window?.__ttAuthProfile || null;
    const hotelNameFinal = formatHotelTitleOnce(vm?.hotelName || hotelLabel, vm?.stars);
    return {
      hotelId: String(hotel?.id || ''),
      baseCtvTotal,
      clientSellingTotal,
      adults: Math.max(0, Number(st.adults) || 0),
      children: Math.max(0, Number(st.children) || 0),
      // PII firewall (#4): integer ages only — never the birthdate text.
      childAges: (st.childAgesPublic || []).join(','),
      childAgesPublic: [...(st.childAgesPublic || [])],
      ctvUid: String(authUser?.uid || ''),
      ctvName: String(authProfile?.name || authUser?.displayName || authUser?.name || ''),
      ctvEmail: String(authUser?.email || ''),
      ctvProfileCode: String(authProfile?.profileCode || authProfile?.ctvCode || ''),
      rooms: roomsMeta,
      hotels: [{
        hotelId: String(hotel?.id || ''),
        hotelName: hotelNameFinal,
        fromDate: st.fromDate || '',
        toDate: st.toDate || '',
        nights: Math.max(0, Number(vm?.nights) || calcNights(st.fromDate, st.toDate) || 0),
        baseCtvTotal,
        clientSellingTotal,
        rooms: roomsMeta
      }]
    };
  };

  const ensureSingleQuoteCode = async () => {
    if (!currentQuoteState?.vm) return { ok: false, offline: false, quoteCode: '' };
    const snap = getSingleQuoteShareSnapshot();
    const internalMeta = getSingleQuoteInternalMeta();
    const fpSnap = { ...snap, quoteText: String(snap.quoteText || '').replace(/\n?^Mã báo giá:\s*BG\d{6,}[^\r\n]*/gim, '').trim() };
    const fp = createQuoteDraftFingerprint(fpSnap) + `|${internalMeta.baseCtvTotal ?? ''}`;
    if (quoteShareStateRef.quoteCode && quoteShareStateRef.issuedFingerprint === fp) {
      return {
        ok: true,
        offline: false,
        quoteCode: quoteShareStateRef.quoteCode,
        shareToken: quoteShareStateRef.codeShareToken || quoteShareStateRef.shareToken,
        quoteVersion: quoteShareStateRef.quoteVersion || quoteShareStateRef.version || 1,
        reused: true
      };
    }
    if (inFlightCodeIssue) return inFlightCodeIssue;
    const idempotencyKey = createQuoteCodeIdempotencyKey(fp);
    inFlightCodeIssue = issueQuoteCode({
      snapshot: snap,
      internalMeta,
      idempotencyKey,
      existingQuoteCode: quoteShareStateRef.quoteCode || '',
      existingShareToken: quoteShareStateRef.codeShareToken || quoteShareStateRef.shareToken || '',
      draftFingerprint: fp,
      ...(quoteShareOptions || {})
    }).then((res) => {
      if (res?.ok && res.quoteCode) {
        quoteShareStateRef.quoteCode = res.quoteCode;
        if (res.shareToken) quoteShareStateRef.codeShareToken = res.shareToken;
        quoteShareStateRef.quoteVersion = res.quoteVersion || 1;
        quoteShareStateRef.issuedFingerprint = fp;
        syncStayQuoteCodeBadge(res.quoteCode);
      }
      return res;
    }).finally(() => {
      inFlightCodeIssue = null;
    });
    return inFlightCodeIssue;
  };

  // Mục 20.1 B & v6.8.29 #9.3: Copy Zalo STRICTLY copies text ONLY (Primary CTA #2)
  const copyBtn = btn('Sao chép gửi khách', async () => {
    if (copyBtn.disabled || currentQuoteState?.vm?.hasUnconfirmedMandatorySurcharge || currentQuoteState?.vm?.blockQuoteActions) {
      if (currentQuoteState?.vm?.hasUnconfirmedMandatorySurcharge) {
        statLine.textContent = currentQuoteState.vm.unconfirmedReason || 'Cần Sales kiểm phụ thu';
      }
      return;
    }
    const { finalText, codeRes } = await copyQuoteWithBgCode({
      getCleanText: () => stripPhonesFromQuoteText(previewArea.value),
      ensureCode: ensureSingleQuoteCode,
      onCopy: typeof onCopy === 'function' ? onCopy : null
    });
    if (codeRes?.ok && codeRes.quoteCode) {
      previewArea.value = finalText;
      syncStayQuoteCodeBadge(codeRes.quoteCode);
      statLine.textContent = `Đã sao chép báo giá gửi khách (${codeRes.quoteCode} — đã ẩn giá CTV). Dán thẳng vào Zalo khách nhé.`;
    } else if (codeRes?.offline) {
      previewArea.value = finalText;
      statLine.textContent = OFFLINE_COPY_NOTICE;
    } else {
      previewArea.value = finalText;
      statLine.textContent = 'Đã sao chép báo giá gửi khách (đã ẩn giá CTV). Dán thẳng vào Zalo khách nhé.';
    }
  }, 'action p4primary tt-quote-cta-primary');
  copyBtn.setAttribute('data-tt-copy-quote-zalo', '1');
  copyBtn.setAttribute('aria-label', 'Sao chép báo giá gửi khách');

  const openStayPdfPreview = (overridePaymentQr = null) => {
    if (!currentQuoteState?.vm || pdfBtn.disabled || currentQuoteState.vm.hasUnconfirmedMandatorySurcharge || currentQuoteState.vm.blockQuoteActions) {
      if (currentQuoteState?.vm?.hasUnconfirmedMandatorySurcharge) {
        statLine.textContent = currentQuoteState.vm.unconfirmedReason || 'Cần Sales kiểm phụ thu';
      }
      return;
    }
    const activeQr = (overridePaymentQr && overridePaymentQr.enabled) ? overridePaymentQr : (staySalesQrCtrl?.getPaymentQr?.() || null);
    openPdfBrandPreviewModal({
      title: `Xem trước & Tải PDF · ${hotelLabel || 'Báo giá nghỉ dưỡng'}`,
      initialBranding,
      onSaveBranding,
      doc: document,
      buildDocumentFn: (branding, d) => buildStayQuotePdfDocument({
        vm: currentQuoteState.vm,
        policies: currentQuoteState.policies,
        extraRoomModels: currentQuoteState.extraRoomModels,
        branding,
        paymentQr: activeQr,
        quoteCode: quoteShareStateRef.quoteCode || '',
        doc: d
      }),
      exportFn: (branding) => exportStayQuotePdf({
        vm: currentQuoteState.vm,
        policies: currentQuoteState.policies,
        extraRoomModels: currentQuoteState.extraRoomModels,
        branding,
        paymentQr: activeQr,
        quoteCode: quoteShareStateRef.quoteCode || '',
        doc: document,
        onStatus: (msg) => { statLine.textContent = msg; }
      })
    });
  };

  const pdfBtn = btn('Xuất PDF', openStayPdfPreview, 'action soft tt-quote-cta-secondary');
  pdfBtn.setAttribute('data-tt-export-quote-pdf', '1');
  pdfBtn.setAttribute('aria-label', 'Xuất báo giá PDF');

  const getSingleQuoteShareSnapshot = () => {
    const vm = currentQuoteState?.vm || null;
    const pol = currentQuoteState?.policies || { includes: [], childrenAndSurcharges: [], conditions: [] };
    const extras = Array.isArray(currentQuoteState?.extraRoomModels) ? currentQuoteState.extraRoomModels : [];
    const activeBrand = normalizePdfBranding(initialBranding || readLocalPdfBranding());
    const customBrandName = stripPhonesFromQuoteText(activeBrand.mode === 'custom' ? activeBrand.brandName : '');

    let senderName = '';
    try {
      const rawSender = globalThis.window?.localStorage?.getItem('tt_ctv_sender_info');
      if (rawSender) {
        const parsedSender = JSON.parse(rawSender);
        senderName = stripPhonesFromQuoteText(String(parsedSender?.name || '').trim());
      }
    } catch (_) {}

    const cleanRoom = cleanRoomNameForQuote(vm?.roomName) || vm?.roomName || '';
    const loc = [vm?.address, vm?.province].filter(Boolean).join(' · ');
    const dateRangeLabel = (vm?.fromDate && vm?.toDate && Number(vm?.nights) > 0)
      ? `${viDate(vm.fromDate)} – ${viDate(vm.toDate)} (${vm.nights} đêm)`
      : '';
    const paxSummary = vm ? formatGuestSummaryLine(vm) : '';
    const pricingLines = vm ? formatPublicPricingLines(vm) : [];
    const hasValidStayPrice = Boolean(
      vm
      && vm.showRoomTotal === true
      && !vm.hasUnconfirmedMandatorySurcharge
      && !vm.blockQuoteActions
      && (
        (vm.showGrandTotal && Number.isSafeInteger(vm.grandTotal) && vm.grandTotal > 0)
        || (Number.isSafeInteger(vm.roomTotal) && vm.roomTotal > 0)
      )
    );
    const grandTotalVal = hasValidStayPrice
      ? (vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal) ? vm.grandTotal : vm.roomTotal)
      : null;
    const displayGrandTotal = grandTotalVal !== null ? money(grandTotalVal) : '';
    const safeAlbumUrl = extractSafeCustomerAlbumUrl(
      detail?.albumUrl,
      hotel?.albumUrl,
      activeMediaDoc?.sourceUrl,
      activeMediaDoc?.albumUrl
    );

    const roomsList = [];
    if (cleanRoom) {
      roomsList.push({
        roomName: cleanRoom,
        qty: Math.max(1, Number(vm?.rooms) || 1),
        nights: Math.max(1, Number(vm?.nights) || 1),
        summary: pricingLines.join(' | ')
      });
    }
    for (const ex of extras) {
      const evm = ex?.vm;
      if (!evm?.showRoomTotal) continue;
      const eName = cleanRoomNameForQuote(evm.roomName) || evm.roomName;
      if (!eName) continue;
      roomsList.push({
        roomName: eName,
        qty: Math.max(1, Number(evm.rooms) || 1),
        nights: Math.max(1, Number(evm.nights) || 1),
        summary: formatExtraRoomLine(ex).replace(/^-\s*/, '')
      });
    }

    return stripBirthdatePiiForPublic({
      quoteType: 'hotel',
      previewTitle: customBrandName || 'Báo giá du lịch',
      brandName: customBrandName,
      brandHotline: '',
      hotelName: formatHotelTitleOnce(vm?.hotelName || hotelLabel, vm?.stars),
      programTitle: vm?.programDisplayTitle || vm?.programTitle || '',
      programDisplayTitle: vm?.programDisplayTitle || vm?.programTitle || '',
      rawMarketLabel: vm?.rawMarketLabel || '',
      marketLabel: vm?.marketLabel || '',
      address: loc,
      fromDate: vm?.fromDate || '',
      toDate: vm?.toDate || '',
      nights: Math.max(0, Number(vm?.nights) || 0),
      dateRangeLabel,
      paxSummary,
      roomsSummary: cleanRoom,
      rooms: roomsList,
      pricingLines,
      includes: Array.isArray(pol.includes) ? pol.includes.map(normalizeMoneyDisplay) : [],
      childPolicies: Array.isArray(pol.childrenAndSurcharges) ? pol.childrenAndSurcharges.map(normalizeMoneyDisplay) : [],
      grandTotal: grandTotalVal,
      roomTotal: hasValidStayPrice ? vm.roomTotal : null,
      displayGrandTotal,
      canFinalizeClientQuote: hasValidStayPrice,
      quoteText: stripPhonesFromQuoteText(previewArea.value),
      disclaimer: 'Chưa giữ phòng, vui lòng xác nhận với Sales tại thời điểm đặt.',
      senderName,
      senderPhone: '',
      albumUrl: safeAlbumUrl || '',
      ...(staySalesQrCtrl?.getPaymentQr?.() ? { paymentQr: staySalesQrCtrl.getPaymentQr() } : {})
    });
  };

  const shareLinkBtn = btn('Gửi link', () => {
    if (!currentQuoteState?.vm || shareLinkBtn.disabled || currentQuoteState.vm.hasUnconfirmedMandatorySurcharge || currentQuoteState.vm.blockQuoteActions) {
      if (currentQuoteState?.vm?.hasUnconfirmedMandatorySurcharge) {
        statLine.textContent = currentQuoteState.vm.unconfirmedReason || 'Cần Sales kiểm phụ thu';
      }
      return;
    }
    openQuoteShareSheet({
      doc: document,
      getSnapshot: getSingleQuoteShareSnapshot,
      getInternalMeta: getSingleQuoteInternalMeta,
      onDownloadPdf: openStayPdfPreview,
      stateRef: quoteShareStateRef,
      ...(quoteShareOptions || {})
    });
  }, 'action soft tt-qb-share-link-btn tt-quote-cta-secondary');
  shareLinkBtn.setAttribute('data-tt-share-quote-link', '1');
  shareLinkBtn.setAttribute('aria-label', 'Gửi link báo giá');

  const addToCartBtn = btn('Thêm giỏ hàng', () => {
    if (addToCartBtn.disabled) return;
    const nightsCount = calcNights(st.fromDate, st.toDate);
    if (nightsCount <= 0) {
      statLine.textContent = 'Vui lòng chọn ngày trả phòng sau ngày nhận phòng trước khi thêm vào giỏ.';
      return;
    }
    const ro = currentQuoteState?.ro || roomOptions[st.roomIdx] || roomOptions[0];
    const vm = currentQuoteState?.vm || null;
    const confirmedAmount = (vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal) && vm.grandTotal > 0)
      ? vm.grandTotal
      : ((vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) && vm.roomTotal > 0) ? vm.roomTotal : null);
    const hasConfirmedPrice = Boolean(confirmedAmount && !vm?.hasUnconfirmedMandatorySurcharge);
    const scopeKey = resolveServiceCartScopeKey(authState?.user || authState || null);
    const roomsCount = Math.max(1, Number(st.rooms) || 1);
    const added = addServiceToSharedCart({
      serviceType: 'hotel',
      productId: hotel?.id || '',
      productName: hotel?.fullHotelName || hotel?.hotelName || hotelLabel || 'Khách sạn',
      programName: ro?.programDisplayTitle || ro?.program || '',
      roomOrVariant: ro?.room || '',
      checkIn: st.fromDate,
      checkOut: st.toDate,
      nights: nightsCount,
      qty: roomsCount,
      adults: st.adults,
      children: st.children,
      childAgesText: (st.childAgesPublic || []).join(', '),
      paxSummary: `${roomsCount} phòng · ${st.adults} NL${st.children ? `, ${st.children} TE` : ''}`,
      unitPriceVnd: hasConfirmedPrice ? Math.round(confirmedAmount / roomsCount) : null,
      totalVnd: hasConfirmedPrice ? confirmedAmount : null,
      priceConfirmed: hasConfirmedPrice,
      priceStatusLabel: hasConfirmedPrice ? '' : 'Cần Sales kiểm',
      quoteCode: quoteShareStateRef.quoteCode || '',
      summaryText: previewArea.value || ''
    }, { scopeKey });
    statLine.textContent = `Đã thêm "${added.productName}" vào giỏ dịch vụ (${added.priceConfirmed ? money(added.totalVnd) : 'Cần Sales kiểm'}).`;
  }, 'action soft tt-add-to-cart-btn tt-quote-cta-cart');
  addToCartBtn.setAttribute('data-tt-add-to-cart', 'hotel');
  addToCartBtn.setAttribute('aria-label', 'Thêm vào giỏ dịch vụ');

  // Mục 20.1 B: Explicit "Chốt đơn & gửi Sales" confirmation flow with roomsCount, nightsCount, quotedRoomNights, orderIntent
  const confirmPanel = el('div', undefined, 'tt-qb-confirm-panel');
  confirmPanel.setAttribute('data-tt-confirm-booking-panel', '1');
  confirmPanel.hidden = true;

  const openConfirmBookingStep = () => {
    if (confirmBookingBtn.disabled || currentQuoteState?.vm?.hasUnconfirmedMandatorySurcharge || currentQuoteState?.vm?.blockQuoteActions) {
      if (currentQuoteState?.vm?.hasUnconfirmedMandatorySurcharge) {
        statLine.textContent = currentQuoteState.vm.unconfirmedReason || 'Cần Sales kiểm phụ thu';
      }
      return;
    }
    const nightsCount = calcNights(st.fromDate, st.toDate);
    if (nightsCount <= 0) {
      statLine.textContent = 'Vui lòng chọn ngày trả phòng sau ngày nhận phòng trước khi chốt đơn.';
      return;
    }
    if (hasQuoteAuthOrTransport()) {
      ensureSingleQuoteCode().catch(() => {});
    }
    const ro = currentQuoteState?.ro || roomOptions[st.roomIdx] || roomOptions[0];
    const roomsCount = Math.max(1, Number(st.rooms) || 1);
    const quotedRoomNights = roomsCount * nightsCount;
    const vm = currentQuoteState?.vm;
    const isInternalSalesMode = Boolean(
      (typeof isInternalSalesCheckoutActor === 'function' ? isInternalSalesCheckoutActor() : isInternalSalesCheckoutActor)
      && typeof onSalesCheckoutToKlv === 'function'
    );
    if (isInternalSalesMode) {
      const launchKlvCheckout = (issuedCode = '', issuedVer = 1) => {
        const finalQuoteText = issuedCode ? injectQuoteCodeIntoText(previewArea.value, issuedCode) : previewArea.value;
        if (issuedCode) previewArea.value = finalQuoteText;
        const totalVnd = (vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal))
          ? vm.grandTotal
          : (vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) ? vm.roomTotal : 0);
        const unitSell = totalVnd > 0 ? Math.round(totalVnd / Math.max(1, roomsCount * nightsCount)) : null;
        const prefill = {
          orderType: 'BOOKING',
          customerSource: 'company',
          sourceQuoteCode: String(issuedCode || '').trim().toUpperCase(),
          sourceQuoteVersion: issuedVer || 1,
          quotedClientSellingTotal: totalVnd,
          linkedOrderCode: String(quoteShareStateRef.linkedOrderCode || '').trim().toUpperCase(),
          internalNote: finalQuoteText,
          adults: st.adults,
          children: st.children,
          autoSendSupplierEmail: false,
          items: [{
            serviceType: 'hotel',
            facilityId: String(hotel?.id || '').trim(),
            supplierCode: String(hotel?.supplierCode || '').trim(),
            supplierName: hotel?.fullHotelName || hotel?.hotelName || 'Times Travel',
            checkIn: st.fromDate,
            checkOut: st.toDate,
            adults: st.adults,
            children: st.children,
            roomLines: [{
              roomName: ro?.room || '',
              qty: roomsCount,
              nights: nightsCount,
              bedType: 'Double',
              unitSell,
              unitNet: null
            }],
            surcharges: [],
            expanded: true
          }]
        };
        if (dlg.open) dlg.close();
        return onSalesCheckoutToKlv(prefill);
      };
      if (quoteShareStateRef.quoteCode || !hasQuoteAuthOrTransport()) {
        return launchKlvCheckout(quoteShareStateRef.quoteCode || '', quoteShareStateRef.quoteVersion || 1);
      }
      return ensureSingleQuoteCode().then((res) => (
        launchKlvCheckout(res?.ok ? res.quoteCode : '', res?.ok ? (res.quoteVersion || 1) : 1)
      ));
    }
    const totalHint = vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal)
      ? money(vm.grandTotal)
      : (vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) ? `${money(vm.roomTotal)} (tạm tính)` : 'Xác nhận với Sales');

    confirmPanel.replaceChildren();
    confirmPanel.append(
      el('strong', 'Xác nhận chốt đơn & gửi yêu cầu về phòng Sales'),
      el(
        'div',
        `${hotelLabel || 'Khách sạn'} · ${ro?.room || 'Hạng phòng'} · ${viDate(st.fromDate)} – ${viDate(st.toDate)} (${roomsCount} phòng × ${nightsCount} đêm = ${quotedRoomNights} đêm phòng) · Tổng dự kiến: ${totalHint}${isValidBgQuoteCode(quoteShareStateRef.quoteCode) ? ` · Mã BG: ${quoteShareStateRef.quoteCode}` : ''}`
      ),
      ...(isValidBgQuoteCode(quoteShareStateRef.quoteCode)
        ? [el('div', `Mã báo giá ${quoteShareStateRef.quoteCode}: ${BG_CODE_TRACEABILITY_NOTE}.`, 'p4note')]
        : []),
      el('div', 'Chỉ khi bạn bấm "Xác nhận chốt đơn & gửi Sales", đơn mới được tạo và gửi tới Sales phụ trách.', 'p4note')
    );

    const panelActs = el('div', undefined, 'tt-qb-confirm-panel-actions');
    const dispatchConfirmBooking = (issuedCode = '', issuedVer = 1) => {
      const parsedAges = [...(st.childAgesPublic || [])];

      const finalQuoteText = issuedCode ? injectQuoteCodeIntoText(previewArea.value, issuedCode) : previewArea.value;
      if (issuedCode) previewArea.value = finalQuoteText;

      const bookingDetail = {
        demo: hotel?.demo === true,
        hotelPublicId: hotel?.id || '',
        hotelName: hotel?.fullHotelName || hotel?.hotelName || 'Times Travel',
        productKind: 'hotel',
        programKey: ro?.program || '',
        roomName: ro?.room || '',
        roomCount: roomsCount,
        roomsCount,
        nightsCount,
        quotedRoomNights,
        checkIn: st.fromDate,
        checkOut: st.toDate,
        adults: st.adults,
        children: st.children,
        childrenAges: parsedAges,
        // Private order to Sales only (hotel booking email preview). Never part of quote/PDF/Zalo/share.
        childAgesRaw: String(st.childAges || '').trim(),
        orderIntent: 'CONFIRM_BOOKING',
        intent: 'CONFIRM_BOOKING',
        requestKind: 'CONFIRM_BOOKING',
        quoteCode: issuedCode,
        quoteVersion: issuedVer,
        quoteText: finalQuoteText
      };

      const runLegacyDispatch = (modalPayload = null) => {
        const CustomEvCtor = document?.defaultView?.CustomEvent || CustomEvent;
        document.dispatchEvent(new CustomEvCtor('times-request-draft', { detail: bookingDetail }));

        confirmPanel.hidden = true;
        statLine.textContent = `Đã xác nhận chốt đơn${issuedCode ? ` (${issuedCode})` : ''} (${roomsCount} phòng × ${nightsCount} đêm = ${quotedRoomNights} đêm phòng) và chuyển sang Sales.`;

        if (typeof onAskSales === 'function') {
          if (dlg.open) dlg.close();
          onAskSales({
            ...(hotel || {}),
            hotelName: bookingDetail.hotelName,
            roomsCount,
            nightsCount,
            quotedRoomNights,
            orderIntent: 'CONFIRM_BOOKING',
            intent: 'CONFIRM_BOOKING',
            requestKind: 'CONFIRM_BOOKING',
            quoteCode: issuedCode,
            quoteVersion: issuedVer,
            bookingRequest: modalPayload || null,
            prefillStay: {
              fromDate: st.fromDate,
              toDate: st.toDate,
              rooms: roomsCount,
              nights: nightsCount,
              quotedRoomNights,
              adults: st.adults,
              children: st.children,
              roomName: ro?.room || ''
            }
          });
        }
      };

      const modalOpener = typeof openBookingModal === 'function'
        ? openBookingModal
        : openSharedBookingRequestModal;
      const effectiveSalesEmail = String(
        assignedSalesEmail || authState?.assignedSalesEmail || authState?.user?.assignedSalesEmail || authState?.ctvAccount?.assignedSalesEmail || ''
      ).trim();
      const winSalesFallback = globalThis?.window?.__ttActiveSalesList
        || globalThis?.window?.__ttSiteContent?.directory?.staff
        || globalThis?.window?.__ttSiteContent?.publicSales
        || [];
      const effectiveSalesList = Array.isArray(activeSalesList) && activeSalesList.length
        ? activeSalesList
        : (Array.isArray(authState?.activeSalesList) && authState.activeSalesList.length
          ? authState.activeSalesList
          : winSalesFallback);
      const totalVnd = (vm?.showGrandTotal && Number.isSafeInteger(vm?.grandTotal))
        ? vm.grandTotal
        : (vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) ? vm.roomTotal : null);
      let dispatchedOnce = false;
      const guardedDispatch = (payload) => {
        if (dispatchedOnce) return;
        dispatchedOnce = true;
        return runLegacyDispatch(payload);
      };

      modalOpener({
        entryPoint: 'hotel',
        quoteCode: issuedCode,
        productTitle: normalizeHotelPromoTextNfc(`${bookingDetail.hotelName}${ro?.room ? ` · ${ro.room}` : ''}`),
        stayDates: `${viDate(st.fromDate)} – ${viDate(st.toDate)} (${roomsCount} phòng × ${nightsCount} đêm = ${quotedRoomNights} đêm phòng)`,
        paxSummary: `${st.adults} NL${st.children ? `, ${st.children} TE` : ''}${parsedAges.length ? ` (${parsedAges.join(', ')} tuổi)` : ''} · ${roomsCount} phòng`,
        totalVnd,
        assignedSalesEmail: effectiveSalesEmail,
        activeSalesList: effectiveSalesList,
        getAuthToken: async () => (typeof authState?.getToken === 'function' ? String((await authState.getToken()) || '') : ''),
        extraBody: finalQuoteText,
        onSubmit: guardedDispatch,
        onFallback: guardedDispatch
      });
    };

    const submitConfirmBtn = btn('Xác nhận chốt đơn & gửi Sales', () => {
      if (quoteShareStateRef.quoteCode || !hasQuoteAuthOrTransport()) {
        dispatchConfirmBooking(quoteShareStateRef.quoteCode || '', quoteShareStateRef.quoteVersion || 1);
        return;
      }
      return ensureSingleQuoteCode().then((res) => {
        dispatchConfirmBooking(res?.ok ? res.quoteCode : '', res?.ok ? (res.quoteVersion || 1) : 1);
      });
    }, 'action tt-qb-confirm-btn');
    submitConfirmBtn.setAttribute('data-tt-confirm-booking-submit', '1');

    const cancelConfirmBtn = btn('Hủy', () => {
      confirmPanel.hidden = true;
    }, 'action soft');
    cancelConfirmBtn.setAttribute('data-tt-confirm-booking-cancel', '1');

    panelActs.append(cancelConfirmBtn, submitConfirmBtn);
    confirmPanel.append(panelActs);
    confirmPanel.hidden = false;
  };

  const confirmBookingBtn = btn('Chốt đơn & gửi Sales', openConfirmBookingStep, 'action tt-qb-confirm-btn tt-quote-cta-primary');
  confirmBookingBtn.setAttribute('data-tt-confirm-booking-sales', '1');
  confirmBookingBtn.setAttribute('data-tt-booking-entry', 'hotel');

  const switchComboBtn = btn('Tính Combo', () => {
    setModalMode('combo', true);
  }, 'action soft tt-quote-cta-secondary');
  switchComboBtn.setAttribute('data-tt-switch-to-combo', '1');
  switchComboBtn.setAttribute('aria-label', 'Chuyển sang Tính Combo');

  const winRef = document?.defaultView || globalThis.window;
  const mobileComboMq = typeof winRef?.matchMedia === 'function'
    ? winRef.matchMedia('(max-width: 768px)')
    : null;
  const syncSwitchComboLabel = () => {
    switchComboBtn.textContent = 'Tính Combo';
  };
  syncSwitchComboLabel();
  const onSwitchComboViewportChange = () => syncSwitchComboLabel();
  if (mobileComboMq) {
    if (typeof mobileComboMq.addEventListener === 'function') {
      mobileComboMq.addEventListener('change', onSwitchComboViewportChange);
    } else if (typeof mobileComboMq.addListener === 'function') {
      mobileComboMq.addListener(onSwitchComboViewportChange);
    }
  }
  if (typeof winRef?.addEventListener === 'function') {
    winRef.addEventListener('resize', onSwitchComboViewportChange);
  }

  const saveQuoteBtn = btn('Lưu báo giá', async () => {
    if (!hotel || st.childAgesBlocked) return;
    const codeRes = hasQuoteAuthOrTransport() ? await ensureSingleQuoteCode() : { ok: false, offline: false, quoteCode: '' };
    const issuedCode = codeRes?.ok ? codeRes.quoteCode : (quoteShareStateRef.quoteCode || '');
    const issuedVer = codeRes?.ok ? (codeRes.quoteVersion || 1) : (quoteShareStateRef.quoteVersion || 1);
    const savedQuoteText = issuedCode ? injectQuoteCodeIntoText(previewArea.value, issuedCode) : previewArea.value;
    if (issuedCode) previewArea.value = savedQuoteText;
    const ro = currentQuoteState?.ro || roomOptions[st.roomIdx] || roomOptions[0];
    const vm = currentQuoteState?.vm;
    const customNum = parseVndInput(st.customClientTotal, { allowEmpty: true }) || 0;
    const sellingTotal = vm?.showGrandTotal
      ? vm.grandTotal
      : (vm?.showRoomTotal ? vm.roomTotal : 0);
    onSaveQuote?.({
      id: `q-${Date.now()}`,
      quoteCode: issuedCode,
      quoteVersion: issuedVer,
      hotelId: hotel.id,
      hotelName: hotel.hotelName,
      province: hotel.province || '',
      roomName: ro.room,
      fromDate: st.fromDate,
      toDate: st.toDate,
      rooms: st.rooms,
      adults: st.adults,
      children: st.children,
      childAges: (st.childAgesPublic || []).join(', '),
      childAgesPublic: [...(st.childAgesPublic || [])],
      // CTV-private saved draft only, so "Sửa báo giá" can restore what the CTV typed.
      childAgesRaw: String(st.childAges || ''),
      markupPerNight: st.markupPerNight,
      customClientTotal: customNum || 0,
      sellingTotal,
      rateStatus: vm?.rateStatus || 'NO_RATE_FOR_DATES',
      childSurchargeStatus: vm?.childSurchargeStatus || 'NONE',
      quoteText: savedQuoteText,
      savedAt: new Date().toISOString()
    });
    statLine.textContent = issuedCode
      ? `Đã lưu báo giá (${issuedCode}) vào mục "Báo giá đã lưu" trong Góc CTV.`
      : (codeRes?.offline
        ? 'Đã lưu báo giá (chưa có mã BG do mất mạng — có mạng bấm lại để cấp mã).'
        : 'Đã lưu vào mục "Báo giá đã lưu" trong Góc CTV.');
  }, 'action soft tt-quote-cta-secondary');
  saveQuoteBtn.setAttribute('data-tt-save-quote', '1');

  let currentQuoteState = null;
  let activeMediaDoc = mediaDoc || null;
  let lastRenderedQuoteText = '';

  const recalc = (refreshDropdown = false) => {
    const childRes = resolveChildAges();
    if (!childRes.ok) {
      // Invalid / mismatched "Tuổi bé / Ngày sinh": show red error at the field and refuse to price or export.
      currentQuoteState = null;
      lastRenderedQuoteText = '';
      previewArea.value = '';
      copyBtn.disabled = true;
      pdfBtn.disabled = true;
      shareLinkBtn.disabled = true;
      addToCartBtn.disabled = true;
      confirmBookingBtn.disabled = true;
      confirmPanel.hidden = true;
      ctvLine.textContent = 'Chưa tính giá: Tuổi bé / Ngày sinh chưa hợp lệ.';
      return;
    }
    const nights = calcNights(st.fromDate, st.toDate);
    if (nights > 0) {
      const reboundIdx = findAutoRebindRoomIndex(roomOptions, st.roomIdx, evalRoStay, {
        fromDate: st.fromDate,
        toDate: st.toDate,
        programFilter: st.programFilter
      });
      if (reboundIdx !== st.roomIdx) {
        st.roomIdx = reboundIdx;
        st.selectedIndices.delete(reboundIdx);
        refreshDropdown = true;
      }
    }

    if (refreshDropdown) syncRoomDropdownLabels();

    const ro = roomOptions[st.roomIdx] || roomOptions[0];
    const invalidDates = nights <= 0;
    copyBtn.disabled = invalidDates;
    pdfBtn.disabled = invalidDates;
    shareLinkBtn.disabled = invalidDates;
    addToCartBtn.disabled = invalidDates;
    confirmBookingBtn.disabled = invalidDates;
    const roProgDisplay = ro?.programDisplayTitle || ro?.program || '';
    roomProgSub.textContent = roProgDisplay;
    roomProgSub.hidden = !roProgDisplay;

    if (invalidDates) {
      const invalidModel = buildClientQuoteModel({
        hotel: hotel || {},
        detail,
        roomName: ro.room,
        programTitle: ro.program,
        programId: ro.programId,
        programKind: ro.programKind,
        fromDate: st.fromDate,
        toDate: st.toDate,
        rooms: st.rooms,
        adults: st.adults,
        declaredChildren: st.children,
        rawChildAges: st.childAgesPublic,
        rateStatus: 'INVALID_DATES',
        isVilla: ro.isVilla
      });
      ctvLine.textContent = 'Ngày trả phòng phải sau ngày nhận phòng';
      currentQuoteState = {
        ro,
        stayEval: { status: 'INVALID_DATES', baseTotalPerRoom: 0 },
        ctvTotal: 0,
        vm: invalidModel.vm,
        policies: invalidModel.policies,
        extraRoomModels: []
      };
      lastRenderedQuoteText = renderClientQuoteText({
        ...currentQuoteState,
        hotel,
        detail,
        mediaDoc: activeMediaDoc
      });
      previewArea.value = lastRenderedQuoteText;
      return;
    }

    const stayEval = evalRoStay(ro);
    const hasExactRate = stayEval.status === 'EXACT' && stayEval.baseTotalPerRoom > 0;
    const ctvTotal = hasExactRate ? stayEval.baseTotalPerRoom * st.rooms : 0;
    const parsedCustom = parseVndInput(st.customClientTotal, { allowEmpty: true });
    const customNum = Number.isSafeInteger(parsedCustom) && parsedCustom > 0 ? parsedCustom : 0;

    const nightBreakdown = (hasExactRate && !stayEval.isUniformRate && customNum <= 0)
      ? stayEval.segments.map((seg) => ({
        ...seg,
        rangeDisplay: seg.from === seg.to ? viDate(seg.from) : `${viDate(seg.from)} – ${viDate(seg.to)}`,
        sellingPerNight: seg.amount + st.markupPerNight
      }))
      : null;

    const computedRoomTotal = hasExactRate ? (stayEval.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms : 0;
    const computedRoomPerNight = hasExactRate && stayEval.isUniformRate ? stayEval.minNightRate + st.markupPerNight : 0;
    const stayDenomUnits = Math.max(1, st.rooms) * Math.max(1, nights);
    const passRoomTotal = customNum > 0 ? customNum : computedRoomTotal;
    const passRoomPerNight = customNum > 0
      ? (customNum % stayDenomUnits === 0 ? customNum / stayDenomUnits : 0)
      : computedRoomPerNight;
    const policies = extractPoliciesForQuote(detail, {
      preferredProgramTitle: ro.program,
      programId: ro.programId,
      stayNights: nights,
      roomName: ro.room,
      fromDate: st.fromDate,
      toDate: st.toDate
    });
    const structuredBands = ro.childFee?.bands ?? ro.childRules ?? ro.prog?.childFee?.bands ?? ro.prog?.childRules ?? null;
    const defaultChildUnit = ro.childFee?.unit ?? ro.prog?.childFee?.unit ?? 'VND/child/night';
    const needSalesCheck = Boolean(stayEval.needsSalesAllotmentCheck || /\bTOP\s*ACCOUNT\b/i.test(ro.program || ''));

    const mainModel = buildClientQuoteModel({
      hotel: hotel || {},
      detail,
      roomName: ro.room,
      programTitle: ro.program,
      programDisplayTitle: ro.programDisplayTitle || ro.program,
      rawMarketLabel: ro.rawMarketLabel || '',
      marketLabel: ro.marketLabel || '',
      programId: ro.programId,
      programKind: ro.programKind,
      expired: ro.expired,
      fromDate: st.fromDate,
      toDate: st.toDate,
      rooms: st.rooms,
      adults: st.adults,
      declaredChildren: st.children,
      rawChildAges: st.childAgesPublic,
      roomTotal: passRoomTotal,
      roomPerNight: passRoomPerNight,
      customClientTotal: customNum,
      nightBreakdown,
      rateStatus: stayEval.status,
      isVilla: ro.isVilla,
      structuredChildBands: structuredBands,
      defaultChildUnit,
      childPolicyLines: policies.childrenAndSurcharges,
      childBreakfastChoice: st.childBreakfastChoice,
      needsSalesAllotmentCheck: needSalesCheck,
      missingDates: stayEval.missingDates,
      conflictDates: stayEval.conflictDates,
      blackoutNights: stayEval.blackoutNights || [],
      stopSaleBlocked: Boolean(stayEval.stopSaleBlocked || stayEval.status === 'STOP_SALE'),
      stopSaleNights: stayEval.stopSaleNights || [],
      stopSaleReason: stayEval.stopSaleReason || '',
      adapterBlocked: Boolean(stayEval.blocked || stayEval.blockQuoteActions),
      adapterBlockCode: stayEval.blockCode || null,
      adapterBlockReason: stayEval.unconfirmedReason || stayEval.blockReason || '',
      pricingMode: stayEval.pricingMode || STAY_PRICING_MODE.LEGACY_V6,
      adapterVer: stayEval.adapterVer || ''
    });

    const vm = mainModel.vm;
    const displayRoomSelling = vm.showRoomTotal ? vm.roomTotal : 0;

    // T21-M21: Show explicit breakfast choice control whenever child 6-11 breakfast surcharge rule applies
    if (vm?.breakfastSurchargeInfo && st.children > 0) {
      const bfInfo = vm.breakfastSurchargeInfo;
      childBfLabel.textContent = `${bfInfo.label}:`;
      childBfSelect.replaceChildren();
      const optsBf = [
        ['unconfirmed', 'Chờ Sales xác nhận (chưa mặc định 0đ)'],
        ['include', `Có bữa sáng (+${money(bfInfo.amountPerChildPerNight)}/trẻ/đêm)`],
        ['exclude', 'Không bữa sáng']
      ];
      for (const [v, t] of optsBf) {
        const opt = el('option', t);
        opt.value = v;
        childBfSelect.append(opt);
      }
      childBfSelect.value = st.childBreakfastChoice || 'unconfirmed';
      childBfWrap.hidden = false;
    } else {
      childBfWrap.hidden = true;
    }

    // P0 Fail-Closed lock: Stop Sale (T21-M22D), FIT >= 9 rooms (T21-M22A), Capacity Exceeded (T21-M22B), or Unconfirmed Mandatory Surcharge
    const surchargeLocked = Boolean(
      vm?.hasUnconfirmedMandatorySurcharge
      || vm?.stopSaleBlocked
      || vm?.fitLimitExceeded
      || vm?.rateStatus === 'STOP_SALE'
      || vm?.rateStatus === 'FIT_LIMIT_EXCEEDED'
      || vm?.rateStatus === 'CAPACITY_EXCEEDED'
      || vm?.blockQuoteActions
      || vm?.mandatorySurchargeStatus === 'UNCONFIRMED_MANDATORY'
    );
    if (surchargeLocked) {
      const lockLabel = vm?.statusNote || vm?.unconfirmedReason || 'Cần Sales kiểm phụ thu';
      copyBtn.disabled = true;
      pdfBtn.disabled = true;
      shareLinkBtn.disabled = true;
      addToCartBtn.disabled = true;
      confirmBookingBtn.disabled = true;
      confirmPanel.hidden = true;
      surchargeLockBanner.replaceChildren();
      surchargeLockBanner.append(el('span', lockLabel));
      const askSalesBlockedBtn = btn('Hỏi Sales', () => {
        const roomsCount = Math.max(1, Number(st.rooms) || 1);
        const inquiryDetail = {
          hotelPublicId: hotel?.id || '',
          hotelName: hotel?.fullHotelName || hotel?.hotelName || 'Times Travel',
          productKind: 'hotel',
          programKey: ro?.programDisplayTitle || ro?.program || '',
          roomName: ro?.room || '',
          roomCount: roomsCount,
          roomsCount,
          nightsCount: nights,
          checkIn: st.fromDate,
          checkOut: st.toDate,
          adults: st.adults,
          children: st.children,
          orderIntent: 'ROOM_INQUIRY',
          intent: 'ROOM_INQUIRY',
          requestKind: 'ROOM_INQUIRY',
          reason: lockLabel
        };
        if (typeof onAskSales === 'function') {
          onAskSales({ ...(hotel || {}), ...inquiryDetail });
        } else {
          const CustomEvCtor = document?.defaultView?.CustomEvent || CustomEvent;
          document.dispatchEvent(new CustomEvCtor('times-request-draft', { detail: inquiryDetail }));
        }
        statLine.textContent = 'Đã chuyển yêu cầu Hỏi Sales kiểm tra quỹ / chính sách cho giai đoạn chọn.';
      }, 'action soft');
      askSalesBlockedBtn.setAttribute('data-tt-ask-sales-blocked', '1');
      askSalesBlockedBtn.style.marginLeft = '8px';
      surchargeLockBanner.append(askSalesBlockedBtn);
      surchargeLockBanner.hidden = false;
    } else {
      surchargeLockBanner.replaceChildren();
      surchargeLockBanner.hidden = true;
    }

    if (markupInputCtrl.getValue() !== st.markupPerNight) {
      markupInputCtrl.setValue(st.markupPerNight, { silent: true });
    }
    const unitShort = ro.isVilla ? 'villa' : 'phòng';
    if (vm.rateStatus === 'STOP_SALE' || vm.stopSaleBlocked) {
      ctvLine.textContent = vm.statusNote;
    } else if (vm.rateStatus === 'FIT_LIMIT_EXCEEDED') {
      ctvLine.textContent = vm.statusNote;
    } else if (vm.rateStatus === 'CAPACITY_EXCEEDED') {
      ctvLine.textContent = vm.statusNote;
    } else if (stayEval.status === 'BLACKOUT_DATES') {
      ctvLine.textContent = vm.statusNote;
    } else if (stayEval.status === 'MIN_STAY_NOT_MET') {
      const altCommit = roomOptions.find((cand, idx) => idx !== st.roomIdx && canonicalRoomKey(cand.room) === canonicalRoomKey(ro.room) && evalRoStay(cand).status === 'EXACT');
      const altHint = altCommit ? ` Có thể chọn phương án hợp lệ: ${altCommit.program}.` : '';
      ctvLine.textContent = `${stayEval.reason || `Yêu cầu tối thiểu ${stayEval.requiredMinNights || 2} đêm`} — chương trình này không áp dụng cho kỳ ${nights} đêm.${altHint}`;
    } else if (hasExactRate) {
      const profit = Math.max(0, (vm.baseRoomOnlyTotal ?? displayRoomSelling) - ctvTotal);
      if (stayEval.isUniformRate) {
        const tierTag = stayEval.segments[0]?.label ? ` (${stayEval.segments[0].label})` : '';
        ctvLine.textContent = `Nội bộ CTV: Giá CTV ${money(stayEval.minNightRate)}/đêm${tierTag} × ${st.rooms} ${unitShort} × ${nights} đêm = ${money(ctvTotal)} · Lãi: ${money(profit)}`;
      } else {
        const segDesc = stayEval.segments.map((s) => `${s.nights} đêm × ${money(s.amount)}`).join(' + ');
        ctvLine.textContent = `Nội bộ CTV: Giá CTV (${segDesc}) × ${st.rooms} ${unitShort} = ${money(ctvTotal)} · Lãi: ${money(profit)}`;
      }
    } else if (stayEval.status === 'CONFLICT') {
      const confTxt = stayEval.conflictDates.slice(0, 4).map(viDate).join(', ');
      ctvLine.textContent = `Dữ liệu giá bị trùng/mâu thuẫn ở ngày ${confTxt || 'chọn'}. Không thể tự cộng tổng — vui lòng hỏi phòng Sales kiểm tra.`;
    } else if (stayEval.status === 'EXPIRED_PROGRAM') {
      ctvLine.textContent = 'Chương trình đã hết hiệu lực. Không thể tự cộng tổng — vui lòng hỏi phòng Sales kiểm tra bảng giá mới.';
    } else if (stayEval.status === 'PARTIAL') {
      const missTxt = stayEval.missingDates.slice(0, 4).map(viDate).join(', ');
      ctvLine.textContent = `Kỳ nghỉ có ${stayEval.missingDates.length}/${nights} đêm chưa có giá trên bảng (${missTxt}). Vui lòng hỏi phòng Sales hoặc tự nhập tổng giá bán cho khách ở ô bên dưới.`;
    } else {
      ctvLine.textContent = `Chưa có giá áp dụng cho giai đoạn ${viDate(st.fromDate)} – ${viDate(st.toDate)} trên bảng giá hiện tại. Vui lòng hỏi phòng Sales hoặc tự nhập tổng giá bán cho khách ở ô bên dưới.`;
    }

    const mainRoomKey = canonicalRoomKey(ro.room);
    const extraIdxs = [...st.selectedIndices].filter(
      (i) => i !== st.roomIdx && roomOptions[i] && canonicalRoomKey(roomOptions[i].room) !== mainRoomKey
    );
    const extraRoomModels = [];
    for (const ei of extraIdxs) {
      const ero = roomOptions[ei];
      const eRes = evalRoStay(ero);
      if (eRes.status === 'EXACT' && eRes.baseTotalPerRoom > 0) {
        const ePol = extractPoliciesForQuote(detail, {
          preferredProgramTitle: ero.program,
          programId: ero.programId,
          stayNights: nights,
          roomName: ero.room,
          fromDate: st.fromDate,
          toDate: st.toDate
        });
        const eBands = ero.childFee?.bands ?? ero.childRules ?? ero.prog?.childFee?.bands ?? ero.prog?.childRules ?? null;
        const eUnit = ero.isVilla ? 'villa/đêm' : 'phòng/đêm';
        const eNightLabel = eRes.isUniformRate
          ? `${money(eRes.minNightRate + st.markupPerNight)}/${eUnit}`
          : `${money(eRes.minNightRate + st.markupPerNight)}–${money(eRes.maxNightRate + st.markupPerNight)}/${eUnit}`;
        const eModel = buildClientQuoteModel({
          hotel: hotel || {},
          detail,
          roomName: ero.room,
          programTitle: ero.program,
          programId: ero.programId,
          programKind: ero.programKind,
          expired: ero.expired,
          fromDate: st.fromDate,
          toDate: st.toDate,
          rooms: st.rooms,
          adults: st.adults,
          declaredChildren: st.children,
          rawChildAges: st.childAgesPublic,
          roomTotal: (eRes.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms,
          roomPerNight: eRes.isUniformRate ? eRes.minNightRate + st.markupPerNight : 0,
          rateStatus: eRes.status,
          isVilla: ero.isVilla,
          structuredChildBands: eBands,
          defaultChildUnit: ero.childFee?.unit ?? ero.prog?.childFee?.unit ?? 'VND/child/night',
          childPolicyLines: ePol.childrenAndSurcharges,
          needsSalesAllotmentCheck: Boolean(eRes.needsSalesAllotmentCheck || /\bTOP\s*ACCOUNT\b/i.test(ero.program || ''))
        });
        extraRoomModels.push({ vm: eModel.vm, nightRateLabel: eNightLabel });
      }
    }

    currentQuoteState = {
      ro,
      stayEval,
      ctvTotal,
      vm: mainModel.vm,
      policies: mainModel.policies,
      extraRoomModels
    };

    lastRenderedQuoteText = renderClientQuoteText({
      vm: mainModel.vm,
      policies: mainModel.policies,
      extraRoomModels,
      hotel,
      detail,
      mediaDoc: activeMediaDoc
    });
    previewArea.value = lastRenderedQuoteText;
  };

  sRoom.onchange = () => {
    st.roomIdx = Number(sRoom.value) || 0;
    st.selectedIndices.delete(st.roomIdx);
    syncRoomDropdownLabels();
    recalc(false);
  };
  const syncProxyDateInputs = () => {
    const nextFrom = iFrom.value;
    const nextTo = iTo.value;
    st.fromDate = nextFrom;
    st.toDate = nextTo;
    if (calcNights(nextFrom, nextTo) > 0) {
      const curRange = datePicker.getRange();
      if (curRange.fromDate !== nextFrom || curRange.toDate !== nextTo) {
        datePicker.setRange(nextFrom, nextTo, { silent: true });
      }
    }
    recalc(true);
    if (!confirmPanel.hidden) {
      if (calcNights(st.fromDate, st.toDate) > 0) openConfirmBookingStep();
      else confirmPanel.hidden = true;
    }
  };
  iFrom.onchange = syncProxyDateInputs;
  iTo.onchange = syncProxyDateInputs;
  iRooms.oninput = () => { st.rooms = Math.max(1, Number(iRooms.value) || 1); recalc(true); };
  iAdults.oninput = () => { st.adults = Math.max(1, Number(iAdults.value) || 1); recalc(false); };
  const onKidsInput = () => {
    st.children = Math.max(0, Number(iKids.value) || 0);
    lAges.hidden = st.children <= 0;
    if (st.children <= 0) {
      clearChildAgesIfZero(0, st);
      st.childAges = '';
      st.childAgesPublic = [];
      st.childAgesBlocked = false;
      iAges.value = '';
    }
    recalc(false);
  };
  iKids.oninput = onKidsInput;
  iKids.onchange = onKidsInput;
  iKids.onkeyup = onKidsInput;
  iAges.oninput = () => { st.childAges = iAges.value; recalc(false); };
  iAges.onchange = () => { st.childAges = iAges.value; resolveChildAges({ autoPromoteAdults: true }); recalc(false); };
  iAges.onblur = () => { st.childAges = iAges.value; resolveChildAges({ autoPromoteAdults: true }); recalc(false); };
  iClientPrice.oninput = (ev) => {
    clientPriceVndCtrl.handleInput(ev);
    const strictParsed = parseStrictVndInput(iClientPrice.value, { allowEmpty: true });
    st.customClientTotal = strictParsed.ok && !strictParsed.isEmpty ? String(strictParsed.value) : '';
    recalc(false);
  };
  iClientPrice.onblur = () => {
    clientPriceVndCtrl.handleBlur();
    const strictParsed = parseStrictVndInput(iClientPrice.value, { allowEmpty: true });
    if (strictParsed.ok && !strictParsed.isEmpty && strictParsed.value > 0) {
      st.customClientTotal = String(strictParsed.value);
      iClientPrice.value = formatVndNumberDots(strictParsed.value);
    } else if (strictParsed.ok && strictParsed.isEmpty) {
      st.customClientTotal = '';
    }
  };

  // v6.8.29 #9.3: Hotel Quote 2 Primary + 4 Secondary CTA Hierarchy (preserves [data-tt-quote-actions] & [data-tt-quote-share-bar])
  const ctaBar = el('div', undefined, 'tt-quote-cta-bar');
  ctaBar.setAttribute('data-tt-quote-cta-bar', '1');
  const actions = el('div', undefined, 'p4controls tt-qb-actions-v68');
  actions.setAttribute('data-tt-quote-actions', '1');
  actions.append(
    confirmBookingBtn,
    copyBtn,
    saveQuoteBtn,
    pdfBtn,
    switchComboBtn
  );

  const shareBar = el('div', undefined, 'tt-qb-share-bar');
  shareBar.setAttribute('data-tt-quote-share-bar', '1');
  shareBar.append(shareLinkBtn, addToCartBtn);

  ctaBar.append(actions, shareBar);

  stayPane.append(grid, multiRoomWrap, priceBox, surchargeLockBanner, stayBgCodeBanner, previewLabel, ctaBar, confirmPanel, statLine);
  resolveChildAges({ autoPromoteAdults: true });
  syncRoomDropdownLabels();
  recalc(false);

  const initialSafeAlbum = extractSafeCustomerAlbumUrl(
    detail?.albumUrl,
    hotel?.albumUrl,
    activeMediaDoc?.sourceUrl,
    activeMediaDoc?.albumUrl
  );
  if (!initialSafeAlbum && typeof loadMedia === 'function') {
    Promise.resolve()
      .then(() => loadMedia(hotel?.id))
      .then((loadedMedia) => {
        if (!loadedMedia || typeof loadedMedia !== 'object') return;
        if (!body.contains(previewArea)) return;
        activeMediaDoc = loadedMedia;
        const resolvedAlbum = extractSafeCustomerAlbumUrl(
          detail?.albumUrl,
          hotel?.albumUrl,
          activeMediaDoc?.sourceUrl,
          activeMediaDoc?.albumUrl
        );
        if (!resolvedAlbum || !currentQuoteState?.vm) return;
        const updatedText = renderClientQuoteText({
          vm: currentQuoteState.vm,
          policies: currentQuoteState.policies,
          extraRoomModels: currentQuoteState.extraRoomModels,
          hotel,
          detail,
          mediaDoc: activeMediaDoc
        });
        if (!previewArea.value || previewArea.value === lastRenderedQuoteText) {
          previewArea.value = updatedText;
          lastRenderedQuoteText = updatedText;
        }
      })
      .catch(() => {});
  }

  let comboInstance = null;
  body._ttCleanupV68 = () => {
    try {
      if (mobileComboMq) {
        if (typeof mobileComboMq.removeEventListener === 'function') {
          mobileComboMq.removeEventListener('change', onSwitchComboViewportChange);
        } else if (typeof mobileComboMq.removeListener === 'function') {
          mobileComboMq.removeListener(onSwitchComboViewportChange);
        }
      }
      if (typeof winRef?.removeEventListener === 'function') {
        winRef.removeEventListener('resize', onSwitchComboViewportChange);
      }
    } catch (_) {}
    try { datePicker?.destroy?.(); } catch (_) {}
    try { markupInputCtrl?.destroy?.(); } catch (_) {}
    try { clientPriceVndCtrl?.destroy?.(); } catch (_) {}
    try { comboInstance?.destroy?.(); } catch (_) {}
  };
  function setModalMode(mode, inheritStay = false) {
    const isCombo = mode === 'combo';
    stayTabBtn.classList.toggle('is-active', !isCombo);
    stayTabBtn.setAttribute('aria-selected', String(!isCombo));
    comboTabBtn.classList.toggle('is-active', isCombo);
    comboTabBtn.setAttribute('aria-selected', String(isCombo));

    stayPane.hidden = isCombo;
    comboPane.hidden = !isCombo;

    if (isCombo && (!comboInstance || inheritStay)) {
      comboInstance?.destroy?.();
      const firstValidRealRoom = hasRealRoomOptions
        ? (roomOptions.find((r) => r && evalRoStay(r).status === 'EXACT') || roomOptions[0])
        : null;
      const ro = currentQuoteState?.ro || roomOptions[st.roomIdx] || firstValidRealRoom || roomOptions[0];
      const stayEval = currentQuoteState?.stayEval || (ro ? evalRoStay(ro) : null);
      const nightsCount = Math.max(1, calcNights(st.fromDate, st.toDate) || 1);
      const perRoomCtvCost = (stayEval?.status === 'EXACT' && stayEval.baseTotalPerRoom > 0)
        ? stayEval.baseTotalPerRoom
        : undefined;
      const perNightCtvRate = (stayEval?.status === 'EXACT' && stayEval.minNightRate > 0)
        ? stayEval.minNightRate
        : undefined;
      const extractNightlyRates = (ev) => {
        if (ev?.status !== 'EXACT') return undefined;
        if (Array.isArray(ev.nights) && ev.nights.length) {
          return ev.nights.map((n) => ({
            date: n.date || '',
            amount: Number(n.amount || 0),
            label: n.label || ''
          }));
        }
        if (Array.isArray(ev.segments) && ev.segments.length) {
          return ev.segments.map((s) => ({
            from: s.from || '',
            to: s.to || '',
            nights: Number(s.nights || 1),
            amount: Number(s.amount || 0),
            label: s.label || ''
          }));
        }
        return undefined;
      };
      const resolveRealRoomName = (opt) => {
        const direct = cleanRoomNameForQuote(opt?.room) || String(opt?.room || '').trim();
        if (direct) return direct;
        if (firstValidRealRoom?.room) {
          return cleanRoomNameForQuote(firstValidRealRoom.room) || String(firstValidRealRoom.room).trim();
        }
        if (!hasRealRoomOptions) {
          const initRoom = cleanRoomNameForQuote(initial.roomName) || String(initial.roomName || '').trim();
          if (initRoom && initRoom.toLowerCase() !== 'deluxe') return initRoom;
        }
        return '';
      };
      const initialSelectedRoomOptions = Array.isArray(initial.selectedRoomOptions)
        ? initial.selectedRoomOptions
        : (Array.isArray(initial.comboInitial?.selectedRoomOptions) ? initial.comboInitial.selectedRoomOptions : undefined);
      const initialSearchedRoomsCount = initial.searchedRoomsCount ?? initial.comboInitial?.searchedRoomsCount;

      let inheritedRoomOptions;
      let inheritedAlternativeMode = false;
      let inheritedProfit;
      if (inheritStay) {
        const extraCheckedIdxs = [...st.selectedIndices].filter(
          (i) => i !== st.roomIdx && roomOptions[i] && canonicalRoomKey(roomOptions[i].room) !== canonicalRoomKey(ro?.room || '')
        );
        const buildStayOption = (opt, evalRes) => ({
          roomName: resolveRealRoomName(opt),
          programTitle: opt?.programDisplayTitle || opt?.program || '',
          programDisplayTitle: opt?.programDisplayTitle || opt?.program || '',
          programId: opt?.programId || '',
          market: opt?.market || '',
          marketCode: opt?.marketCode || '',
          rawMarketLabel: opt?.rawMarketLabel || '',
          marketLabel: opt?.marketLabel || '',
          roomsCount: Math.max(1, Number(st.rooms) || 1),
          adults: Math.max(0, Number(st.adults) || 0),
          roomCost: (evalRes?.status === 'EXACT' && evalRes.baseTotalPerRoom > 0) ? evalRes.baseTotalPerRoom : undefined,
          nightlyPrice: (evalRes?.status === 'EXACT' && evalRes.minNightRate > 0) ? evalRes.minNightRate : undefined,
          nightlyRates: extractNightlyRates(evalRes),
          markupPerNight: Math.max(0, Number(st.markupPerNight) || 0),
          optionMode: extraCheckedIdxs.length > 0 ? 'alternative' : 'combined'
        });
        if (extraCheckedIdxs.length > 0) {
          inheritedAlternativeMode = true;
          inheritedRoomOptions = [
            buildStayOption(ro, stayEval),
            ...extraCheckedIdxs.map((ei) => buildStayOption(roomOptions[ei], evalRoStay(roomOptions[ei])))
          ];
        }
        const parsedCustomTotal = parseVndInput(st.customClientTotal, { allowEmpty: true });
        const customTotalNum = Number.isSafeInteger(parsedCustomTotal) && parsedCustomTotal > 0 ? parsedCustomTotal : 0;
        const ctvStayTotal = Number.isFinite(Number(currentQuoteState?.ctvTotal)) ? Number(currentQuoteState.ctvTotal) : 0;
        let stayTotalProfit = 0;
        if (customTotalNum > 0 && ctvStayTotal > 0) {
          stayTotalProfit = Math.max(0, customTotalNum - ctvStayTotal);
        } else if (Number(st.markupPerNight) > 0) {
          stayTotalProfit = Math.round(Number(st.markupPerNight) * nightsCount * Math.max(1, Number(st.rooms) || 1));
        }
        if (stayTotalProfit > 0) {
          const adultShare = Math.round(stayTotalProfit / Math.max(1, Number(st.adults) || 1));
          inheritedProfit = { adult: String(adultShare), child: '', infant: '' };
        }
      }

      const resolvedMainRoomName = String(ro?.room || '').trim() || resolveRealRoomName(ro);
      const baseComboInit = inheritStay
        ? Object.fromEntries(
          Object.entries(initial.comboInitial || {}).filter(([k]) => k !== 'profit' && k !== 'roomName' && k !== 'selectedRoomOptions')
        )
        : { ...(initial.comboInitial || {}) };

      const comboInitialPayload = {
        ...baseComboInit,
        hotelId: hotel?.id || initial.hotelId || '',
        hotelName: hotelLabel || initial.hotelName || '',
        fromDate: st.fromDate,
        toDate: st.toDate,
        roomName: resolvedMainRoomName,
        programTitle: ro?.programDisplayTitle || ro?.program || initial.programTitle || '',
        programDisplayTitle: ro?.programDisplayTitle || ro?.program || initial.programDisplayTitle || initial.programTitle || '',
        programId: ro?.programId || initial.programId || '',
        market: ro?.market || initial.market || '',
        marketCode: ro?.marketCode || initial.marketCode || '',
        rawMarketLabel: ro?.rawMarketLabel || initial.rawMarketLabel || '',
        marketLabel: ro?.marketLabel || initial.marketLabel || '',
        rooms: Math.max(1, Number(st.rooms) || 1),
        roomCount: Math.max(1, Number(st.rooms) || 1),
        searchedRoomsCount: inheritStay ? Math.max(1, Number(st.rooms) || 1) : (initialSearchedRoomsCount ?? Math.max(1, Number(st.rooms) || 1)),
        adults: st.adults,
        children: st.children,
        infants: Math.max(0, Math.floor(Number(initial.infants ?? initial.comboInitial?.infants ?? 0) || 0)),
        childAges: st.childAges,
        childAgesRaw: String(st.childAges || ''),
        roomCost: perRoomCtvCost,
        nightlyPrice: perNightCtvRate,
        nightlyRates: extractNightlyRates(stayEval),
        stayMarkupPerNight: Math.max(0, Number(st.markupPerNight) || 0),
        inheritedFromStay: Boolean(inheritStay || stayContext || initial.inheritedFromStay),
        ...(inheritedProfit ? { profit: inheritedProfit } : {}),
        ...(inheritStay && inheritedRoomOptions ? {
          selectedRoomOptions: inheritedRoomOptions,
          alternativeOptionsMode: inheritedAlternativeMode,
          searchedRoomsCount: Math.max(1, Number(st.rooms) || 1)
        } : {}),
        ...(!inheritStay && initialSelectedRoomOptions ? { selectedRoomOptions: initialSelectedRoomOptions } : {}),
        ...(!inheritStay && initialSearchedRoomsCount !== undefined ? { searchedRoomsCount: initialSearchedRoomsCount } : {})
      };
      if (inheritStay) {
        writeComboStayHandoff(comboInitialPayload, document?.defaultView?.sessionStorage || globalThis?.sessionStorage);
      }

      const catalogBridge = globalThis?.window?.__ttComboCatalogBridge || null;
      const effectiveHotels = (Array.isArray(hotels) && hotels.length > 0)
        ? hotels
        : (typeof catalogBridge?.getHotels === 'function' ? catalogBridge.getHotels() : []);
      const effectiveLoadDetail = typeof loadDetail === 'function'
        ? loadDetail
        : (typeof catalogBridge?.loadDetail === 'function' ? catalogBridge.loadDetail : null);

      comboInstance = mountComboQuoteView(comboPane, {
        hotel,
        detail,
        hotels: Array.isArray(effectiveHotels) ? effectiveHotels : [],
        loadDetail: effectiveLoadDetail,
        authState,
        assignedSalesEmail,
        activeSalesList,
        openBookingModal,
        isInternalSalesCheckoutActor,
        onSalesCheckoutToKlv,
        canManageProfit,
        initialBranding,
        onSaveBranding,
        quoteShareOptions,
        policies: currentQuoteState?.policies,
        initial: comboInitialPayload,
        onCopy,
        onAskSales: async (salesPayload) => {
          await onAskSales?.(salesPayload);
        },
        onSwitchToStay: () => setModalMode('stay', false)
      });
    }
  }

  if (startInCombo) {
    setModalMode('combo', false);
  }

  if (!dlg.open) dlg.showModal();
}

/* ===== 2. FACEBOOK POST GENERATOR (6 Ready-to-Post Templates + Album Selector) ===== */
export const FB_TEMPLATES = Object.freeze([
  { id: 'luxury', label: 'Nghỉ dưỡng sang trọng' },
  { id: 'family', label: 'Gia đình & trẻ em' },
  { id: 'deal', label: 'Săn deal cuối tuần' },
  { id: 'short', label: 'Ngắn gọn chèn giá' },
  { id: 'hot_trend', label: 'Hot Trend' },
  { id: 'shock_price', label: 'Giá Shock' }
]);

function formatFbHotelHeading(hotel) {
  const rawName = normalizeHotelPromoTextNfc(hotel?.fullHotelName || hotel?.hotelName || 'Khách sạn nghỉ dưỡng').trim();
  const starNum = Number(hotel?.stars);
  if (!Number.isInteger(starNum) || starNum < 1 || starNum > 5) return rawName;
  if (/(?:\b[1-5]\s*(?:\*|sao|star)|\u2605)/i.test(rawName)) return rawName;
  return `${rawName} ${starNum}\u2605`;
}

function toFbHashtagToken(raw) {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (ch) => (ch === 'Đ' ? 'D' : 'd'))
    .replace(/\b[1-5]\s*(?:\*|sao|stars?)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 6);
  const camel = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
  return camel.length >= 2 ? `#${camel}` : '';
}

function buildFbHashtags(hotel) {
  const tags = [];
  const seen = new Set();
  const add = (tok) => {
    if (!tok) return;
    const key = tok.toLowerCase();
    if (seen.has(key) || tags.length >= 3) return;
    seen.add(key);
    tags.push(tok);
  };
  add(toFbHashtagToken(hotel?.hotelName || hotel?.fullHotelName || ''));
  add(toFbHashtagToken(hotel?.province || ''));
  if (tags.length < 2) add(toFbHashtagToken(hotel?.area || ''));
  if (!seen.has('#timestravel')) tags.push('#TimesTravel');
  if (tags.length < 2) tags.unshift('#NghiDuong');
  return tags.slice(0, 4);
}

function extractFbStayPeriod(prog, hotel, cleanFn) {
  const candidates = [
    prog?.stayPeriod,
    prog?.period,
    prog?.applyDates,
    hotel?.stayPeriod,
    hotel?.period,
    hotel?.applyDates
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (typeof c === 'string') {
      const cleaned = scrubCustomerNetWord(cleanFn(lineText(c)));
      if (cleaned) return cleaned;
    } else if (typeof c === 'object') {
      const from = c.from || c.start || '';
      const to = c.to || c.end || '';
      if (from && to) {
        const cleaned = scrubCustomerNetWord(cleanFn(`${viDate(from)} \u2013 ${viDate(to)}`.trim()));
        if (cleaned) return cleaned;
      }
      const txt = scrubCustomerNetWord(cleanFn(lineText(c.text || c.label || '')));
      if (txt) return txt;
    }
  }
  return '';
}

export function buildFbPostText({ hotel, detail, templateId = 'luxury', markup = 0, ctvSignature = '' }) {
  const name = hotel?.fullHotelName || hotel?.hotelName || 'Khách sạn nghỉ dưỡng';
  const place = hotel?.province || hotel?.area || 'Việt Nam';
  const stars = hotel?.stars ? `${hotel.stars} sao` : 'cao cấp';
  const isVilla = /\b(?:villa|biệt\s*thự)\b/i.test(name);
  const unit = isVilla ? 'villa/đêm' : 'phòng/đêm';
  const minP = Number.isSafeInteger(hotel?.minPrice) ? hotel.minPrice + markup : null;
  const priceLine = minP ? `chỉ từ ${money(minP)}/${unit}` : 'giá ưu đãi cực tốt theo ngày';

  const prog = (detail?.programs || []).find((p) => p && !isNonRoomProgram(p) && (p.includes?.length || p.prices?.length)) || detail?.programs?.[0];
  const cleanFbDetail = (s) => stripPhonesFromQuoteText(String(s || '').replace(/\*\*/g, '').trim());
  const incs = (prog?.includes || []).map(lineText).map(cleanFbDetail).filter(Boolean).slice(0, 4);
  const childNotes = (prog?.children || []).map(lineText).map(cleanFbDetail).filter(Boolean).slice(0, 2);
  const fbGalaNotes = (prog?.surcharges || []).map(lineText).filter((s) => typeof PricingMod.isGalaMealSurcharge === 'function' && PricingMod.isGalaMealSurcharge(s)).map(cleanFbDetail).filter(Boolean).slice(0, 2);
  const rooms = (prog?.prices?.[0]?.rows || []).slice(0, 3).map((r) => {
    const nums = (r.rates || []).map((x) => x.amount).filter((a) => Number.isSafeInteger(a) && a > 0);
    const p = nums.length ? money(Math.min(...nums) + markup) : 'Liên hệ';
    return `- ${publicText(r.room)}: từ ${p}/${isVilla ? 'villa/đêm' : 'phòng/đêm'}`;
  });
  const galaBlock = fbGalaNotes.length ? `\nLưu ý bữa tối Gala (chưa cộng vào giá phòng):\n${fbGalaNotes.map((x) => `- ${x}`).join('\n')}` : '';
  const sign = ctvSignature ? `\n${String(ctvSignature).replace(/\*\*/g, '').trim()}` : '\nNhắn tin hoặc để lại bình luận để em giữ phòng đẹp và báo giá chi tiết theo ngày nhé.';

  const finalizePost = (parts) => parts.filter((x) => x !== null && x !== undefined && x !== '').join('\n').replace(/\n{3,}/g, '\n\n').trim();

  if (templateId === 'hot_trend' || templateId === 'shock_price') {
    const hotelHeading = formatFbHotelHeading(hotel);
    const hasSpecificPlace = Boolean(hotel?.province || hotel?.area);
    const realMinP = Number.isSafeInteger(hotel?.minPrice) && hotel.minPrice > 0 ? hotel.minPrice + markup : null;
    const cleanNewList = (arr, limit) => {
      const seen = new Set();
      const out = [];
      for (const item of (Array.isArray(arr) ? arr : [])) {
        const t = scrubCustomerNetWord(cleanFbDetail(stripLeadingBullets(lineText(item))));
        if (!t) continue;
        const k = normFold(t);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(t);
        if (out.length >= limit) break;
      }
      return out;
    };
    const sourcedIncs = cleanNewList(prog?.includes, 3);
    const stayPeriod = extractFbStayPeriod(prog, hotel, cleanFbDetail);
    const sourcedGala = cleanNewList(
      (prog?.surcharges || []).filter((x) => typeof PricingMod.isGalaMealSurcharge === 'function' && PricingMod.isGalaMealSurcharge(lineText(x))),
      2
    );
    const cleanSig = String(ctvSignature || '').replace(/\*\*/g, '').trim();
    const hashtags = buildFbHashtags(hotel);

    if (templateId === 'hot_trend') {
      const placeUpper = place.toLocaleUpperCase('vi-VN');
      const hotHeadline = hasSpecificPlace
        ? `TẠM GÁC BỘN BỀ, HẸN NHAU TẠI ${placeUpper}!`
        : 'TẠM GÁC BỘN BỀ, TỰ THƯỞNG MỘT KỲ NGHỈ THẬT CHẬM!';
      const hotLead = hasSpecificPlace
        ? `Giữa nhịp sống bận rộn, đôi khi chỉ cần một kỳ nghỉ thật chậm để tận hưởng không gian thư thái tại ${place}.`
        : 'Giữa nhịp sống bận rộn, đôi khi chỉ cần một kỳ nghỉ thật chậm để tái tạo năng lượng bên những người thân yêu.';
      const hotClosing = hasSpecificPlace
        ? `Hẹn bạn một kỳ nghỉ thật đẹp tại ${place}!`
        : 'Hẹn bạn một kỳ nghỉ thật đẹp và trọn vẹn!';

      return finalizePost([
        hotHeadline,
        hotLead,
        '',
        hotelHeading,
        sourcedIncs.length ? sourcedIncs.map((x) => `\u2022 ${x}`).join('\n') : '',
        stayPeriod ? `Kỳ áp dụng: ${stayPeriod}` : '',
        sourcedGala.length ? `Lưu ý bữa tối Gala (chưa cộng vào giá phòng):\n${sourcedGala.map((x) => `\u2022 ${x}`).join('\n')}` : '',
        '',
        realMinP ? `Giá tham khảo từ ${money(realMinP)}/${unit}.` : 'Giá tham khảo linh hoạt theo ngày lưu trú.',
        hotClosing,
        cleanSig || '',
        hashtags.join(' ')
      ]);
    }

    const sourcedConds = cleanNewList(prog?.conditions, 2);
    const shockHeadline = realMinP
      ? `${hotelHeading} | ${money(realMinP)}/${unit}`
      : `${hotelHeading} | Giá ưu đãi theo ngày`;
    const shockLead = hasSpecificPlace
      ? `Lưu trú ${stars} tại ${place} với mức giá tốt, áp dụng linh hoạt nhiều khung ngày nhận phòng.`
      : `Lưu trú ${stars} với mức giá tốt, áp dụng linh hoạt nhiều khung ngày nhận phòng.`;
    const shockClosing = hasSpecificPlace
      ? `Lên lịch khám phá ${place} cùng Times Travel nhé!`
      : 'Lên lịch cho chuyến đi tiếp theo cùng Times Travel nhé!';

    return finalizePost([
      shockHeadline,
      shockLead,
      '',
      sourcedIncs.length ? `Quyền lợi gồm:\n${sourcedIncs.map((x) => `\u2022 ${x}`).join('\n')}` : '',
      stayPeriod ? `Kỳ áp dụng: ${stayPeriod}` : '',
      sourcedConds.length ? `Điều kiện áp dụng:\n${sourcedConds.map((x) => `\u2022 ${x}`).join('\n')}` : '',
      sourcedGala.length ? `Lưu ý bữa tối Gala (chưa cộng vào giá phòng):\n${sourcedGala.map((x) => `\u2022 ${x}`).join('\n')}` : '',
      '',
      shockClosing,
      cleanSig || '',
      hashtags.join(' ')
    ]);
  }

  if (templateId === 'family') {
    return finalizePost([
      `Gợi ý nghỉ dưỡng gia đình tại ${place}: ${name}`,
      `Không gian ${stars} rộng rãi, phù hợp cho gia đình có trẻ nhỏ muốn đổi gió cuối tuần.`,
      '',
      `Mức giá tham khảo: ${priceLine}.`,
      incs.length ? `\nQuyền lợi bao gồm:\n${incs.map((x) => `- ${x}`).join('\n')}` : '',
      childNotes.length ? `\nLưu ý cho bé:\n${childNotes.map((x) => `- ${x}`).join('\n')}` : '',
      galaBlock,
      sign
    ]);
  }
  if (templateId === 'deal') {
    return finalizePost([
      `Deal cuối tuần ${place} · ${name}`,
      `Giá ưu đãi ${priceLine}.`,
      '',
      rooms.length ? `Một số hạng phòng đang có giá đẹp:\n${rooms.join('\n')}` : `Giá đặt sớm ${priceLine}.`,
      incs.length ? `\nĐã bao gồm:\n${incs.slice(0, 3).map((x) => `- ${x}`).join('\n')}` : '',
      galaBlock,
      '',
      'Quỹ phòng đẹp cuối tuần có hạn, anh/chị nhắn sớm ngày đi để em kiểm quỹ và chốt giữ phòng ngay ạ.',
      sign
    ]);
  }
  if (templateId === 'short') {
    return finalizePost([
      `${name} · ${place}`,
      `Giá đẹp ${priceLine}.`,
      incs.length ? `Bao gồm: ${incs.slice(0, 2).join('; ')}.` : '',
      galaBlock,
      sign
    ]);
  }
  return finalizePost([
    `${name} — Điểm dừng chân tinh tế tại ${place}`,
    `Nếu anh/chị đang tìm một kỳ nghỉ ${stars} trọn vẹn, riêng tư và dịch vụ chuẩn chỉnh tại ${place}, ${name} là lựa chọn rất đáng trải nghiệm trong mùa này.`,
    '',
    `Giá ưu đãi ${priceLine}.`,
    incs.length ? `\nTrải nghiệm đã bao gồm:\n${incs.map((x) => `- ${x}`).join('\n')}` : '',
    rooms.length ? `\nHạng phòng nổi bật:\n${rooms.join('\n')}` : '',
    galaBlock,
    sign
  ]);
}

export function openFbPostModal({ hotel, detail, photos = [], markup = 0, onCopy }) {
  const dlg = document.getElementById('tt-fb-post-modal');
  const body = document.getElementById('tt-fb-post-body');
  const titleEl = document.getElementById('tt-fb-post-title');
  if (!dlg || !body || !hotel) return;

  const hotelSubText = formatFbHotelHeading(hotel);
  if (titleEl) {
    titleEl.textContent = 'Tạo bài đăng Facebook';
    let titleGroup = dlg.querySelector('.tt-fb-title-group');
    if (!titleGroup && titleEl.parentNode) {
      titleGroup = el('div', undefined, 'tt-fb-title-group');
      titleEl.parentNode.insertBefore(titleGroup, titleEl);
      titleGroup.append(titleEl);
    }
    let subEl = dlg.querySelector('.tt-fb-modal-hotel-sub');
    if (!subEl && titleGroup) {
      subEl = el('p', '', 'tt-fb-modal-hotel-sub');
      titleGroup.append(subEl);
    }
    if (subEl) subEl.textContent = hotelSubText;
  }
  body.replaceChildren();

  let activeTpl = 'luxury';
  const curMarkup = markup || 0;
  let signature = '';
  try { signature = localStorage.getItem('tt_ctv_fb_signature') || ''; } catch (_) {}

  const layout = el('div', undefined, 'tt-fb-layout');

  // 1. Style selector section (Desktop: top-left 3x2, Mobile: #1 2x3)
  const stylesSec = el('section', undefined, 'tt-fb-section tt-fb-section-styles');
  const stylesHead = el('div', undefined, 'tt-fb-sec-head');
  stylesHead.append(
    el('span', 'Chọn phong cách', 'tt-fb-sec-title'),
    el('span', `${FB_TEMPLATES.length} mẫu`, 'tt-fb-sec-meta')
  );
  const styleGrid = el('div', undefined, 'tt-fb-style-grid');
  styleGrid.setAttribute('role', 'group');
  styleGrid.setAttribute('aria-label', 'Chọn phong cách bài đăng Facebook');
  const tplBtns = [];

  const ta = el('textarea', undefined, 'tt-fb-textarea');
  ta.id = 'tt-fb-post-textarea';
  ta.rows = 12;
  const stat = el('p', '', 'tt-fb-status');
  stat.setAttribute('role', 'status');

  const refreshPost = () => {
    tplBtns.forEach((b) => {
      const isActive = b.dataset.id === activeTpl;
      b.className = isActive ? 'tt-fb-style-btn is-active' : 'tt-fb-style-btn';
      b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
    ta.value = buildFbPostText({ hotel, detail, templateId: activeTpl, markup: curMarkup, ctvSignature: signature });
  };

  for (const t of FB_TEMPLATES) {
    const b = btn(t.label, () => {
      activeTpl = t.id;
      stat.textContent = '';
      refreshPost();
    }, 'tt-fb-style-btn');
    b.dataset.id = t.id;
    b.setAttribute('aria-pressed', t.id === activeTpl ? 'true' : 'false');
    tplBtns.push(b);
    styleGrid.append(b);
  }
  stylesSec.append(stylesHead, styleGrid);

  // 2. Signature / phone section (Desktop: top-right, Mobile: #2)
  const sigSec = el('section', undefined, 'tt-fb-section tt-fb-section-sig');
  const sigHead = el('div', undefined, 'tt-fb-sec-head');
  const sigLbl = el('label', 'Chữ ký / SĐT liên hệ', 'tt-fb-sec-title');
  sigLbl.setAttribute('for', 'tt-fb-sig-input');
  sigHead.append(sigLbl);
  const sigInput = el('input', undefined, 'tt-fb-sig-input');
  sigInput.id = 'tt-fb-sig-input';
  sigInput.type = 'text';
  sigInput.placeholder = 'VD: Linh \u00B7 Zalo 09xx.xxx.xxx';
  sigInput.value = signature;
  sigInput.oninput = () => {
    signature = sigInput.value;
    try { localStorage.setItem('tt_ctv_fb_signature', signature); } catch (_) {}
    refreshPost();
  };
  const sigHint = el('p', 'Tự nhớ cho lần sau, chèn cuối bài.', 'tt-fb-sig-hint');
  sigSec.append(sigHead, sigInput, sigHint);

  // 3. Editable Facebook post content section (Desktop: bottom-left, Mobile: #3)
  const contentSec = el('section', undefined, 'tt-fb-section tt-fb-section-content');
  const contentHead = el('div', undefined, 'tt-fb-sec-head');
  const contentLbl = el('label', 'Nội dung bài đăng Facebook', 'tt-fb-sec-title');
  contentLbl.setAttribute('for', 'tt-fb-post-textarea');
  contentHead.append(
    contentLbl,
    el('span', 'Có thể chỉnh sửa', 'tt-fb-sec-meta')
  );
  contentSec.append(contentHead, ta);

  // 4. Suggested photos section (Desktop: bottom-right, Mobile: #4)
  const photoSec = el('section', undefined, 'tt-fb-section tt-fb-section-photos');
  const cleanPhotos = (photos || []).map((p) => ({
    url: normalizeMediaUrl(p.url || p),
    thumb: normalizeMediaUrl(p.thumb || p.url || p),
    name: p.name || hotel.hotelName || 'Ảnh khách sạn'
  })).filter((p) => p.url).slice(0, 6);

  const photoHead = el('div', undefined, 'tt-fb-sec-head');
  photoHead.append(
    el('span', 'Ảnh đính kèm gợi ý', 'tt-fb-sec-title'),
    el('span', `${cleanPhotos.length} ảnh`, 'tt-fb-sec-meta')
  );
  photoSec.append(photoHead);

  if (cleanPhotos.length) {
    const photoGrid = el('div', undefined, cleanPhotos.length === 1 ? 'tt-fb-photo-grid is-single' : 'tt-fb-photo-grid');
    for (let i = 0; i < cleanPhotos.length; i++) {
      const ph = cleanPhotos[i];
      const a = el('a', undefined, 'tt-fb-photo-tile');
      a.href = ph.url;
      a.target = '_blank';
      a.rel = 'noopener';
      const thumbBox = el('span', undefined, 'tt-fb-photo-thumb');
      const im = el('img');
      im.src = ph.thumb || ph.url;
      im.alt = ph.name;
      im.loading = 'lazy';
      thumbBox.append(im);
      const caption = el('span', undefined, 'tt-fb-photo-caption');
      caption.append(
        el('span', cleanPhotos.length === 1 ? 'Ảnh khách sạn' : `Ảnh ${i + 1}`, 'tt-fb-photo-name'),
        el('span', 'Mở ảnh nét cao \u203A', 'tt-fb-photo-link')
      );
      a.append(thumbBox, caption);
      photoGrid.append(a);
    }
    photoSec.append(
      photoGrid,
      el('p', 'Giữ nguyên ảnh từ album hiện có. Bấm ảnh để mở bản nét cao lưu về máy.', 'tt-fb-photo-hint')
    );
  } else {
    photoSec.append(el('p', 'Chưa có ảnh gợi ý trong album hiện có.', 'tt-fb-photo-empty'));
  }

  layout.append(stylesSec, sigSec, contentSec, photoSec);

  // 5. Footer action bar (Copy edited textarea verbatim + subtle AI helper + status)
  const footer = el('footer', undefined, 'tt-fb-footer');
  const copyBtn = btn('Sao chép bài đăng Facebook', async () => {
    await onCopy?.(ta.value);
    stat.textContent = 'Đã sao chép bài đăng Facebook. Dán lên Facebook kèm ảnh phía trên nhé.';
  }, 'tt-fb-copy-btn');
  copyBtn.setAttribute('data-tt-fb-copy', '1');

  const aiBtn = btn('Mở AI viết biến thể mới (0đ)', async () => {
    const aiPrompt = `Hãy viết lại bài đăng Facebook bán phòng khách sạn dưới đây theo phong cách tự nhiên, tinh tế, dễ chốt đơn hơn (giữ nguyên đúng số giá và thông tin, không bịa thêm quyền lợi):\n\n${ta.value}`;
    await onCopy?.(aiPrompt);
    stat.textContent = 'Đã sao chép câu lệnh! Mở Gemini rồi dán (Ctrl+V) để nhận bài mới.';
    window.open('https://gemini.google.com/app', '_blank', 'noopener');
  }, 'tt-fb-ai-btn');

  const footerMeta = el('div', undefined, 'tt-fb-footer-meta');
  footerMeta.append(aiBtn, stat);
  footer.append(footerMeta, copyBtn);

  body.append(layout, footer);
  refreshPost();
  if (!dlg.open) dlg.showModal();
}

/* ===== 3. INCENTIVES (Product Push Bonus & Room-Night Milestone Tracking) ===== */
export function matchingProductBonuses(incentives, hotelId) {
  const list = Array.isArray(incentives?.pushBonuses) ? incentives.pushBonuses : [];
  return list.filter((b) => b && b.active !== false && (!b.hotelId || b.hotelId === hotelId));
}

export function computeMilestoneProgress(incentives, bookings = [], ctvUid = '') {
  const prog = incentives?.milestone || null;
  const tiers = Array.isArray(prog?.tiers) && prog.tiers.length
    ? [...prog.tiers].sort((a, b) => Number(a.nights || 0) - Number(b.nights || 0))
    : [{ nights: 10, reward: 'Quyền lợi mốc 10 đêm phòng' }, { nights: 20, reward: 'Quyền lợi mốc 20 đêm phòng' }];

  let confirmedNights = 0;
  let pendingNights = 0;
  for (const b of (Array.isArray(bookings) ? bookings : [])) {
    if (!b) continue;
    if (ctvUid && b.ctvUid && b.ctvUid !== ctvUid) continue;
    const status = String(b.status || '').toUpperCase();
    if (status === 'CANCELLED' || status === 'REJECTED') continue;
    const nights = Math.max(0, Number(b.eligibleRoomNights ?? (Number(b.rooms || 1) * Number(b.nights || 1))) || 0);
    if (status === 'COMPLETED' || status === 'CHECKED_OUT' || b.milestoneConfirmed === true) {
      confirmedNights += nights;
    } else if (status === 'CONFIRMED' || status === 'BOOKED' || status === 'PENDING' || status === 'NEW') {
      pendingNights += nights;
    }
  }

  const nextTier = tiers.find((t) => confirmedNights < Number(t.nights || 0)) || tiers[tiers.length - 1];
  const target = Number(nextTier?.nights || 10);
  const remaining = Math.max(0, target - confirmedNights);
  const pct = target > 0 ? Math.min(100, Math.round((confirmedNights / target) * 100)) : 0;
  const statusText = remaining > 0
    ? `Đã hoàn thành ${confirmedNights}/${target} đêm phòng. Còn ${remaining} đêm để đạt mốc.`
    : `Đã vượt mốc cao nhất (${confirmedNights}/${target} đêm phòng).`;

  return {
    title: prog?.title || 'Chương trình thưởng mốc đêm phòng Times Travel',
    period: prog?.period || '',
    tiers,
    confirmedNights,
    pendingNights,
    target,
    remaining,
    pct,
    nextTier,
    statusText
  };
}

export function openIncentiveDetailModal(hotel, bonuses = []) {
  const dlg = document.getElementById('tt-incentive-modal');
  const body = document.getElementById('tt-incentive-body');
  const titleEl = document.getElementById('tt-incentive-title');
  if (!dlg || !body) return;
  if (titleEl) titleEl.textContent = `Chương trình thưởng thêm · ${hotel?.hotelName || 'Times Travel'}`;
  body.replaceChildren();
  if (!bonuses.length) {
    body.append(el('p', 'Hiện chưa có đợt thưởng thêm cho sản phẩm này.', 'p4note'));
  } else {
    for (const b of bonuses) {
      const card = el('article', undefined, 'p4block tt-inc-card');
      card.append(el('h3', b.title || 'Chương trình đẩy bán đặc biệt'));
      if (b.reward) card.append(el('p', `Quyền lợi CTV: ${b.reward}`, 'tt-inc-reward'));
      if (b.roomScope) card.append(el('p', `Hạng phòng áp dụng: ${b.roomScope}`));
      if (b.stayDates) card.append(el('p', `Ngày ở đẩy bán: ${b.stayDates}`));
      if (b.minNights) card.append(el('p', `Số đêm áp dụng: tối thiểu ${b.minNights} đêm phòng`));
      if (b.conditions) card.append(el('p', `Điều kiện: ${b.conditions}`, 'p4note'));
      body.append(card);
    }
  }
  if (!dlg.open) dlg.showModal();
}
