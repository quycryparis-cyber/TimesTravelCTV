'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const OWNED_FILES = [
  'src/views/DealHotBannerView.js',
  'functions/api/voucher-catalog.js',
  'src/views/HomeBannerGrid.js',
  'src/views/BenchmarkHub.js',
  'src/views/CtvHub.js',
  'src/views/CtvDashboard.js'
];

function setupDom(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width, height: 900 });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Element: globalThis.Element,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    location: globalThis.location,
    localStorage: globalThis.localStorage,
    innerWidth: globalThis.innerWidth,
    requestAnimationFrame: globalThis.requestAnimationFrame
  };
  globalThis.window = win;
  globalThis.document = win.document;
  try {
    Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  } catch (_) {}
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.Element = win.Element;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.location = win.location;
  globalThis.localStorage = win.localStorage;
  globalThis.innerWidth = width;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);

  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (k === 'navigator') {
          try { Object.defineProperty(globalThis, 'navigator', { value: v, configurable: true, writable: true }); } catch (_) {}
        } else if (v === undefined) {
          delete globalThis[k];
        } else {
          globalThis[k] = v;
        }
      }
      try { win.close(); } catch (_) {}
    }
  };
}

function makeTestRsaPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicJwk = publicKey.export({ format: 'jwk' });
  publicJwk.kid = 'test-kid-v6830';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  return { privatePem, publicJwk };
}

async function mintTestFirebaseIdToken(privatePem, email = 'book.timestravel@gmail.com') {
  const { signRs256Jwt } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  const now = Math.floor(Date.now() / 1000);
  return signRs256Jwt(
    {
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
      sub: 'uid-admin-1',
      user_id: 'uid-admin-1',
      email,
      role: 'super_admin',
      iat: now - 10,
      exp: now + 3600
    },
    privatePem,
    { kid: 'test-kid-v6830' }
  );
}

/* ============================================================================
 * 1. Deal Hot 3 Preset Templates OFF by Default + Stock/Expiry/UTC+7 Filters
 * ============================================================================ */

test('1. DealHotBannerView: 3 preset templates default 100% OFF; hides container when OFF, outside UTC+7 window, or all deals sold-out/expired', async (t) => {
  const dom = setupDom(1280);
  t.after(dom.cleanup);

  const {
    DEAL_HOT_BANNER_SLOT_ID,
    DEFAULT_DEAL_HOT_PROGRAMS,
    evaluateDealHotScheduleVnBrowser,
    renderDealHotBanner
  } = await import(repoFileUrl('src', 'views', 'DealHotBannerView.js'));

  assert.equal(DEAL_HOT_BANNER_SLOT_ID, 'deal-hot-below-stop-sales');
  assert.equal(DEFAULT_DEAL_HOT_PROGRAMS.length, 3);
  assert.deepEqual(
    DEFAULT_DEAL_HOT_PROGRAMS.map((p) => p.title),
    ['Deal Hot tuần này', 'Deal cuối tuần', 'Flash Deal']
  );
  for (const p of DEFAULT_DEAL_HOT_PROGRAMS) {
    assert.equal(p.enabled, false, `Template ${p.id} must default to enabled: false`);
  }

  const host = dom.doc.createElement('section');
  dom.doc.body.append(host);

  // Case A: All 3 templates default OFF -> container stays hidden with 0 children
  const resOff = renderDealHotBanner(host, DEFAULT_DEAL_HOT_PROGRAMS, {
    nowMs: Date.parse('2026-12-26T04:00:00Z') // Sat 11:00 VN
  });
  assert.equal(resOff, null);
  assert.equal(host.hidden, true);
  assert.equal(host.children.length, 0);
  assert.equal(host.getAttribute('data-tt-slot'), DEAL_HOT_BANNER_SLOT_ID);

  // Case B: Weekend deal enabled, but Thursday 15:00 VN (outside Fri 09:00–Sun) -> hidden
  const thuVnMs = Date.parse('2026-12-24T08:00:00Z'); // Thu 15:00 GMT+7
  const weekendProg = {
    ...DEFAULT_DEAL_HOT_PROGRAMS[1],
    enabled: true,
    products: [{ id: 'p1', hotelId: 'h1', title: 'Resort Phú Quốc', remainingQuota: 5, rateValidTo: '2026-12-31' }]
  };
  assert.equal(evaluateDealHotScheduleVnBrowser(weekendProg, thuVnMs).reason, 'OUTSIDE_VN_WINDOW');
  assert.equal(renderDealHotBanner(host, [weekendProg], { nowMs: thuVnMs }), null);
  assert.equal(host.hidden, true);

  // Case C: Friday 08:30 VN (still before 09:00) -> hidden; Friday 09:00 VN -> active!
  const fri0830VnMs = Date.parse('2026-12-25T01:30:00Z');
  const fri0900VnMs = Date.parse('2026-12-25T02:00:00Z');
  assert.equal(evaluateDealHotScheduleVnBrowser(weekendProg, fri0830VnMs).active, false);
  assert.equal(evaluateDealHotScheduleVnBrowser(weekendProg, fri0900VnMs).active, true);

  // Case D: Enabled & inside window, but ALL deals sold-out (0 stock) or expired -> hidden!
  const invalidOnlyProg = {
    ...DEFAULT_DEAL_HOT_PROGRAMS[0],
    enabled: true,
    products: [
      { id: 'soldout', hotelId: 'h1', title: 'Hết suất', remainingQuota: 0, rateValidTo: '2026-12-31' },
      { id: 'expired', hotelId: 'h2', title: 'Hết hạn giá', remainingQuota: 10, rateValidTo: '2026-12-20' }
    ]
  };
  assert.equal(renderDealHotBanner(host, [invalidOnlyProg], { nowMs: fri0900VnMs }), null);
  assert.equal(host.hidden, true);
  assert.equal(host.children.length, 0);
});

/* ============================================================================
 * 2. Mount Position on Home: STRICTLY BELOW Stop Sales & ABOVE Banner Grid / Promos
 * ============================================================================ */

test('2. BenchmarkHub Home Mount Order: Deal Hot mounts strictly below Stop Sales and above Home Banner Grid & Featured Promotions, filtering expired/0-stock individually', async (t) => {
  const dom = setupDom(1280);
  t.after(dom.cleanup);

  const dealHotMod = await import(repoFileUrl('src', 'views', 'DealHotBannerView.js'));
  const stopMod = await import(repoFileUrl('src', 'views', 'StopSalesBannerView.js'));
  const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));

  const host = dom.doc.createElement('div');
  dom.doc.body.append(host);

  const sat10VnMs = Date.parse('2026-12-26T03:00:00Z'); // Saturday 10:00 VN
  const bookedCalls = [];
  const selectedHotels = [];

  const hub = createBenchmarkHub(host, {
    stopSalesBannerView: stopMod,
    dealHotBannerView: dealHotMod,
    nowMs: sat10VnMs,
    openBookingModal: (ctx) => { bookedCalls.push(ctx); return { close() {} }; },
    loadDetail: async (id) => { selectedHotels.push(id); return null; }
  });

  const sampleHotels = [
    { id: 'h-bliss', hotelName: 'Bliss Hội An Beach Resort', province: 'Hội An', stars: 5, minPrice: 2400000 },
    { id: 'h-radisson', hotelName: 'Radisson Blu Phú Quốc', province: 'Phú Quốc', stars: 5, minPrice: 2100000 }
  ];

  // Step A: Default OFF -> Deal Hot slot exists in exact DOM position but is hidden = true (0 vertical height)
  hub.setData({
    hotels: sampleHotels,
    siteContent: {
      design: {
        heroEnabled: true,
        heroSlides: [{ id: 's1', title: 'Slide Chính', img: './assets/fallback-banners/island.webp' }],
        dealPrograms: dealHotMod.DEFAULT_DEAL_HOT_PROGRAMS
      },
      deals: [
        { id: 'st1', kind: 'STOP_SALES', active: true, title: 'Bliss Hội An Stop Sales', stopDates: '30/12 - 02/01', hotelId: 'h-bliss' },
        { id: 'hd1', kind: 'HOT_DEAL', active: true, title: 'Ưu đãi tháng 12', hotelId: 'h-radisson' }
      ],
      inventory: [],
      landtours: [],
      tickets: [],
      incentives: {}
    }
  });

  const slotOff = host.querySelector('[data-tt-slot="deal-hot-below-stop-sales"]');
  assert.ok(slotOff, 'Deal Hot slot container must exist on Home');
  assert.equal(slotOff.hidden, true, 'Deal Hot container MUST stay hidden=true when all 3 templates are OFF');
  assert.equal(slotOff.children.length, 0);

  // Step B: Enable Weekend Deal with 1 valid + 1 sold-out + 1 expired item
  hub.setData({
    hotels: sampleHotels,
    siteContent: {
      design: {
        heroEnabled: true,
        heroSlides: [{ id: 's1', title: 'Slide Chính', img: './assets/fallback-banners/island.webp' }],
        dealPrograms: [
          { ...dealHotMod.DEFAULT_DEAL_HOT_PROGRAMS[0], enabled: false },
          {
            ...dealHotMod.DEFAULT_DEAL_HOT_PROGRAMS[1],
            enabled: true,
            bannerDesktopUrl: './assets/fallback-banners/island.webp',
            bannerMobileUrl: './assets/fallback-banners/central.webp',
            products: [
              { id: 'ok-1', hotelId: 'h-bliss', title: 'Bliss Hội An Cuối Tuần', province: 'Hội An', priceVnd: 1990000, originalPriceVnd: 2400000, remainingQuota: 6, rateValidTo: '2026-12-31' },
              { id: 'zero-stock', hotelId: 'h-radisson', title: 'Hết suất cuối tuần', remainingQuota: 0, rateValidTo: '2026-12-31' },
              { id: 'expired-rate', hotelId: 'h-radisson', title: 'Giá cũ hết hạn', remainingQuota: 5, rateValidTo: '2026-12-20' }
            ]
          },
          { ...dealHotMod.DEFAULT_DEAL_HOT_PROGRAMS[2], enabled: false }
        ]
      },
      deals: [
        { id: 'st1', kind: 'STOP_SALES', active: true, title: 'Bliss Hội An Stop Sales', stopDates: '30/12 - 02/01', hotelId: 'h-bliss' },
        { id: 'hd1', kind: 'HOT_DEAL', active: true, title: 'Ưu đãi tháng 12', hotelId: 'h-radisson' }
      ],
      inventory: [],
      landtours: [],
      tickets: [],
      incentives: {}
    }
  });

  const heroEl = host.querySelector('.tt-slider');
  const stopEl = host.querySelector('[data-tt-slot="stop-strip"]');
  const dealHotEl = host.querySelector('[data-tt-slot="deal-hot-below-stop-sales"]');
  const bannerGridEl = host.querySelector('[data-tt-banner-grid="6"]');
  const featuredPromosEl = host.querySelector('[data-tt-slot="deals-section"]');

  assert.ok(heroEl, 'Hero Slider must render');
  assert.ok(stopEl, 'Stop Sales banner must render');
  assert.ok(dealHotEl && dealHotEl.hidden === false, 'Deal Hot banner must be visible when enabled & in window with valid items');
  assert.ok(bannerGridEl, 'Home Banner Grid must render');
  assert.ok(featuredPromosEl, 'Featured Promotions section must render');

  // Strict DOM document-order assertions (DOCUMENT_POSITION_FOLLOWING === 4)
  assert.ok(heroEl.compareDocumentPosition(stopEl) & 4, 'Hero Slider must precede Stop Sales');
  assert.ok(stopEl.compareDocumentPosition(dealHotEl) & 4, 'Stop Sales MUST strictly precede Deal Hot banner');
  assert.ok(dealHotEl.compareDocumentPosition(bannerGridEl) & 4, 'Deal Hot banner MUST strictly precede Home Banner Grid');
  assert.ok(dealHotEl.compareDocumentPosition(featuredPromosEl) & 4, 'Deal Hot banner MUST strictly precede Featured Promotions');

  // Individual product filtering: only 'ok-1' renders; expired and 0-stock items are hidden
  const renderedCards = [...dealHotEl.querySelectorAll('[data-dealhot-product-id]')];
  assert.equal(renderedCards.length, 1);
  assert.equal(renderedCards[0].getAttribute('data-dealhot-product-id'), 'ok-1');
  assert.ok(!dealHotEl.textContent.includes('Hết suất cuối tuần'));
  assert.ok(!dealHotEl.textContent.includes('Giá cũ hết hạn'));

  // Clicking CTA 'Đặt ngay' opens SharedBookingRequestModal
  const bookBtn = dealHotEl.querySelector('[data-dealhot-cta="book"]');
  assert.ok(bookBtn);
  bookBtn.onclick();
  assert.equal(bookedCalls.length, 1);
  assert.equal(bookedCalls[0].entryPoint, 'deal_hot');
  assert.equal(bookedCalls[0].totalVnd, 1990000);
});

/* ============================================================================
 * 3. voucher-catalog.js: 3 Default OFF Templates + Pre-Publish Expired Warning
 * ============================================================================ */

test('3. /api/voucher-catalog: GET returns 3 OFF templates by default; POST runs validateDealHotPrePublish & flags expired rate dates while preserving Zero-Wipe', async () => {
  const { onRequestGet, onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const { privatePem, publicJwk } = makeTestRsaPair();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privatePem,
    CTV_VAULT_KEY: 'vk_dealhot_test'
  };
  const legacyDesign = {
    designRev: 12,
    heroSlides: [{ id: 's1', title: 'Legacy Slide' }],
    homeBanners: [{ id: 'b1', title: 'Legacy Banner' }],
    voucherCatalog: { includedIds: ['h-keep-1'], excludedIds: [] }
  };
  const patches = [];
  const fetcher = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    }
    if (url.endsWith('/portal_public/design') && method === 'GET') {
      return new Response(JSON.stringify({
        fields: { json: { stringValue: JSON.stringify(legacyDesign) } }
      }), { status: 200 });
    }
    if (method === 'PATCH') {
      patches.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  // GET returns 3 default templates ALL OFF even on legacy design without dealPrograms
  const getRes = await onRequestGet({ env, fetcher });
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.dealPrograms.length, 3);
  assert.ok(getJson.dealPrograms.every((p) => p.enabled === false), 'All 3 templates default OFF');

  // POST recurring weekend schedule containing an expired product rate -> returns expired-price warning & preserves voucherCatalog/siblings
  const tok = await mintTestFirebaseIdToken(privatePem);
  const nowMs = Date.parse('2026-12-26T04:00:00Z');
  const postRes = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dealPrograms: [
          {
            id: 'deal_hot_weekend',
            enabled: true,
            scheduleType: 'weekend_fri9_sun',
            products: [
              { id: 'exp-1', hotelId: 'h-exp', title: 'Resort Giá Cũ', remainingQuota: 5, rateValidTo: '2026-12-15' },
              { id: 'ok-1', hotelId: 'h-ok', title: 'Resort Giá Mới', remainingQuota: 5, rateValidTo: '2026-12-31' }
            ]
          }
        ]
      })
    }),
    env,
    fetcher,
    edgeCache: { async delete() { return true; } },
    nowMs
  });

  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.ok, true);
  assert.equal(postJson.prePublishValidation.ok, false);
  assert.equal(postJson.warnings.length, 1);
  assert.equal(postJson.warnings[0].code, 'EXPIRED_PRODUCT_PRICE');
  assert.equal(postJson.warnings[0].productId, 'h-exp');
  assert.equal(postJson.warnings[0].rateValidTo, '2026-12-15');
  assert.equal(postJson.warnings[0].programId, 'deal_hot_weekend');

  // Verify Zero-Wipe: existing includedIds & heroSlides preserved
  const writtenDesign = JSON.parse(patches[0].body.fields.json.stringValue);
  assert.deepEqual(writtenDesign.voucherCatalog.includedIds, ['h-keep-1']);
  assert.deepEqual(writtenDesign.heroSlides, legacyDesign.heroSlides);
  assert.equal(writtenDesign.dealPrograms.length, 3);
  assert.equal(writtenDesign.dealPrograms.find((p) => p.id === 'deal_hot_weekly').enabled, false);
  assert.equal(writtenDesign.dealPrograms.find((p) => p.id === 'deal_hot_weekend').enabled, true);
  assert.equal(writtenDesign.dealPrograms.find((p) => p.id === 'deal_hot_flash').enabled, false);
});

/* ============================================================================
 * 4. CTV Kho Ưu Đãi UI + Desktop Pill + Mobile 'Liên hệ (23)' Same Row
 * ============================================================================ */

test('4. CTV Header Pill (Desktop & Mobile compact "Liên hệ (23)") + Kho Ưu Đãi UI (3 point counters, debt lock, Welcome 60d vs Redeem 180d, 24h hold status)', async (t) => {
  const dom = setupDom(390);
  t.after(dom.cleanup);

  const { syncCtvHeaderLoyaltyAndMobileBar } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
  const { renderCtvCorner, createCtvStore, DEFAULT_CTV_VOUCHER_PROGRAMS } = await import(repoFileUrl('src', 'views', 'CtvHub.js'));
  const { renderCtvDashboard } = await import(repoFileUrl('src', 'views', 'CtvDashboard.js'));

  // 4A. Sync against index.html Desktop bell + Mobile contact strip
  dom.doc.body.innerHTML = `
    <div id="tt-ctv-header-bar">
      <div class="tt-hdr-noti-wrap"><button id="tt-hdr-noti-btn">Bell</button></div>
      <button id="tt-hdr-points-btn">0 điểm</button>
    </div>
    <div id="tt-company-strip">
      <div class="tt-company-strip-inner">
        <button id="tt-cs-dir-open">Danh sách liên hệ (23)</button>
      </div>
    </div>
  `;
  const syncRes = syncCtvHeaderLoyaltyAndMobileBar({
    doc: dom.doc,
    loyaltySummary: { tierLabel: 'Hạng Bạc', usablePoints: 120 },
    staffCount: 23,
    isMobile: true
  });
  const deskPill = dom.doc.querySelector('#tt-hdr-points-btn[data-ctv-tier-points-pill="1"]');
  assert.ok(deskPill, 'Desktop header pill must have data-ctv-tier-points-pill="1" next to bell');
  assert.equal(deskPill.textContent, 'Hạng Bạc · 120 điểm');

  const mobContact = dom.doc.querySelector('#tt-cs-dir-open[data-mobile-contact-compact="1"]');
  assert.ok(mobContact, 'Mobile contact button must have data-mobile-contact-compact="1"');
  assert.equal(mobContact.textContent, 'Liên hệ (23)');
  assert.ok(syncRes.mobilePill, 'Mobile Tier+Points pill must be mounted on same row');
  assert.equal(syncRes.mobilePill.parentElement, mobContact.parentElement, 'Liên hệ (23) and Tier+Points pill MUST share the exact same row');
  assert.equal(syncRes.mobilePill.textContent, 'Hạng Bạc · 120 điểm');

  // 4B. CtvDashboard Desktop + Mobile + Kho ưu đãi (default OFF programs respected!)
  const dashHost = dom.doc.createElement('div');
  dom.doc.body.append(dashHost);
  const nowMs = Date.parse('2026-12-26T05:00:00Z');
  renderCtvDashboard(dashHost, {
    data: {
      role: 'ctv',
      isMobile: true,
      staffCount: 23,
      nowMs,
      loyaltySummary: {
        tierLabel: 'Hạng Vàng',
        tierPoints: 260,
        usablePoints: 180,
        pendingPoints: 45,
        pointDebt: 0
      },
      voucherPrograms: DEFAULT_CTV_VOUCHER_PROGRAMS,
      vouchers: [
        { id: 'v1', sourceType: 'WELCOME', voucherCode: 'WELCOME-200K', title: 'Voucher Chào mừng 200.000đ', valueVnd: 200000, status: 'AVAILABLE', expiresAt: '2027-02-20T00:00:00Z' },
        { id: 'v2', sourceType: 'POINT_REDEEM', voucherCode: 'PTS-100K', title: 'Voucher Đổi điểm 100.000đ', valueVnd: 100000, status: 'HELD', holdExpiresAt: '2026-12-27T01:30:00Z', expiresAt: '2027-06-20T00:00:00Z' },
        { id: 'v3', sourceType: 'POINT_REDEEM', voucherCode: 'PTS-50K', title: 'Voucher 50.000đ', valueVnd: 50000, status: 'USED', expiresAt: '2027-06-20T00:00:00Z' },
        { id: 'v4', sourceType: 'WELCOME', voucherCode: 'OLD-200K', title: 'Voucher cũ', valueVnd: 200000, status: 'AVAILABLE', expiresAt: '2026-12-01T00:00:00Z' }
      ],
      notifications: []
    }
  });

  // Desktop pill next to bell in dashboard header
  const dashHeaderActions = dashHost.querySelector('[data-ctv-header-actions="1"]');
  assert.ok(dashHeaderActions.querySelector('[data-ctv-noti-bell="true"]'));
  const dashPill = dashHeaderActions.querySelector('[data-ctv-tier-points-pill="1"]');
  assert.equal(dashPill.textContent, 'Hạng Vàng · 180 điểm');

  // Mobile compact row in dashboard
  const dashMobRow = dashHost.querySelector('[data-ctv-mobile-compact-row="1"]');
  assert.equal(dashMobRow.querySelector('[data-mobile-contact-compact="1"]').textContent, 'Liên hệ (23)');
  assert.equal(dashMobRow.querySelector('[data-ctv-tier-points-pill="1"]').textContent, 'Hạng Vàng · 180 điểm');

  // Switch to 'Kho ưu đãi' tab
  const tabBtns = [...dashHost.querySelectorAll('[role="group"] button')];
  const khoTab = tabBtns.find((b) => b.textContent.includes('Kho ưu đãi'));
  assert.ok(khoTab, 'CtvDashboard must expose Kho ưu đãi tab');
  khoTab.click();

  const vault = dashHost.querySelector('[data-ctv-voucher-vault="1"]');
  assert.ok(vault, 'Kho ưu đãi panel must render');
  assert.equal(vault.querySelector('[data-ctv-loyalty-stat="tier-points"] strong').textContent, '260');
  assert.equal(vault.querySelector('[data-ctv-loyalty-stat="usable"] strong').textContent, '180');
  assert.equal(vault.querySelector('[data-ctv-loyalty-stat="pending"] strong').textContent, '45');

  // 2 separated voucher sources & OFF default respected (no fake active campaigns!)
  const welcomeCard = vault.querySelector('[data-voucher-source="WELCOME"]');
  const redeemCard = vault.querySelector('[data-voucher-source="POINT_REDEEM"]');
  assert.equal(welcomeCard.getAttribute('data-program-enabled'), 'false');
  assert.ok(welcomeCard.textContent.includes('200.000đ') && welcomeCard.textContent.includes('60 ngày') && welcomeCard.textContent.includes('Quỹ Commit/Voucher'));
  assert.ok(welcomeCard.querySelector('[data-program-off-notice="WELCOME"]'));

  assert.equal(redeemCard.getAttribute('data-program-enabled'), 'false');
  assert.ok(redeemCard.textContent.includes('180 ngày') && redeemCard.textContent.includes('Toàn hệ thống'));
  assert.ok(redeemCard.querySelector('[data-program-off-notice="POINT_REDEEM"]'));
  const tierButtonsOff = [...redeemCard.querySelectorAll('[data-redeem-tier-points]')];
  assert.deepEqual(tierButtonsOff.map((b) => b.getAttribute('data-redeem-tier-points')), ['50', '100', '150', '200']);
  assert.ok(tierButtonsOff.every((b) => b.disabled === true), 'All redeem tier buttons must stay disabled when program is OFF');

  // 4 voucher statuses: Khả dụng, Đang giữ 24h (with countdown), Đã dùng, Hết hạn
  assert.equal(vault.querySelector('[data-voucher-id="v1"]').getAttribute('data-voucher-status'), 'AVAILABLE');
  assert.ok(vault.querySelector('[data-voucher-id="v1"]').textContent.includes('Khả dụng'));
  const heldEl = vault.querySelector('[data-voucher-id="v2"]');
  assert.equal(heldEl.getAttribute('data-voucher-status'), 'HELD');
  assert.ok(heldEl.textContent.includes('Đang giữ 24h'));
  assert.ok(heldEl.querySelector('[data-voucher-hold-countdown="1"]').textContent.includes('20g 30p'));
  assert.equal(vault.querySelector('[data-voucher-id="v3"]').getAttribute('data-voucher-status'), 'USED');
  assert.ok(vault.querySelector('[data-voucher-id="v3"]').textContent.includes('Đã dùng'));
  assert.equal(vault.querySelector('[data-voucher-id="v4"]').getAttribute('data-voucher-status'), 'EXPIRED');
  assert.ok(vault.querySelector('[data-voucher-id="v4"]').textContent.includes('Hết hạn'));

  // 4C. CtvHub: Negative balance / pointDebt > 0 locks redeem even when program is enabled
  const hubHost = dom.doc.createElement('div');
  dom.doc.body.append(hubHost);
  const store = createCtvStore();
  let redeemedCount = 0;
  renderCtvCorner(hubHost, {
    store,
    initialTab: 'rewards',
    loyaltyDetail: {
      summary: { tierLabel: 'Hạng Bạc', tierPoints: 80, usablePoints: 200, pendingPoints: 15, pointDebt: 30 }
    },
    voucherPrograms: {
      WELCOME: { ...DEFAULT_CTV_VOUCHER_PROGRAMS.WELCOME, enabled: true },
      POINT_REDEEM: { ...DEFAULT_CTV_VOUCHER_PROGRAMS.POINT_REDEEM, enabled: true }
    },
    onRedeemVoucher: () => { redeemedCount++; }
  });

  const debtLockEl = hubHost.querySelector('[data-ctv-redeem-locked="1"]');
  assert.ok(debtLockEl, 'Must show debt lock notice when pointDebt > 0');
  assert.equal(debtLockEl.getAttribute('data-ctv-point-debt'), '30');
  const lockedBtns = [...hubHost.querySelectorAll('[data-redeem-tier-points]')];
  assert.equal(lockedBtns.length, 4);
  assert.ok(lockedBtns.every((b) => b.disabled === true), 'All redeem buttons MUST be disabled when pointDebt > 0');
  lockedBtns[0].onclick();
  assert.equal(redeemedCount, 0, 'Locked redeem button must never invoke onRedeemVoucher');
});

/* ============================================================================
 * 5. Hygiene Gate: Zero ops/* Static Imports & Zero Unicode Emoji
 * ============================================================================ */

test('5. Hygiene Gate: Zero ops/* static imports & Zero Unicode Emoji across all 6 owned files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const opsImportRx = /^\s*import\s+.*(?:src\/views\/ops\/|\.\/ops\/|VisualEditor)/m;

  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(resolveRepo(rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Zero Unicode Emoji violation in ${rel}`);
    assert.equal(opsImportRx.test(src), false, `Zero static ops/* import violation in ${rel}`);
  }
});
