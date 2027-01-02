'use strict';

/**
 * Times Travel CTV v6.11.62 — Batch 3/5:
 *  - M35.07: Home Favorites section on CTV Portal matching IMG_01 / IMG_02 / IMG_03
 *  - Mobile 390x844 Hotel Detail .tt-mobile-quote-bar & version badge clearance
 *  - Zero Unicode Emoji (clean SVG icons for heart & arrows)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');

let Window;
try {
  ({ Window } = require(resolveWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;

function buildSampleHotels() {
  return [
    {
      id: 'h-sheraton-dn',
      hotelName: 'SHERATON GRAND ĐÀ NẴNG',
      area: 'Miền Trung',
      province: 'Đà Nẵng',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 3100000,
      specialTypes: ['top_account'],
      thumbnail: 'https://lh3.googleusercontent.com/d/sheraton_dn_01=w800'
    },
    {
      id: 'h-koi-dn',
      hotelName: 'KOI RESORT & RESIDENCE DA NANG',
      area: 'Miền Trung',
      province: 'Đà Nẵng',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 2090000,
      thumbnail: 'https://lh3.googleusercontent.com/d/koi_dn_02=w800'
    },
    {
      id: 'h-bliss-ha',
      hotelName: 'BLISS HỘI AN BEACH RESORT & WELLNESS',
      area: 'Miền Trung',
      province: 'Hội An',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 2530000,
      specialTypes: ['commit'],
      thumbnail: 'https://lh3.googleusercontent.com/d/bliss_ha_03=w800'
    },
    {
      id: 'h-no-price',
      hotelName: 'INTERCONTINENTAL PHÚ QUỐC',
      area: 'Miền Nam',
      province: 'Phú Quốc',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: null,
      specialTypes: ['voucher'],
      thumbnail: 'https://lh3.googleusercontent.com/d/ic_pq_04=w800'
    },
    {
      id: 'h-five',
      hotelName: 'MELIA VINPEARL CAM RANH',
      area: 'Miền Trung',
      province: 'Nha Trang',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 1950000,
      thumbnail: 'https://lh3.googleusercontent.com/d/melia_cr_05=w800'
    },
    {
      id: 'h-six',
      hotelName: 'HYATT REGENCY HẠ LONG BAY',
      area: 'Miền Bắc',
      province: 'Quảng Ninh',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 2400000,
      thumbnail: 'https://lh3.googleusercontent.com/d/hyatt_hl_06=w800'
    },
    {
      id: 'h-seven',
      hotelName: 'SHILLA MONOGRAM QUANGNAM',
      area: 'Miền Trung',
      province: 'Đà Nẵng',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 2890000,
      thumbnail: 'https://lh3.googleusercontent.com/d/shilla_qn_07=w800'
    },
    {
      id: 'h-eight',
      hotelName: 'MARRIOTT NON NƯỚC ĐÀ NẴNG',
      area: 'Miền Trung',
      province: 'Đà Nẵng',
      stars: 5,
      status: 'PUBLISHED',
      minPrice: 3450000,
      thumbnail: 'https://lh3.googleusercontent.com/d/marriott_dn_08=w800'
    }
  ];
}

function makeAccountStore(initialIds = []) {
  const favSet = new Set(initialIds);
  const readIds = [];
  return {
    favoriteIds: () => [...favSet],
    isFavorite: (id) => favSet.has(id),
    toggleFavorite: (h) => {
      const id = typeof h === 'string' ? h : h?.id;
      if (!id) return { liked: false };
      if (favSet.has(id)) {
        favSet.delete(id);
        return { liked: false };
      }
      favSet.add(id);
      return { liked: true };
    },
    markHotelRead: (h) => { if (h?.id) readIds.push(h.id); },
    hasUnreadUpdate: () => false,
    _readIds: readIds
  };
}

function setupDom(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  win.innerWidth = width;
  win.innerHeight = height;
  win.matchMedia = (q) => ({
    matches: q.includes('768px') ? width <= 768 : false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {}
  });
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Element = win.Element;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  try {
    Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  } catch (_) {}
  return win;
}

async function mountHub({ width = 1366, height = 768, favIds = [], hotelMedia = {}, onOpenCtvHub = null } = {}) {
  const win = setupDom(width, height);
  const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
  const host = win.document.createElement('div');
  host.id = 'tt-benchmark-hub';
  win.document.body.appendChild(host);

  const ctvStore = makeAccountStore(favIds);
  const hotels = buildSampleHotels();
  const openedSupport = [];
  const openedHubTabs = [];
  const loadedDetails = [];

  const hub = createBenchmarkHub(host, {
    ctvStore,
    isMobileViewport: () => width <= 768,
    loadDetail: async (id) => {
      loadedDetails.push(id);
      const found = hotels.find((h) => h.id === id);
      return found ? { ...found, programs: [], sheetMirror: [] } : null;
    },
    onToggleFavorite: (h) => {
      ctvStore.toggleFavorite(h);
    },
    onOpenCtvHub: (tab) => {
      openedHubTabs.push(tab);
      if (typeof onOpenCtvHub === 'function') onOpenCtvHub(tab);
    },
    onOpenSupport: (ctx) => openedSupport.push(ctx),
    onAskSales: () => {},
    onCopy: () => {}
  });

  hub.setData({
    hotels,
    siteContent: {
      design: {
        heroEnabled: false,
        hotelMedia,
        homeBanners: [],
        zones: {},
        dynamicZones: {},
        layerOverrides: { groups: {}, items: {} }
      },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [],
      incentives: {},
      flights: []
    }
  });

  return { win, host, hub, ctvStore, hotels, openedHubTabs, loadedDetails };
}

test('[1/7] 0 KS yêu thích -> ẩn sạch khối, không để khung trống', async () => {
  const { host } = await mountHub({ width: 1366, favIds: [] });
  const favSec = host.querySelector('[data-tt-home-fav="1"], .tt-home-fav-strip');
  assert.equal(favSec, null, 'Must not render any favorite strip when account has 0 favorites');
  const supportBlk = host.querySelector('[data-tt-slot="support-strip"]');
  assert.ok(supportBlk, '"Muốn Times làm gì cho bạn?" block must still render normally');
});

test('[2/7] Vị trí đặt ngay phía trên "Muốn Times làm gì cho bạn?" & Desktop 1 KS (IMG_01)', async () => {
  const { host, openedHubTabs, loadedDetails } = await mountHub({
    width: 1366,
    favIds: ['h-sheraton-dn'],
    hotelMedia: {
      'h-sheraton-dn': {
        orderedUrls: ['https://lh3.googleusercontent.com/d/sheraton_ordered_cover=w900']
      }
    }
  });

  const favSec = host.querySelector('[data-tt-home-fav="1"]');
  const supportBlk = host.querySelector('[data-tt-slot="support-strip"]');
  assert.ok(favSec, 'Favorites section must render');
  assert.ok(supportBlk, 'Support block must render');
  assert.equal(
    favSec.nextElementSibling,
    supportBlk,
    'Favorites section must sit IMMEDIATELY above "Muốn Times làm gì cho bạn?"'
  );
  assert.ok(
    supportBlk.textContent.includes('Muốn Times làm gì cho bạn?'),
    'Next sibling must be "Muốn Times làm gì cho bạn?"'
  );

  // IMG_01 Desktop 1-hotel horizontal layout
  assert.equal(favSec.getAttribute('data-fav-layout'), 'single');
  assert.equal(favSec.getAttribute('data-fav-count'), '1');
  assert.ok(favSec.querySelector('.tt-home-fav-title').textContent.includes('Khách sạn yêu thích của bạn'));
  assert.equal(favSec.querySelector('[data-fav-count-badge]').textContent.trim(), '1');
  assert.equal(favSec.querySelector('[data-fav-open-hub]').textContent.trim(), 'Mở Góc CTV');
  assert.equal(favSec.querySelector('[data-fav-nav="prev"]'), null, 'No prev arrow for 1 hotel');
  assert.equal(favSec.querySelector('[data-fav-nav="next"]'), null, 'No next arrow for 1 hotel');
  assert.equal(favSec.querySelector('[data-fav-range]'), null, 'No range counter for 1 hotel');

  const card = favSec.querySelector('[data-fav-card="h-sheraton-dn"]');
  assert.ok(card);
  assert.equal(card.getAttribute('data-fav-card-mode'), 'horizontal');
  assert.equal(
    card.querySelector('img.tt-home-fav-img')?.getAttribute('src'),
    'https://lh3.googleusercontent.com/d/sheraton_ordered_cover=w900',
    'Must resolve real photo via HotelPhotoStandards.resolveOrderedHotelPhotos'
  );
  assert.ok(card.querySelector('.tt-home-fav-name').textContent.includes('SHERATON GRAND ĐÀ NẴNG'));
  assert.equal(card.querySelector('.tt-home-fav-meta').textContent.trim(), 'Đà Nẵng · 5 sao');
  assert.equal(card.querySelector('[data-tt-fund-badge="top_account"]')?.textContent.trim(), 'Top Account');
  assert.equal(card.querySelector('[data-fav-price]').textContent.trim(), 'từ 3.100.000đ');
  assert.equal(card.querySelector('[data-fav-cta="h-sheraton-dn"]').textContent.trim(), 'Xem bảng giá');
  assert.ok(card.querySelector('[data-fav-unheart="h-sheraton-dn"] svg'), 'Heart must use clean SVG icon');

  // Open Góc CTV button opens favorites tab
  favSec.querySelector('[data-fav-open-hub]').click();
  assert.deepEqual(openedHubTabs, ['favorites']);

  // Clicking CTA opens the exact hotel
  card.querySelector('[data-fav-cta="h-sheraton-dn"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(loadedDetails.includes('h-sheraton-dn'), 'Clicking Xem bảng giá must open that exact hotel');
});

test('[3/7] Desktop 2 KS, 3 KS, 8 KS (IMG_02): lưới tối đa 3 thẻ/khung, 2 KS không ô trống, phân trang & khóa mũi tên biên, giá fallback Liên hệ Sales', async () => {
  // 2 KS Desktop
  const ctx2 = await mountHub({ width: 1366, favIds: ['h-sheraton-dn', 'h-no-price'] });
  const sec2 = ctx2.host.querySelector('[data-tt-home-fav="1"]');
  assert.equal(sec2.getAttribute('data-fav-layout'), 'grid');
  assert.equal(sec2.querySelector('.tt-home-fav-grid').getAttribute('data-fav-cols'), '2', '2 hotels must use 2-col grid (no empty 3rd slot)');
  assert.equal(sec2.querySelectorAll('[data-fav-card]').length, 2);
  assert.equal(sec2.querySelector('[data-fav-range]').textContent.trim(), '1–2 / 2');
  assert.equal(sec2.querySelector('[data-fav-nav="prev"]').disabled, true);
  assert.equal(sec2.querySelector('[data-fav-nav="next"]').disabled, true);
  assert.equal(
    sec2.querySelector('[data-fav-card="h-no-price"] [data-fav-price]').textContent.trim(),
    'Liên hệ Sales',
    'Hotel without active price must display "Liên hệ Sales"'
  );
  assert.equal(sec2.querySelector('[data-fav-card="h-sheraton-dn"] [data-fav-cta]').textContent.trim(), 'Xem giá');

  // 3 KS Desktop
  const ctx3 = await mountHub({ width: 1366, favIds: ['h-sheraton-dn', 'h-koi-dn', 'h-bliss-ha'] });
  const sec3 = ctx3.host.querySelector('[data-tt-home-fav="1"]');
  assert.equal(sec3.querySelector('.tt-home-fav-grid').getAttribute('data-fav-cols'), '3');
  assert.equal(sec3.querySelectorAll('[data-fav-card]').length, 3);
  assert.equal(sec3.querySelector('[data-fav-range]').textContent.trim(), '1–3 / 3');
  assert.equal(sec3.querySelector('[data-fav-nav="prev"]').disabled, true);
  assert.equal(sec3.querySelector('[data-fav-nav="next"]').disabled, true);
  // Hotel without program badge has no badge row
  assert.equal(sec3.querySelector('[data-fav-card="h-koi-dn"] .tt-home-fav-badges'), null);
  assert.equal(sec3.querySelector('[data-fav-card="h-bliss-ha"] [data-tt-fund-badge="commit"]')?.textContent.trim(), 'Commit');

  // 8 KS Desktop (IMG_02)
  const all8 = buildSampleHotels().map((h) => h.id);
  const ctx8 = await mountHub({ width: 1366, favIds: all8 });
  const sec8 = ctx8.host.querySelector('[data-tt-home-fav="1"]');
  assert.equal(sec8.querySelector('[data-fav-count-badge]').textContent.trim(), '8');
  assert.equal(sec8.querySelector('[data-fav-range]').textContent.trim(), '1–3 / 8');
  assert.equal(sec8.querySelectorAll('[data-fav-card]').length, 3);
  assert.equal(sec8.querySelector('[data-fav-nav="prev"]').disabled, true);
  assert.equal(sec8.querySelector('[data-fav-nav="next"]').disabled, false);

  // Page 2 (4–6 / 8)
  sec8.querySelector('[data-fav-nav="next"]').click();
  assert.equal(sec8.querySelector('[data-fav-range]').textContent.trim(), '4–6 / 8');
  assert.equal(sec8.querySelectorAll('[data-fav-card]').length, 3);
  assert.equal(sec8.querySelector('[data-fav-nav="prev"]').disabled, false);
  assert.equal(sec8.querySelector('[data-fav-nav="next"]').disabled, false);

  // Page 3 (7–8 / 8)
  sec8.querySelector('[data-fav-nav="next"]').click();
  assert.equal(sec8.querySelector('[data-fav-range]').textContent.trim(), '7–8 / 8');
  assert.equal(sec8.querySelectorAll('[data-fav-card]').length, 2);
  assert.equal(sec8.querySelector('[data-fav-nav="prev"]').disabled, false);
  assert.equal(sec8.querySelector('[data-fav-nav="next"]').disabled, true);

  // Back to Page 2
  sec8.querySelector('[data-fav-nav="prev"]').click();
  assert.equal(sec8.querySelector('[data-fav-range]').textContent.trim(), '4–6 / 8');
});

test('[4/7] Mobile <=768px (IMG_03): 1 KS full-width, 8 KS 2 thẻ/khung + Xem tất cả + 1–2 / 8 khách sạn + vuốt chạm & mũi tên', async () => {
  // Mobile 1 KS
  const m1 = await mountHub({ width: 390, height: 844, favIds: ['h-sheraton-dn'] });
  const secM1 = m1.host.querySelector('[data-tt-home-fav="1"]');
  assert.equal(secM1.getAttribute('data-fav-device'), 'mobile');
  assert.equal(secM1.querySelector('[data-fav-open-hub]').textContent.trim(), 'Xem tất cả');
  assert.equal(secM1.querySelector('.tt-home-fav-grid').getAttribute('data-fav-cols'), '1', 'Mobile 1 hotel spans full width');
  assert.equal(secM1.querySelector('.tt-home-fav-subnav'), null);

  // Mobile 8 KS
  const all8 = buildSampleHotels().map((h) => h.id);
  const m8 = await mountHub({ width: 390, height: 844, favIds: all8 });
  const secM8 = m8.host.querySelector('[data-tt-home-fav="1"]');
  assert.equal(secM8.querySelector('[data-fav-open-hub]').textContent.trim(), 'Xem tất cả');
  assert.equal(secM8.querySelector('.tt-home-fav-grid').getAttribute('data-fav-cols'), '2', 'Mobile >=2 hotels show 2 cards per frame');
  assert.equal(secM8.querySelectorAll('[data-fav-card]').length, 2);
  assert.equal(secM8.querySelector('[data-fav-range]').textContent.trim(), '1–2 / 8 khách sạn');
  assert.equal(secM8.querySelector('[data-fav-nav="prev"]').disabled, true);
  assert.equal(secM8.querySelector('[data-fav-nav="next"]').disabled, false);
  assert.ok(secM8.querySelector('[data-fav-cta="h-sheraton-dn"]').textContent.includes('Xem bảng giá'));
  assert.ok(secM8.querySelector('[data-fav-cta="h-sheraton-dn"] svg'), 'Mobile CTA chevron must use clean SVG');

  // Touch swipe left -> 3–4 / 8 khách sạn
  const vp1 = secM8.querySelector('[data-fav-viewport="1"]');
  const ts = new m8.win.Event('touchstart');
  ts.touches = [{ clientX: 300, clientY: 200 }];
  vp1.dispatchEvent(ts);
  const te = new m8.win.Event('touchend');
  te.changedTouches = [{ clientX: 180, clientY: 205 }];
  vp1.dispatchEvent(te);
  assert.equal(secM8.querySelector('[data-fav-range]').textContent.trim(), '3–4 / 8 khách sạn');
  assert.equal(secM8.querySelectorAll('[data-fav-card]').length, 2);

  // Next arrow -> 5–6 -> 7–8 (next disabled at boundary)
  secM8.querySelector('[data-fav-nav="next"]').click();
  assert.equal(secM8.querySelector('[data-fav-range]').textContent.trim(), '5–6 / 8 khách sạn');
  secM8.querySelector('[data-fav-nav="next"]').click();
  assert.equal(secM8.querySelector('[data-fav-range]').textContent.trim(), '7–8 / 8 khách sạn');
  assert.equal(secM8.querySelector('[data-fav-nav="next"]').disabled, true);
});

test('[5/7] Bỏ tim cập nhật ngay lập tức (2 -> 1 chuyển ngang, 1 -> 0 ẩn sạch khối)', async () => {
  const ctx = await mountHub({ width: 1366, favIds: ['h-sheraton-dn', 'h-koi-dn'] });
  const sec = ctx.host.querySelector('[data-tt-home-fav="1"]');
  assert.equal(sec.getAttribute('data-fav-count'), '2');
  assert.equal(sec.getAttribute('data-fav-layout'), 'grid');

  // Unfavorite 1st -> 2 becomes 1 -> switches immediately to horizontal single-card layout
  sec.querySelector('[data-fav-unheart="h-koi-dn"]').click();
  assert.equal(sec.getAttribute('data-fav-count'), '1');
  assert.equal(sec.getAttribute('data-fav-layout'), 'single');
  assert.equal(sec.querySelector('[data-fav-count-badge]').textContent.trim(), '1');
  assert.equal(sec.querySelector('[data-fav-nav="next"]'), null);

  // Unfavorite last remaining -> 0 -> removes section cleanly from DOM
  sec.querySelector('[data-fav-unheart="h-sheraton-dn"]').click();
  assert.equal(ctx.host.querySelector('[data-tt-home-fav="1"]'), null, 'Section must disappear cleanly at 0 favorites');
});

test('[6/7] Tách biệt hoàn toàn danh sách yêu thích giữa 2 tài khoản CTV', async () => {
  const accA = await mountHub({ width: 1366, favIds: ['h-sheraton-dn', 'h-koi-dn'] });
  assert.equal(accA.host.querySelector('[data-fav-count-badge]').textContent.trim(), '2');
  assert.ok(accA.host.querySelector('[data-fav-card="h-sheraton-dn"]'));
  assert.equal(accA.host.querySelector('[data-fav-card="h-bliss-ha"]'), null);

  const accB = await mountHub({ width: 1366, favIds: ['h-bliss-ha'] });
  assert.equal(accB.host.querySelector('[data-fav-count-badge]').textContent.trim(), '1');
  assert.ok(accB.host.querySelector('[data-fav-card="h-bliss-ha"]'));
  assert.equal(accB.host.querySelector('[data-fav-card="h-sheraton-dn"]'), null);

  // Mutating Account B does not affect Account A's store
  accB.host.querySelector('[data-fav-unheart="h-bliss-ha"]').click();
  assert.equal(accB.ctvStore.favoriteIds().length, 0);
  assert.deepEqual(accA.ctvStore.favoriteIds(), ['h-sheraton-dn', 'h-koi-dn']);
});

test('[7/7] Mobile 390x844 quote bar clearance & Zero Unicode Emoji hygiene across owned files', () => {
  const prompt4Css = fs.readFileSync(resolveRepo('assets', 'prompt4.css'), 'utf8');
  const portalCss = fs.readFileSync(resolveRepo('assets', 'portal.css'), 'utf8');
  const hubJs = fs.readFileSync(resolveRepo('src', 'views', 'BenchmarkHub.js'), 'utf8');
  const selfTest = fs.readFileSync(resolveRepo('tests', 'v61162_t35_b3_fav.test.cjs'), 'utf8');

  // Favorites container enforces overflow-x: hidden (0 page horizontal scroll)
  assert.match(prompt4Css, /\.tt-home-fav-strip\.tt-home-fav-v2\s*\{[^}]*overflow-x\s*:\s*hidden/i);
  assert.match(portalCss, /\.prompt4\s+\.tt-home-fav-v2[\s\S]*?overflow-x\s*:\s*hidden/i);

  // Mobile quote bar clearance protects price digits from version badge (#tt-app-version-badge / #tt-version-badge)
  assert.match(
    prompt4Css,
    /\.tt-detail-card\s+\.tt-mobile-quote-bar\s*\{[^}]*padding-bottom\s*:\s*calc\(\s*24px\s*\+\s*env\(\s*safe-area-inset-bottom/i,
    'Mobile hotel detail quote bar must add safe bottom padding'
  );
  // v6.11.98 (Item #17): Floating version pill retired into Menu drawer (.tt-drawer-version) so mobile quote bar stays clean
  assert.equal(prompt4Css.includes('#tt-app-version-badge'), false, 'Retired floating #tt-app-version-badge rules must be removed from assets/prompt4.css');
  assert.match(
    prompt4Css,
    /\.tt-drawer-profile-meta\s+\.tt-drawer-version\s*\{[^}]*font-size\s*:\s*11px/i,
    'Menu drawer version slot must be styled in assets/prompt4.css'
  );

  // Zero Unicode Emoji in newly authored favorites implementation, CSS files, and this test file
  const favBlockIdx = hubJs.indexOf('function renderHomeFavoritesSection()');
  assert.ok(favBlockIdx > 0, 'renderHomeFavoritesSection must exist in BenchmarkHub.js');
  const favBlockEnd = hubJs.indexOf('function renderDealsClusterSection()', favBlockIdx);
  const favBlock = favBlockEnd > favBlockIdx ? hubJs.slice(favBlockIdx, favBlockEnd) : hubJs.slice(favBlockIdx, favBlockIdx + 12000);

  for (const [label, content] of [
    ['BenchmarkHub.js (M35.07 favorites block)', favBlock],
    ['assets/portal.css', portalCss],
    ['assets/prompt4.css', prompt4Css],
    ['tests/v61162_t35_b3_fav.test.cjs', selfTest]
  ]) {
    const m = content.match(STRICT_EMOJI_RE);
    assert.equal(m, null, `Unicode Emoji "${m?.[0]}" forbidden in ${label}`);
  }
});
