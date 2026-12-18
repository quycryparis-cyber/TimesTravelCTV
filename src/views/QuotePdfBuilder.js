/* Times Travel CTV v6.6.0 — Bliss Hội An A4 Scoped PDF Builder (Mục 17 & Mục 18 Thẻ 8)
 * Zero-Emoji, Zero-CDN, Zero-NET/Profit Leakage, Multi-Page Table Header Repeat & Sequential Capture.
 */

import { viDate, CLOSING } from '../PortalData.js';
import { loadModernScreenshot, loadPdfLib } from '../utils/lazyVendor.js';

const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;
const PDF_PT_W = 595.28;
const PDF_PT_H = 841.89;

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
.tt-pdf-brand-title {
  margin: 0;
  font-family: 'Playfair Display', Georgia, 'Times New Roman', serif;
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
  font-family: 'Playfair Display', Georgia, 'Times New Roman', serif;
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
  font-weight: 700;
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
  font-weight: 700;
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
.tt-pdf-total-lbl {
  margin: 0;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: #163A32;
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
  font-family: 'Playfair Display', Georgia, 'Times New Roman', serif;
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

const money = (n) => Number.isSafeInteger(n)
  ? `${new Intl.NumberFormat('vi-VN').format(n)} đ`
  : '';

export function scrubPdfPublicText(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return '';
  const normalized = t
    .replace(/(\b(?:vnđ|vnd|đ))\s+net(?=\s*\/|\b)/giu, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (/(?:\bnett?\b|\bctv\b|giá\s*(?:vốn|nhập|ctv|đại\s*lý|ta|sỉ|gốc)|lãi\s*(?:ctv|dự\s*kiến|người\s*lớn|trẻ\s*em|em\s*bé)|cộng\s*lãi|nội\s*bộ|hoa\s*hồng|chứng\s*từ|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(normalized)) {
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
 * "Báo giá Times Travel - [Tên khách sạn] - [DD-MM-YYYY].pdf"
 */
export function formatQuotePdfFilename(hotelName, createdAt = new Date()) {
  const cleanHotel = sanitizeFilenameSegment(hotelName) || 'Khách sạn';
  const { dash } = formatVnDateParts(createdAt);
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

function readDefaultSenderInfo() {
  let senderName = '';
  let senderPhone = '';
  try {
    const raw = globalThis.window?.localStorage?.getItem('tt_ctv_sender_info');
    if (raw) {
      const parsed = JSON.parse(raw);
      senderName = String(parsed?.name || '').trim();
      senderPhone = String(parsed?.phone || '').trim();
    }
  } catch (_) {}
  return { senderName, senderPhone };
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
  const colgroup = mk('colgroup');
  for (const w of ['40%', '22%', '19%', '19%']) {
    const col = mk('col');
    col.style.width = w;
    colgroup.append(col);
  }
  tbl.append(colgroup);

  const thead = mk('thead');
  const htr = mk('tr');
  columns.forEach((colDef, idx) => {
    const th = mk('th', colDef, idx >= 2 ? 'is-num' : '');
    th.scope = 'col';
    htr.append(th);
  });
  thead.append(htr);
  tbl.append(thead);

  const tbody = mk('tbody');
  for (const r of rows) {
    const tr = mk('tr');
    tr.append(
      mk('td', r.item, 'is-item'),
      mk('td', r.qty, ''),
      mk('td', r.unitPrice, 'is-num'),
      mk('td', r.lineTotal, 'is-num is-line-total')
    );
    tbody.append(tr);
  }
  tbl.append(tbody);
  return tbl;
}

function buildPageShell(doc, {
  docKind,
  reportDateSlash,
  eyebrowText,
  hotelTitle,
  hotelAddress,
  compactHero = false,
  senderName = '',
  senderPhone = '',
  pageIndex = 1,
  totalPages = 1
}) {
  const mk = createDomHelper(doc);
  const page = mk('section', undefined, 'tt-pdf-a4-page');
  page.setAttribute('data-tt-pdf-page', String(pageIndex));

  const main = mk('div', undefined, 'tt-pdf-page-main');

  const top = mk('header', undefined, 'tt-pdf-top');
  const topLeft = mk('div', undefined, 'tt-pdf-top-left');
  topLeft.append(
    mk('p', 'TIMES TRAVEL', 'tt-pdf-brand-title'),
    mk('p', 'Du lịch nâng tầm trải nghiệm', 'tt-pdf-brand-sub')
  );
  const topRight = mk('div', undefined, 'tt-pdf-top-right');
  topRight.append(
    mk('p', docKind, 'tt-pdf-doc-kind'),
    mk('p', `Ngày báo giá: ${reportDateSlash}`, 'tt-pdf-doc-date')
  );
  top.append(topLeft, topRight);
  main.append(top);

  const hero = mk('div', undefined, compactHero ? 'tt-pdf-hero tt-pdf-hero-compact' : 'tt-pdf-hero');
  if (!compactHero && eyebrowText) {
    const eb = mk('p', undefined, 'tt-pdf-hero-eyebrow');
    eb.append(mk('span', '', 'tt-pdf-hero-rule'), mk('span', eyebrowText));
    hero.append(eb);
  }
  hero.append(mk('h1', hotelTitle || 'Times Travel Resort & Hotel', 'tt-pdf-hero-title'));
  if (!compactHero && hotelAddress) {
    hero.append(mk('p', hotelAddress, 'tt-pdf-hero-addr'));
  }
  main.append(hero);

  const footer = mk('footer', undefined, 'tt-pdf-footer');
  const footLeft = mk('div', undefined, 'tt-pdf-footer-left');
  footLeft.append(mk('p', 'Times Travel trân trọng kính gửi Quý khách.', 'tt-pdf-footer-thanks'));
  const cleanSenderName = scrubPdfPublicText(senderName);
  const cleanSenderPhone = scrubPdfPublicText(senderPhone);
  const senderParts = [cleanSenderName, cleanSenderPhone].filter(Boolean);
  const metaText = senderParts.length
    ? `timestravel.vn · Liên hệ tư vấn: ${senderParts.join(' - ')}`
    : 'timestravel.vn';
  footLeft.append(mk('p', metaText, 'tt-pdf-footer-meta'));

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

/**
 * Builds paginated A4 DOM container for Room Stay Quote (Mục 17 Bliss Hội An template).
 */
export function buildStayQuotePdfDocument({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  senderName = '',
  senderPhone = '',
  createdAt = new Date(),
  doc = globalThis.document
} = {}) {
  const mk = createDomHelper(doc);
  const { slash: reportDateSlash } = formatVnDateParts(createdAt);
  const fallbackSender = (!senderName && !senderPhone) ? readDefaultSenderInfo() : { senderName, senderPhone };
  const effSenderName = senderName || fallbackSender.senderName;
  const effSenderPhone = senderPhone || fallbackSender.senderPhone;

  const rawHotelName = String(vm?.hotelName || 'Khách sạn nghỉ dưỡng').trim();
  const displayHotelName = rawHotelName.replace(/\s+[1-5]\s*(?:\*|sao)\s*$/i, '').trim() || rawHotelName;
  const starNumber = vm?.stars || (/([1-5])\s*(?:\*|sao)/i.exec(rawHotelName)?.[1] ?? null);
  const eyebrowParts = [];
  if (vm?.province) eyebrowParts.push(String(vm.province).toUpperCase());
  if (starNumber) {
    const isResort = /resort|wellness|villa/i.test(rawHotelName);
    eyebrowParts.push(`${isResort ? 'RESORT' : 'KHÁCH SẠN'} ${starNumber} SAO`);
  }
  const eyebrowText = eyebrowParts.join(' / ') || 'NGHỈ DƯỠNG CAO CẤP';
  const hotelAddress = [vm?.address, vm?.province].filter(Boolean).join(', ');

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
  addStayCell('HẠNG PHÒNG', vm?.roomName || 'Tiêu chuẩn');
  addStayCell('NHẬN - TRẢ PHÒNG', dateRangeStr);
  addStayCell('THỜI GIAN', nightsVal > 0 ? `${nightsVal} đêm` : 'Chưa hợp lệ');
  addStayCell('SỐ LƯỢNG', guestQtyStr);
  sec01.append(stayGrid);

  // Build Cost Rows for Section 02
  const costRows = [];
  if (vm?.showRoomTotal && Number.isSafeInteger(vm?.roomTotal) && vm.roomTotal > 0) {
    const nightBreakdown = Array.isArray(vm?.nightBreakdown) && vm.nightBreakdown.length > 1
      ? vm.nightBreakdown
      : null;
    if (nightBreakdown) {
      for (const seg of nightBreakdown) {
        const segNights = Number(seg.nights || 1);
        const segUnit = Number(seg.sellingPerNight || 0);
        const segTotal = segUnit * (vm.rooms || 1) * segNights;
        costRows.push({
          item: `Phòng ${vm.roomName || ''}${seg.rangeDisplay ? ` (${seg.rangeDisplay})` : ''}`.trim(),
          qty: `${vm.rooms || 1} ${vm.unitNoun || 'phòng'} x ${segNights} đêm`,
          unitPrice: money(segUnit),
          lineTotal: money(segTotal)
        });
      }
    } else {
      const baseRoomOnly = Number.isSafeInteger(vm?.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0
        ? vm.baseRoomOnlyTotal
        : vm.roomTotal;
      const perNightDisplay = Number.isSafeInteger(vm?.roomPerNight) && vm.roomPerNight > 0
        ? vm.roomPerNight
        : Math.round(baseRoomOnly / Math.max(1, (vm.rooms || 1) * Math.max(1, nightsVal)));
      costRows.push({
        item: `Phòng ${vm.roomName || 'Tiêu chuẩn'}`.trim(),
        qty: `${vm.rooms || 1} ${vm.unitNoun || 'phòng'} x ${nightsVal} đêm`,
        unitPrice: money(perNightDisplay),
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
          item: scrubPdfPublicText(sLine.label) || 'Phụ thu Lễ / Tết bắt buộc',
          qty: computedQty,
          unitPrice: unitVal !== null ? money(unitVal) : 'Theo quy định',
          lineTotal: money(sLine.total)
        });
      }
    }

    if (vm?.childSurchargeStatus === 'CONFIRMED') {
      const childTotalLabel = vm.childSurchargeAllFree
        ? '0 đ (Miễn phí theo chính sách)'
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

  // Extra room comparison rows (if CTV selected extra rooms)
  const validExtras = (Array.isArray(extraRoomModels) ? extraRoomModels : [])
    .filter((ex) => ex?.vm?.showRoomTotal && Number.isSafeInteger(ex.vm.roomTotal));

  // Build Total / Provisional / Incomplete summary block
  const buildTotalOrStatusNode = () => {
    if (!vm?.showRoomTotal) {
      const alertBox = mk('div', undefined, 'tt-pdf-incomplete-box');
      const lines = Array.isArray(vm?.pricingLines) && vm.pricingLines.length
        ? vm.pricingLines
        : [vm?.statusNote || 'Chưa có giá áp dụng cho giai đoạn chọn — vui lòng liên hệ Sales kiểm tra.'];
      for (const ln of lines) {
        const cleanLn = scrubPdfPublicText(ln);
        if (cleanLn) alertBox.append(mk('p', cleanLn, 'tt-pdf-incomplete-line'));
      }
      return alertBox;
    }

    const roomOnlyVal = Number.isSafeInteger(vm?.baseRoomOnlyTotal) && vm.baseRoomOnlyTotal > 0
      ? vm.baseRoomOnlyTotal
      : vm.roomTotal;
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
      bd.append(mk('span', `Tiền phòng: ${money(roomOnlyVal)}`));
      if (mandVal > 0) {
        bd.append(mk('span', `Phụ thu bắt buộc: ${money(mandVal)}`));
      }
      if (vm.childSurchargeStatus === 'CONFIRMED') {
        const childTxt = vm.childSurchargeAllFree ? '0 đ (Miễn phí theo chính sách)' : money(vm.childSurchargeTotal);
        bd.append(mk('span', `Phụ thu trẻ em: ${childTxt}`));
        bd.append(mk('span', `Tổng tiền (đã gồm phụ thu trẻ em): ${money(vm.grandTotal)}`));
      }
      for (const optTxt of optionalList) {
        bd.append(mk('span', `Tùy chọn (không cộng tự động): ${scrubPdfPublicText(optTxt)}`));
      }
      left.append(bd);
      box.append(left, mk('p', money(vm.grandTotal), 'tt-pdf-total-val'));
      return box;
    }

    // Provisional room-only total (unconfirmed child surcharge or missing mandatory surcharge)
    const provBox = mk('div', undefined, 'tt-pdf-total-box is-provisional');
    const left = mk('div');
    left.append(mk('p', 'TẠM TÍNH TIỀN PHÒNG', 'tt-pdf-total-lbl'));
    const bd = mk('div', undefined, 'tt-pdf-total-breakdown');
    bd.append(mk('span', `Tiền phòng: ${money(roomOnlyVal)}`));
    if (mandVal > 0) {
      bd.append(mk('span', `Phụ thu bắt buộc đã xác định: ${money(mandVal)}`));
    }
    if (vm?.unconfirmedMandatoryNote) {
      bd.append(mk('span', scrubPdfPublicText(vm.unconfirmedMandatoryNote)));
    } else if (Array.isArray(vm?.unconfirmedMandatorySurcharges) && vm.unconfirmedMandatorySurcharges.length) {
      const names = vm.unconfirmedMandatorySurcharges.map((x) => typeof x === 'string' ? x : x?.label).filter(Boolean);
      if (names.length) {
        bd.append(mk('span', scrubPdfPublicText(`Chưa gồm phụ thu bắt buộc cần Sales xác nhận: ${names.join('; ')}`)));
      }
    }
    if (vm?.childSurchargeStatus === 'UNCONFIRMED') {
      bd.append(mk('span', 'Chưa gồm phụ thu trẻ em, nếu có'));
    }
    for (const optTxt of optionalList) {
      bd.append(mk('span', `Tùy chọn (không cộng tự động): ${scrubPdfPublicText(optTxt)}`));
    }
    left.append(bd);
    provBox.append(left, mk('p', money(roomOnlyVal), 'tt-pdf-total-val'));
    return provBox;
  };

  // Section 03: Quyền lợi & ưu đãi
  const cleanIncludes = (Array.isArray(policies?.includes) ? policies.includes : [])
    .map(scrubPdfPublicText)
    .filter(Boolean);
  const cleanConditions = (Array.isArray(policies?.conditions) ? policies.conditions : [])
    .map(scrubPdfPublicText)
    .filter(Boolean);

  let sec03 = null;
  if (cleanIncludes.length || cleanConditions.length) {
    sec03 = makeSection(doc, '03', 'Quyền lợi & ưu đãi');
    const hasBoth = cleanIncludes.length > 0 && cleanConditions.length > 0;
    const bGrid = mk('div', undefined, hasBoth ? 'tt-pdf-benefits-grid' : 'tt-pdf-benefits-grid is-single');
    if (cleanIncludes.length) {
      const col1 = mk('div', undefined, 'tt-pdf-benefits-col');
      col1.append(mk('p', 'QUYỀN LỢI BAO GỒM', 'tt-pdf-subhead'));
      const ul1 = mk('ul', undefined, 'tt-pdf-bullet-list');
      for (const item of cleanIncludes) ul1.append(mk('li', item));
      col1.append(ul1);
      bGrid.append(col1);
    }
    if (cleanConditions.length) {
      const col2 = mk('div', undefined, 'tt-pdf-benefits-col');
      col2.append(mk('p', 'ĐIỀU KIỆN ÁP DỤNG', 'tt-pdf-subhead'));
      const ul2 = mk('ul', undefined, 'tt-pdf-bullet-list');
      for (const item of cleanConditions) ul2.append(mk('li', item));
      col2.append(ul2);
      bGrid.append(col2);
    }
    sec03.append(bGrid);
  }

  // Section 04: Phụ thu trẻ em
  const childColumns = parseChildPolicyColumnsForPdf(policies?.childrenAndSurcharges || []);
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

  // Extra rooms optional block
  let extraSec = null;
  if (validExtras.length) {
    extraSec = makeSection(doc, '', 'Các hạng phòng lựa chọn thêm cùng kỳ nghỉ');
    const ul = mk('ul', undefined, 'tt-pdf-bullet-list');
    for (const ex of validExtras) {
      const evm = ex.vm;
      const totalPart = evm.showGrandTotal
        ? `Tổng ${money(evm.grandTotal)}`
        : `Tiền phòng ${money(evm.roomTotal)} (Chưa gồm phụ thu trẻ em, nếu có)`;
      const ratePart = ex.nightRateLabel ? `${ex.nightRateLabel} · ` : '';
      const salesPart = evm.needsSalesAllotmentCheck ? ' · Liên hệ Sales kiểm quỹ' : '';
      ul.append(mk('li', `${evm.roomName}: ${ratePart}${totalPart}${salesPart}`));
    }
    extraSec.append(ul);
  }

  // Hold / Sales Check Notice Box
  const holdBox = mk('div', undefined, 'tt-pdf-hold-box');
  holdBox.append(mk('p', 'XÁC NHẬN TRƯỚC KHI ĐẶT', 'tt-pdf-hold-title'));
  const holdMsgParts = ['Chưa giữ phòng, vui lòng xác nhận với Sales.'];
  if (vm?.needsSalesAllotmentCheck) {
    holdMsgParts.push('Liên hệ Sales kiểm quỹ, xác nhận giá và tình trạng phòng trước khi chuyển khoản.');
  }
  holdBox.append(mk('p', holdMsgParts.join(' '), 'tt-pdf-hold-text'));

  // Paginate cleanly across .tt-pdf-a4-page nodes without cutting any table row in half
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
  const firstPageBlocks = [sec01];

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

  // Distribute remaining sections (extraSec, sec03, sec04, holdBox) with page-budget guard
  const tailBlocks = [
    extraSec ? { node: extraSec, weight: 80 + validExtras.length * 24 } : null,
    sec03 ? { node: sec03, weight: 90 + Math.max(cleanIncludes.length, cleanConditions.length) * 28 } : null,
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
  const styleEl = mk('style', SCOPED_PDF_CSS, 'tt-pdf-scoped-css');
  wrapper.append(styleEl);

  const totalPages = pageBlocksList.length;
  pageBlocksList.forEach((blocks, idx) => {
    const { page, main } = buildPageShell(doc, {
      docKind: 'BÁO GIÁ NGHỈ DƯỠNG',
      reportDateSlash,
      eyebrowText,
      hotelTitle: displayHotelName,
      hotelAddress,
      compactHero: idx > 0,
      senderName: effSenderName,
      senderPhone: effSenderPhone,
      pageIndex: idx + 1,
      totalPages
    });
    for (const b of blocks) main.append(b);
    wrapper.append(page);
  });

  return wrapper;
}

/**
 * Builds paginated A4 DOM container for Sanitized Combo Quote (Mục 18 — 0 NET/profit leakage).
 */
export function buildComboQuotePdfDocument({
  sanitizedPayload,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  createdAt = null,
  doc = globalThis.document
} = {}) {
  const mk = createDomHelper(doc);
  const p = sanitizedPayload || {};
  const effectiveDate = createdAt || (p.createdAtIso ? new Date(p.createdAtIso) : new Date());
  const { slash: reportDateSlash } = formatVnDateParts(effectiveDate);
  const fallbackSender = (!p.senderName && !p.senderPhone)
    ? readDefaultSenderInfo()
    : { senderName: p.senderName, senderPhone: p.senderPhone };

  const hotelTitle = String(p.hotelName || 'Times Travel Combo').trim();
  const docKind = p.isCombo ? 'BÁO GIÁ COMBO DU LỊCH' : 'BÁO GIÁ NGHỈ DƯỠNG';

  // Section 01: Thông tin hành trình & lưu trú
  const sec01 = makeSection(doc, '01', 'Thông tin lưu trú & hành trình');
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

  addCell('HẠNG PHÒNG', p.roomsSummary || 'Theo gói combo');
  addCell('NGÀY ĐI - NGÀY VỀ', (p.fromDate && p.toDate) ? `${viDate(p.fromDate)} - ${viDate(p.toDate)}` : 'Đang cập nhật');
  addCell('THỜI GIAN', p.nights > 0 ? `${p.nights} đêm` : 'Theo lịch trình');
  addCell('SỐ LƯỢNG KHÁCH', paxParts.join(', ') || 'Chưa nhập khách');
  sec01.append(stayGrid);

  // Section 02: Chi tiết chi phí theo đầu người
  const costRows = (Array.isArray(p.perPersonLines) ? p.perPersonLines : []).map((line) => ({
    item: line.label || 'Hành khách',
    qty: `${line.count} khách`,
    unitPrice: line.isFreeDisplay ? 'Miễn phí' : (line.displayUnitPrice || 'Đang cập nhật'),
    lineTotal: line.isFreeDisplay ? 'Miễn phí' : (line.displayLineTotal || 'Đang cập nhật')
  }));

  const tableColumns = ['NHÓM HÀNH KHÁCH', 'SỐ LƯỢNG', 'ĐƠN GIÁ / KHÁCH', 'THÀNH TIỀN'];
  const MAX_ROWS_FIRST = 7;
  const MAX_ROWS_NEXT = 14;
  const rowChunks = [];
  if (costRows.length > 0) {
    rowChunks.push(costRows.slice(0, MAX_ROWS_FIRST));
    for (let i = MAX_ROWS_FIRST; i < costRows.length; i += MAX_ROWS_NEXT) {
      rowChunks.push(costRows.slice(i, i + MAX_ROWS_NEXT));
    }
  }

  const buildComboTotalNode = () => {
    if (p.canFinalizeClientQuote && Number.isFinite(p.grandTotal)) {
      const box = mk('div', undefined, 'tt-pdf-total-box');
      const left = mk('div');
      left.append(mk('p', 'TỔNG TIỀN TRỌN GÓI', 'tt-pdf-total-lbl'));
      left.append(mk('p', 'Tổng cộng cả đoàn theo cơ cấu khách đã chọn', 'tt-pdf-total-sub'));
      box.append(left, mk('p', p.displayGrandTotal || money(p.grandTotal), 'tt-pdf-total-val'));
      return box;
    }
    const alertBox = mk('div', undefined, 'tt-pdf-incomplete-box');
    const msgs = [
      ...(p.missingMessages || []),
      ...(p.ageWarningMessages || []),
      ...(p.staleMessages || [])
    ].map(scrubPdfPublicText).filter(Boolean);
    if (!msgs.length) msgs.push('Chưa đủ dữ liệu để chốt giá trọn gói — vui lòng kiểm tra với Sales.');
    for (const m of msgs) alertBox.append(mk('p', m, 'tt-pdf-incomplete-line'));
    return alertBox;
  };

  // Section 03: Dịch vụ bao gồm & Quyền lợi
  const scopeList = [
    ...(Array.isArray(p.includedScope) ? p.includedScope : []),
    ...(Array.isArray(policies?.includes) ? policies.includes : [])
  ].map(scrubPdfPublicText).filter(Boolean);
  const condList = [
    ...(Array.isArray(p.conditions) ? p.conditions : []),
    ...(Array.isArray(policies?.conditions) ? policies.conditions : [])
  ].map(scrubPdfPublicText).filter(Boolean);

  let sec03 = null;
  if (scopeList.length || condList.length) {
    sec03 = makeSection(doc, '03', 'Quyền lợi & dịch vụ bao gồm');
    const hasBoth = scopeList.length > 0 && condList.length > 0;
    const grid = mk('div', undefined, hasBoth ? 'tt-pdf-benefits-grid' : 'tt-pdf-benefits-grid is-single');
    if (scopeList.length) {
      const c1 = mk('div', undefined, 'tt-pdf-benefits-col');
      c1.append(mk('p', 'DỊCH VỤ TRONG GÓI', 'tt-pdf-subhead'));
      const ul = mk('ul', undefined, 'tt-pdf-bullet-list');
      for (const it of scopeList) ul.append(mk('li', it));
      c1.append(ul);
      grid.append(c1);
    }
    if (condList.length) {
      const c2 = mk('div', undefined, 'tt-pdf-benefits-col');
      c2.append(mk('p', 'ĐIỀU KIỆN ÁP DỤNG', 'tt-pdf-subhead'));
      const ul = mk('ul', undefined, 'tt-pdf-bullet-list');
      for (const it of condList) ul.append(mk('li', it));
      c2.append(ul);
      grid.append(c2);
    }
    sec03.append(grid);
  }

  // Section 04: Phụ thu trẻ em (if hotel policies present)
  const childColumns = parseChildPolicyColumnsForPdf(policies?.childrenAndSurcharges || []);
  let sec04 = null;
  if (childColumns.length) {
    sec04 = makeSection(doc, '04', 'Phụ thu trẻ em');
    const cGrid = mk('div', undefined, 'tt-pdf-child-cols');
    for (const col of childColumns) {
      const card = mk('div', undefined, 'tt-pdf-child-card');
      card.append(mk('p', col.title, 'tt-pdf-child-title'), mk('p', col.body, 'tt-pdf-child-body'));
      cGrid.append(card);
    }
    sec04.append(cGrid);
  }

  const holdBox = mk('div', undefined, 'tt-pdf-hold-box');
  holdBox.append(mk('p', 'XÁC NHẬN TRƯỚC KHI ĐẶT', 'tt-pdf-hold-title'));
  const holdText = p.provisionalHoldNotice
    ? 'Tạm tính, chưa giữ chỗ — vui lòng xác nhận tình trạng phòng và vé/xe với Sales tại thời điểm đặt.'
    : 'Chưa giữ phòng, vui lòng xác nhận với Sales.';
  holdBox.append(mk('p', holdText, 'tt-pdf-hold-text'));

  const pageBlocksList = [];
  if (rowChunks.length <= 1) {
    const sec02 = makeSection(doc, '02', 'Chi tiết chi phí');
    if (rowChunks.length === 1) sec02.append(buildCostTableNode(doc, tableColumns, rowChunks[0]));
    sec02.append(buildComboTotalNode());
    pageBlocksList.push([sec01, sec02]);
  } else {
    const sec02First = makeSection(doc, '02', 'Chi tiết chi phí');
    sec02First.append(buildCostTableNode(doc, tableColumns, rowChunks[0]));
    pageBlocksList.push([sec01, sec02First]);
    for (let i = 1; i < rowChunks.length; i++) {
      const sec02Cont = makeSection(doc, '02', 'Chi tiết chi phí (tiếp)');
      sec02Cont.append(buildCostTableNode(doc, tableColumns, rowChunks[i]));
      if (i === rowChunks.length - 1) sec02Cont.append(buildComboTotalNode());
      pageBlocksList.push([sec02Cont]);
    }
  }

  for (const extraNode of [sec03, sec04, holdBox].filter(Boolean)) {
    pageBlocksList[pageBlocksList.length - 1].push(extraNode);
  }

  const wrapper = mk('div', undefined, 'tt-pdf-doc tt-quote-pdf-sheet');
  wrapper.setAttribute('data-tt-quote-pdf', '1');
  wrapper.append(mk('style', SCOPED_PDF_CSS, 'tt-pdf-scoped-css'));

  const totalPages = pageBlocksList.length;
  pageBlocksList.forEach((blocks, idx) => {
    const { page, main } = buildPageShell(doc, {
      docKind,
      reportDateSlash,
      eyebrowText: p.isCombo ? 'COMBO NGHỈ DƯỠNG & DI CHUYỂN' : 'NGHỈ DƯỠNG CAO CẤP',
      hotelTitle,
      hotelAddress: '',
      compactHero: idx > 0,
      senderName: fallbackSender.senderName,
      senderPhone: fallbackSender.senderPhone,
      pageIndex: idx + 1,
      totalPages
    });
    for (const b of blocks) main.append(b);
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

/**
 * Renders pre-built `.tt-pdf-a4-page` nodes sequentially to an A4 PDF via modern-screenshot + pdf-lib.
 * Prefers `domToJpeg` (scale: 2, quality: 0.95, backgroundColor: '#FFFFFF') + `embedJpg`,
 * automatically falling back to `domToPng` + `embedPng` when running under PNG-only mocks.
 */
export async function exportPdfDocumentNode({
  docNode,
  hotelName = 'Khách sạn',
  filename = '',
  createdAt = new Date(),
  onStatus = null,
  doc = globalThis.document
} = {}) {
  if (!doc || !doc.body) {
    throw new Error('DOM unavailable for PDF export');
  }
  const outName = filename || formatQuotePdfFilename(hotelName, createdAt);
  const pageNodes = Array.from(docNode.querySelectorAll('.tt-pdf-a4-page'));
  const targets = pageNodes.length ? pageNodes : [docNode];
  const sheetText = targets.map((p) => p.textContent || '').join('\n');

  const stage = doc.createElement('div');
  stage.className = 'tt-quote-pdf-stage';
  stage.setAttribute('aria-hidden', 'true');
  stage.append(docNode);
  doc.body.append(stage);

  try {
    onStatus?.('Đang tạo file PDF báo giá chuẩn A4...');
    if (doc.fonts?.ready) {
      try { await doc.fonts.ready; } catch (_) {}
    }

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
      sheetText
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
      return { ok: true, mode: 'print', filename: outName, pageCount: targets.length, sheetText };
    }
    onStatus?.('Không thể xuất PDF trên thiết bị này. Vui lòng dùng nút Sao chép báo giá gửi Zalo.');
    return { ok: false, mode: 'unavailable', error: err, filename: outName, pageCount: targets.length, sheetText };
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
  filename = '',
  createdAt = new Date(),
  onStatus = null
} = {}) {
  const doc = globalThis.document;
  if (!doc || !doc.body) throw new Error('DOM unavailable for PDF export');
  const docNode = buildStayQuotePdfDocument({
    vm,
    policies,
    extraRoomModels,
    closing,
    senderName,
    senderPhone,
    createdAt,
    doc
  });
  return exportPdfDocumentNode({
    docNode,
    hotelName: vm?.hotelName || 'Khách sạn',
    filename,
    createdAt,
    onStatus,
    doc
  });
}

export async function exportComboQuotePdf({
  sanitizedPayload,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  filename = '',
  createdAt = null,
  onStatus = null
} = {}) {
  const doc = globalThis.document;
  if (!doc || !doc.body) throw new Error('DOM unavailable for PDF export');
  const effDate = createdAt || (sanitizedPayload?.createdAtIso ? new Date(sanitizedPayload.createdAtIso) : new Date());
  const docNode = buildComboQuotePdfDocument({
    sanitizedPayload,
    policies,
    createdAt: effDate,
    doc
  });
  return exportPdfDocumentNode({
    docNode,
    hotelName: sanitizedPayload?.hotelName || 'Khách sạn',
    filename,
    createdAt: effDate,
    onStatus,
    doc
  });
}
