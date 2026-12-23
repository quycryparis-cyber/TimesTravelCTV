/**
 * Times Travel CTV v6.8.30 — Deal Hot Banner View (Mục 17 Thẻ 19)
 * - 3 preset templates (Deal Hot tuần này, Deal cuối tuần T6 09:00–CN giờ VN, Flash Deal) — 100% OFF by default.
 * - Mounted on Home strictly below StopSalesBannerView and above Home Banner Grid / Featured Promotions (0 Slider overlap).
 * - Browser-safe UTC+7 schedule evaluator; automatically filters out sold-out (remainingQuota <= 0) & expired (rateValidTo < todayVnIso) items.
 * - Hides container completely (hidden = true, 0 vertical height) when all 3 programs are OFF or 0 active valid deals exist.
 * - Turning OFF mid-run never breaks existing holds or orders.
 * - Zero Unicode Emoji, Zero CDN, Zero static ops/* imports (Zero-KB CTV Isolation).
 */

export const DEAL_HOT_BANNER_SLOT_ID = 'deal-hot-below-stop-sales';
export const DEAL_HOT_BANNER_STYLE_ID = 'tt-dealhot-banner-styles';

export const DEFAULT_DEAL_HOT_PROGRAMS = Object.freeze([
  Object.freeze({
    id: 'deal_hot_weekly',
    templateKey: 'WEEKLY_DEAL_HOT',
    title: 'Deal Hot tuần này',
    subtitle: 'Ưu đãi chọn lọc mở bán trong tuần',
    enabled: false,
    scheduleType: 'weekly',
    startDayOfWeekVn: 1,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_weekend',
    templateKey: 'WEEKEND_DEAL',
    title: 'Deal cuối tuần',
    subtitle: 'Thứ 6 09:00 đến Chủ nhật (giờ Việt Nam)',
    enabled: false,
    scheduleType: 'weekend_fri9_sun',
    startDayOfWeekVn: 5,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_flash',
    templateKey: 'FLASH_DEAL',
    title: 'Flash Deal',
    subtitle: 'Mở bán khung giờ ngắn — số lượng có hạn',
    enabled: false,
    scheduleType: 'fixed_window',
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  })
]);

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEAL_HOT_CSS = `
.tt-dealhot-host {
  position: relative;
  z-index: 1;
  margin: 12px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tt-dealhot-host[hidden] {
  display: none !important;
  margin: 0 !important;
  padding: 0 !important;
  height: 0 !important;
}
.tt-dealhot-program {
  border: 1px solid #e2d5c8;
  border-radius: 14px;
  background: linear-gradient(180deg, #fffdf9 0%, #faf5ee 100%);
  padding: 14px 16px;
  box-shadow: 0 2px 10px rgba(19, 60, 49, 0.06);
}
.tt-dealhot-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.tt-dealhot-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.tt-dealhot-kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #ffffff;
  background: #133c31;
  padding: 3px 9px;
  border-radius: 999px;
  width: fit-content;
}
.tt-dealhot-title {
  margin: 0;
  font-size: 1.08rem;
  font-weight: 800;
  color: #133c31;
  line-height: 1.3;
}
.tt-dealhot-sub {
  margin: 0;
  font-size: 0.84rem;
  color: #5b534a;
}
.tt-dealhot-schedule-pill {
  font-size: 0.76rem;
  font-weight: 700;
  color: #8c4a2b;
  background: #fdf0e6;
  border: 1px solid #ecc9b2;
  border-radius: 999px;
  padding: 4px 10px;
  white-space: nowrap;
}
.tt-dealhot-banner-media {
  width: 100%;
  border-radius: 10px;
  overflow: hidden;
  margin-bottom: 12px;
  background: #f1ece4;
}
.tt-dealhot-banner-img {
  width: 100%;
  height: auto;
  max-height: 220px;
  object-fit: cover;
  display: block;
}
.tt-dealhot-banner-img-mobile {
  display: none;
}
.tt-dealhot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(235px, 1fr));
  gap: 12px;
}
.tt-dealhot-card {
  border: 1px solid #e6ddd2;
  border-radius: 12px;
  background: #ffffff;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  justify-content: space-between;
}
.tt-dealhot-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.tt-dealhot-card-badge {
  font-size: 0.72rem;
  font-weight: 700;
  color: #133c31;
  background: #e6f4ee;
  border-radius: 999px;
  padding: 2px 8px;
}
.tt-dealhot-card-quota {
  font-size: 0.74rem;
  font-weight: 700;
  color: #9a3412;
  background: #fff3eb;
  border-radius: 999px;
  padding: 2px 8px;
}
.tt-dealhot-card-title {
  margin: 0;
  font-size: 0.96rem;
  font-weight: 700;
  color: #111827;
  line-height: 1.35;
}
.tt-dealhot-card-meta {
  margin: 0;
  font-size: 0.8rem;
  color: #6b7280;
}
.tt-dealhot-card-price-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-dealhot-price {
  font-size: 1rem;
  font-weight: 800;
  color: #b45309;
}
.tt-dealhot-orig-price {
  font-size: 0.8rem;
  color: #9ca3af;
  text-decoration: line-through;
}
.tt-dealhot-card-acts {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 2px;
}
.tt-dealhot-card-acts button {
  flex: 1 1 auto;
  min-height: 34px;
  font-size: 0.82rem;
}
@media (max-width: 767px) {
  .tt-dealhot-program {
    padding: 12px;
  }
  .tt-dealhot-banner-img-desktop {
    display: none;
  }
  .tt-dealhot-banner-img-mobile {
    display: block;
    max-height: 168px;
  }
  .tt-dealhot-grid {
    grid-template-columns: 1fr;
  }
}
`;

function formatVndSimple(amount) {
  const n = Math.round(Number(amount));
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}

function formatIsoDateVi(iso) {
  const s = String(iso || '').trim().slice(0, 10);
  if (!ISO_DAY_RE.test(s)) return s;
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}

function isSafeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  return /^https?:\/\//i.test(s) || /^\.?\/assets\//i.test(s);
}

/**
 * Pure UTC+7 YYYY-MM-DD calculator (browser-safe mirror of loyaltyCore.getVnTodayIso).
 */
export function getVnTodayIsoBrowser(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnDate = new Date(ms + 7 * 3600 * 1000);
  const y = vnDate.getUTCFullYear();
  const m = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Pure browser-safe UTC+7 schedule & stock/expiry evaluator for a Deal Hot program.
 * Mirrors functions/_lib/loyaltyCore.js:evaluateDealHotScheduleVn without importing server code.
 */
export function evaluateDealHotScheduleVnBrowser(program = {}, nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  if (!program || typeof program !== 'object' || program.enabled !== true) {
    return { active: false, reason: 'DISABLED_DEFAULT_OFF', validProducts: [], todayVn: getVnTodayIsoBrowser(ms) };
  }
  const todayVn = getVnTodayIsoBrowser(ms);
  const vnDate = new Date(ms + 7 * 3600 * 1000);
  const dow = vnDate.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat
  const hour = vnDate.getUTCHours();

  let inWindow = true;
  if (program.scheduleType === 'weekend_fri9_sun') {
    inWindow = (dow === 5 && hour >= 9) || dow === 6 || dow === 0;
  } else if (program.scheduleType === 'fixed_window') {
    const startMs = Date.parse(String(program.startIsoVn || ''));
    const endMs = Date.parse(String(program.endIsoVn || ''));
    if (Number.isFinite(startMs) && ms < startMs) inWindow = false;
    if (Number.isFinite(endMs) && ms > endMs) inWindow = false;
  } else if (program.scheduleType === 'weekly') {
    const startMs = Date.parse(String(program.startIsoVn || ''));
    const endMs = Date.parse(String(program.endIsoVn || ''));
    if (Number.isFinite(startMs) && ms < startMs) inWindow = false;
    if (Number.isFinite(endMs) && ms > endMs) inWindow = false;
  }

  if (!inWindow) {
    return { active: false, reason: 'OUTSIDE_VN_WINDOW', validProducts: [], todayVn };
  }

  const products = Array.isArray(program.products) ? program.products : [];
  const validProducts = products.filter((p) => {
    if (!p || typeof p !== 'object' || p.disabled === true) return false;
    const stock = p.remainingQuota === undefined || p.remainingQuota === null ? 1 : Number(p.remainingQuota);
    if (!Number.isFinite(stock) || stock <= 0) return false;
    const exp = String(p.rateValidTo || p.validTo || '').trim().slice(0, 10);
    if (ISO_DAY_RE.test(exp) && exp < todayVn) return false;
    return true;
  });

  return {
    active: validProducts.length > 0,
    reason: validProducts.length > 0 ? 'ACTIVE' : 'NO_VALID_PRODUCTS',
    validProducts,
    todayVn
  };
}

/**
 * Evaluates all Deal Hot programs and returns only active programs with valid, in-stock, non-expired products.
 */
export function resolveActiveDealHotPrograms(programs = [], nowMs = Date.now()) {
  const list = Array.isArray(programs) && programs.length ? programs : DEFAULT_DEAL_HOT_PROGRAMS;
  const active = [];
  for (const prog of list) {
    if (!prog || typeof prog !== 'object') continue;
    const evalRes = evaluateDealHotScheduleVnBrowser(prog, nowMs);
    if (evalRes.active && evalRes.validProducts.length > 0) {
      active.push({
        ...prog,
        validProducts: evalRes.validProducts,
        todayVn: evalRes.todayVn
      });
    }
  }
  return active;
}

export function formatDealHotScheduleLabel(program = {}) {
  const type = String(program.scheduleType || '').trim();
  if (type === 'weekend_fri9_sun') return 'Thứ 6 09:00 – Chủ nhật (giờ VN)';
  if (type === 'fixed_window') {
    const start = String(program.startIsoVn || '').slice(0, 10);
    const end = String(program.endIsoVn || '').slice(0, 10);
    if (ISO_DAY_RE.test(start) && ISO_DAY_RE.test(end)) {
      return `Flash Deal: ${formatIsoDateVi(start)} – ${formatIsoDateVi(end)} (giờ VN)`;
    }
    return 'Khung giờ Flash Deal (giờ VN)';
  }
  return 'Mở bán trong tuần (giờ VN)';
}

export function ensureDealHotBannerStyles(doc = globalThis.document) {
  if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(DEAL_HOT_BANNER_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = DEAL_HOT_BANNER_STYLE_ID;
  st.textContent = DEAL_HOT_CSS;
  doc.head.appendChild(st);
}

function mk(doc, tag, text, cls) {
  const node = doc.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text).normalize('NFC');
  if (cls) node.className = cls;
  return node;
}

/**
 * Renders active Deal Hot banners into `host`.
 * Strictly hides `host` (`hidden = true`, empty children, 0 height) whenever all programs are OFF
 * or outside UTC+7 window or 0 valid/in-stock/unexpired products remain.
 */
export function renderDealHotBanner(host, programs = [], opts = {}) {
  if (!host) return null;
  const doc = opts.doc || host.ownerDocument || globalThis.document;
  if (!doc) return null;
  ensureDealHotBannerStyles(doc);

  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const active = resolveActiveDealHotPrograms(programs, nowMs);

  host.setAttribute('data-tt-slot', DEAL_HOT_BANNER_SLOT_ID);
  host.classList?.add?.('tt-dealhot-host');

  if (!active.length) {
    host.hidden = true;
    host.setAttribute('data-tt-dealhot-active', '0');
    host.replaceChildren();
    return null;
  }

  host.hidden = false;
  host.setAttribute('data-tt-dealhot-active', String(active.length));
  host.replaceChildren();

  const isMobile = Boolean(opts.isMobile);

  for (const prog of active) {
    const sec = mk(doc, 'section', undefined, 'tt-dealhot-program');
    sec.setAttribute('data-dealhot-program-id', String(prog.id || ''));
    sec.setAttribute('data-dealhot-template-key', String(prog.templateKey || ''));
    sec.setAttribute('aria-label', String(prog.title || 'Deal Hot'));

    const head = mk(doc, 'div', undefined, 'tt-dealhot-head');
    const titleWrap = mk(doc, 'div', undefined, 'tt-dealhot-title-wrap');
    titleWrap.append(
      mk(doc, 'span', 'DEAL HOT', 'tt-dealhot-kicker'),
      mk(doc, 'h3', prog.title || 'Deal Hot', 'tt-dealhot-title')
    );
    if (prog.subtitle) {
      titleWrap.append(mk(doc, 'p', prog.subtitle, 'tt-dealhot-sub'));
    }
    const schedPill = mk(doc, 'span', formatDealHotScheduleLabel(prog), 'tt-dealhot-schedule-pill');
    head.append(titleWrap, schedPill);
    sec.append(head);

    const desktopBanner = isSafeImageUrl(prog.bannerDesktopUrl) ? String(prog.bannerDesktopUrl).trim() : '';
    const mobileBanner = isSafeImageUrl(prog.bannerMobileUrl) ? String(prog.bannerMobileUrl).trim() : '';
    if (desktopBanner || mobileBanner) {
      const mediaBox = mk(doc, 'div', undefined, 'tt-dealhot-banner-media');
      if (desktopBanner) {
        const imgDesk = mk(doc, 'img', undefined, 'tt-dealhot-banner-img' + (mobileBanner ? ' tt-dealhot-banner-img-desktop' : ''));
        imgDesk.src = desktopBanner;
        imgDesk.alt = String(prog.title || 'Deal Hot Banner');
        imgDesk.loading = 'lazy';
        imgDesk.setAttribute('data-dealhot-banner', 'desktop');
        if (isMobile && mobileBanner) imgDesk.hidden = true;
        mediaBox.append(imgDesk);
      }
      if (mobileBanner) {
        const imgMob = mk(doc, 'img', undefined, 'tt-dealhot-banner-img' + (desktopBanner ? ' tt-dealhot-banner-img-mobile' : ''));
        imgMob.src = mobileBanner;
        imgMob.alt = String(prog.title || 'Deal Hot Banner Mobile');
        imgMob.loading = 'lazy';
        imgMob.setAttribute('data-dealhot-banner', 'mobile');
        if (isMobile) imgMob.style.display = 'block';
        mediaBox.append(imgMob);
      }
      sec.append(mediaBox);
    }

    const grid = mk(doc, 'div', undefined, 'tt-dealhot-grid');
    for (const item of prog.validProducts) {
      const card = mk(doc, 'article', undefined, 'tt-dealhot-card');
      const productId = String(item.id || item.hotelId || '');
      const hotelId = String(item.hotelId || '');
      card.setAttribute('data-dealhot-product-id', productId);
      if (hotelId) card.setAttribute('data-dealhot-hotel-id', hotelId);

      const topBlock = mk(doc, 'div');
      const topRow = mk(doc, 'div', undefined, 'tt-dealhot-card-top');
      topRow.append(mk(doc, 'span', item.badge || prog.title || 'DEAL HOT', 'tt-dealhot-card-badge'));
      if (item.remainingQuota !== undefined && item.remainingQuota !== null) {
        const qNum = Math.max(0, Math.floor(Number(item.remainingQuota) || 0));
        if (qNum > 0) {
          topRow.append(mk(doc, 'span', `Còn ${qNum} suất`, 'tt-dealhot-card-quota'));
        }
      }
      topBlock.append(topRow);
      topBlock.append(mk(doc, 'h4', item.title || item.hotelName || 'Sản phẩm ưu đãi', 'tt-dealhot-card-title'));

      const metaParts = [];
      if (item.province) metaParts.push(item.province);
      const validTo = String(item.rateValidTo || item.validTo || '').trim().slice(0, 10);
      if (ISO_DAY_RE.test(validTo)) metaParts.push(`HSD giá: ${formatIsoDateVi(validTo)}`);
      if (metaParts.length) {
        topBlock.append(mk(doc, 'p', metaParts.join(' · '), 'tt-dealhot-card-meta'));
      }

      const dealPriceStr = formatVndSimple(item.priceVnd ?? item.dealPriceVnd ?? item.minPrice);
      const origPriceStr = formatVndSimple(item.originalPriceVnd);
      if (dealPriceStr) {
        const pRow = mk(doc, 'div', undefined, 'tt-dealhot-card-price-row');
        pRow.append(mk(doc, 'span', `Từ ${dealPriceStr}`, 'tt-dealhot-price'));
        if (origPriceStr && Number(item.originalPriceVnd) > Number(item.priceVnd ?? item.dealPriceVnd ?? item.minPrice)) {
          pRow.append(mk(doc, 'span', origPriceStr, 'tt-dealhot-orig-price'));
        }
        topBlock.append(pRow);
      }

      const acts = mk(doc, 'div', undefined, 'tt-dealhot-card-acts');
      if (hotelId && typeof opts.onSelectHotel === 'function') {
        const viewBtn = mk(doc, 'button', 'Xem bảng giá', 'action soft');
        viewBtn.type = 'button';
        viewBtn.setAttribute('data-dealhot-cta', 'view');
        viewBtn.onclick = () => opts.onSelectHotel(hotelId, item, prog);
        acts.append(viewBtn);
      }
      const bookBtn = mk(doc, 'button', item.ctaText || 'Đặt ngay', 'action p4primary');
      bookBtn.type = 'button';
      bookBtn.setAttribute('data-dealhot-cta', 'book');
      bookBtn.setAttribute('data-tt-booking-entry', 'deal_hot');
      bookBtn.onclick = () => {
        if (typeof opts.onBookDeal === 'function') {
          opts.onBookDeal(item, prog);
        } else if (hotelId && typeof opts.onSelectHotel === 'function') {
          opts.onSelectHotel(hotelId, item, prog);
        }
      };
      acts.append(bookBtn);

      card.append(topBlock, acts);
      grid.append(card);
    }

    sec.append(grid);
    host.append(sec);
  }

  if (typeof opts.onRender === 'function') opts.onRender(active);
  return active;
}
