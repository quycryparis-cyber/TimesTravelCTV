/**
 * Times Travel CTV v6.8.30 — Deal Hot Banner View (Mục 17 Thẻ 19)
 * 3 preset programs (Deal Hot tuần này, Deal cuối tuần T6 09:00-CN, Flash Deal) — 100% OFF by default.
 * Mounted on Home strictly below StopSalesBannerView and above Featured Promotions (never covers Slider).
 * Wave 0 Contract Stub (full UI & UTC+7 rendering owned by w3c-dealhot-home-ctv).
 */

export const DEAL_HOT_BANNER_SLOT_ID = 'deal-hot-below-stop-sales';

export const DEFAULT_DEAL_HOT_PROGRAMS = Object.freeze([
  Object.freeze({ id: 'deal_hot_weekly', templateKey: 'WEEKLY_DEAL_HOT', title: 'Deal Hot tuần này', enabled: false, scheduleType: 'weekly', products: Object.freeze([]) }),
  Object.freeze({ id: 'deal_hot_weekend', templateKey: 'WEEKEND_DEAL', title: 'Deal cuối tuần', enabled: false, scheduleType: 'weekend_fri9_sun', products: Object.freeze([]) }),
  Object.freeze({ id: 'deal_hot_flash', templateKey: 'FLASH_DEAL', title: 'Flash Deal', enabled: false, scheduleType: 'fixed_window', products: Object.freeze([]) })
]);

export function renderDealHotBanner(host, programs = [], opts = {}) {
  if (!host) return null;
  const active = (Array.isArray(programs) ? programs : []).filter((p) => p && p.enabled === true && Array.isArray(p.products) && p.products.length > 0);
  if (!active.length) {
    host.hidden = true;
    host.replaceChildren();
    return null;
  }
  host.hidden = false;
  host.setAttribute('data-tt-slot', DEAL_HOT_BANNER_SLOT_ID);
  if (typeof opts.onRender === 'function') opts.onRender(active);
  return active;
}
