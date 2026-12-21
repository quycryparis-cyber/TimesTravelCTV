'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');

const { Window } = require(resolveWork('tools', 'node_modules', 'happy-dom'));
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeDomEnv(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    window: global.window,
    document: global.document,
    HTMLElement: global.HTMLElement,
    Node: global.Node,
    Event: global.Event,
    CustomEvent: global.CustomEvent,
    localStorage: global.localStorage
  };
  global.window = win;
  global.document = win.document;
  global.HTMLElement = win.HTMLElement;
  global.Node = win.Node;
  global.Event = win.Event;
  global.CustomEvent = win.CustomEvent;
  global.localStorage = win.localStorage;
  return {
    win,
    doc: win.document,
    cleanup: async () => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete global[k];
        else global[k] = v;
      }
      await win.happyDOM.close();
    }
  };
}

test('v6.8.10 [TC01] #10 CTV Hub Mobile: hide duplicate nav/title, full-width support CTA & 3x2 equal shortcuts grid handling 2-3 digit counts', async () => {
  const { renderCtvCorner, createCtvStore } = await importEsm('src', 'views', 'CtvHub.js');
  const env = makeDomEnv();
  try {
    const store = createCtvStore();
    for (let i = 0; i < 12; i++) store.toggleFavorite({ id: `ht-${i}`, hotelName: `Hotel ${i}` });
    for (let i = 0; i < 40; i++) store.addSavedQuote({ id: `q-${i}`, hotelName: `Hotel ${i}`, text: 'Quote' });
    for (let i = 0; i < 55; i++) store.addSupportRequest({ idempotencyKey: `req-${i}`, title: `Req ${i}` });
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    renderCtvCorner(host, {
      store,
      bookings: Array.from({ length: 125 }, (_, i) => ({ id: `ord-${i}`, orderCode: `TIMESBK00${i}` })),
      hotels: [],
      onBack: () => {},
      onHome: () => {},
      onOpenSupport: () => {}
    });

    // Duplicate nav/title marked .tt-hub-mobile-dup so Mobile hides them cleanly
    const dups = host.querySelectorAll('.tt-hub-mobile-dup');
    assert.ok(dups.length >= 1, 'Duplicate header/nav inside CTV Hub card must have .tt-hub-mobile-dup');

    // Full-width primary CTA
    const supportBtn = host.querySelector('[data-ctv-hub-support-cta="1"]');
    assert.ok(supportBtn && supportBtn.textContent.includes('Muốn Times làm gì cho bạn?'));
    assert.ok(supportBtn.classList.contains('tt-hub-cta-full'));

    // Exact 6 shortcuts in 3x2 order
    const grid = host.querySelector('[data-ctv-hub-shortcuts="1"]');
    assert.ok(grid, 'Must render [data-ctv-hub-shortcuts="1"]');
    const btns = Array.from(grid.querySelectorAll('button'));
    assert.equal(btns.length, 6, 'Must have exactly 6 shortcuts');
    const labels = btns.map((b) => b.textContent.replace(/\s+/g, ' ').trim());
    assert.ok(labels[0].includes('Đơn hàng') && labels[0].includes('125'));
    assert.ok(labels[1].includes('Báo giá đã lưu') && labels[1].includes('40'));
    assert.ok(labels[2].includes('Yêu cầu') && labels[2].includes('55'));
    assert.ok(labels[3].includes('Điểm & Hạng'));
    assert.ok(labels[4].includes('KS yêu thích') && labels[4].includes('12'));
    assert.ok(labels[5].includes('Sản phẩm phù hợp'));
  } finally {
    await env.cleanup();
  }

  const css = read('assets/prompt4.css');
  assert.ok(css.includes('.tt-hub-mobile-dup'), 'prompt4.css must hide .tt-hub-mobile-dup on Mobile');
  assert.ok(css.includes('.tt-hub-shortcuts-grid') && css.includes('repeat(2, minmax(0, 1fr))'), 'prompt4.css must enforce 2-column grid on Mobile');
});

test('v6.8.10 [TC02] #12 Markup quick presets (+0..+500k): direct non-accumulating assign, active state, /phòng/đêm unit & immediate onChange', async () => {
  const cmiMod = await importEsm('src', 'utils', 'CurrencyMarkupInput.js');
  const mountFn = cmiMod.mountCurrencyMarkupInput || cmiMod.createCurrencyMarkupInput;
  assert.equal(typeof mountFn, 'function', 'CurrencyMarkupInput must export mount/create helper');
  const env = makeDomEnv();
  try {
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    const changes = [];
    mountFn(host, {
      value: 0,
      unit: '/phòng/đêm',
      showPresets: true,
      onChange: (v) => changes.push(v)
    });

    const presetBar = host.querySelector('[data-tt-cmi-presets="1"]');
    assert.ok(presetBar, 'Must render inline preset chips bar [data-tt-cmi-presets="1"]');
    const chips = Array.from(presetBar.querySelectorAll('button'));
    assert.equal(chips.length, 6, 'Must show all 6 preset chips: 0đ, +50k, +100k, +200k, +300k, +500k');
    const chipTexts = chips.map((c) => c.textContent.trim());
    assert.deepEqual(chipTexts, ['0đ', '+50.000đ', '+100.000đ', '+200.000đ', '+300.000đ', '+500.000đ']);

    // Direct assignment (clicking +100k then +300k sets 300000, NOT 400000!)
    chips[2].click();
    assert.equal(changes[changes.length - 1], 100000);
    assert.equal(chips[2].getAttribute('aria-pressed'), 'true');
    chips[4].click();
    assert.equal(changes[changes.length - 1], 300000, 'Clicking +300.000đ must assign 300000 directly, NOT accumulate');
    assert.equal(chips[4].getAttribute('aria-pressed'), 'true');
    assert.equal(chips[2].getAttribute('aria-pressed'), 'false');

    // Stepper buttons & unit preserved
    assert.ok(host.querySelector('.tt-cmi-up') && host.querySelector('.tt-cmi-down'), 'Must keep stepper arrows');
    assert.ok((host.textContent || '').includes('/phòng/đêm'), 'Must keep /phòng/đêm unit');
  } finally {
    await env.cleanup();
  }
});

test('v6.8.10 [TC03] #18 Tickets 1:1 normalizer (no split sub-row cards, blanks -> "—", 0 NET) & Mobile 2-column parallel Giá CTV | Giá công bố', async () => {
  const norm = await importEsm('src', 'utils', 'TicketCatalogNormalizer.js');

  // Orphan ticket row "Cáp treo khứ hồi" (526.000) must merge into parent Fansipan park, NOT become a standalone card!
  const rawList = [
    {
      id: 'sw-fansipan',
      title: 'Vé Cáp Treo Sapa Sun World Fansipan Legend',
      destination: 'Sa Pa',
      brand: 'Sun World',
      updatedAt: '05/01/2026',
      prices: [
        { label: 'Cáp treo khứ hồi Người lớn', condition: 'Cao trên 1m4', agencyPrice: 780000, retailPrice: 800000, netPrice: 720000 },
        { label: 'Cáp treo khứ hồi Trẻ em', condition: '1m - 1m4', agencyPrice: null, retailPrice: 550000, netPrice: 500000 }
      ]
    },
    {
      id: 'orphan-cap-treo',
      title: 'Cáp treo khứ hồi',
      destination: 'Sa Pa',
      brand: 'Sun World',
      subtitle: '526.000',
      prices: [
        { label: 'Cáp treo khứ hồi Người lớn tuổi', condition: 'Từ 60 tuổi', agencyPrice: 526000, retailPrice: 550000, netPrice: 490000 }
      ]
    },
    {
      id: 'vin-pq',
      title: 'VinWonders Phú Quốc',
      destination: 'Phú Quốc',
      brand: 'VinWonders',
      updatedAt: '10/01/2026',
      prices: [
        { label: 'Combo VinWonders + Safari Người lớn', condition: 'Cao từ 1m4', agencyPrice: 1280000, retailPrice: 1350000, netPrice: 1200000 }
      ]
    }
  ];

  const normalized = norm.normalizeTicketsCatalogV68(rawList);
  assert.equal(normalized.length, 2, 'Orphan ticket row "Cáp treo khứ hồi" must NOT become a standalone park card (2 parks only)');
  assert.equal(normalized.some((t) => /^cáp treo khứ hồi$/i.test(t.title || '')), false);
  const fansipan = normalized.find((t) => t.id === 'sw-fansipan');
  assert.ok(fansipan && Array.isArray(fansipan.prices) && fansipan.prices.length === 3, 'Orphan ticket row must merge into parent Fansipan prices (3 rows total)');
  // Zero NET leakage
  const serialized = JSON.stringify(normalized);
  assert.equal(serialized.includes('netPrice'), false, 'Normalized tickets must strip netPrice');
  assert.equal(serialized.includes('720000'), false, 'Normalized tickets must never leak NET amounts');
  // Blank price formatting returns "—" (never 0đ or Miễn phí)
  assert.equal(norm.formatTicketPriceCell(null), '—');
  assert.equal(norm.formatTicketPriceCell(''), '—');
  assert.equal(norm.formatTicketPriceCell(undefined), '—');

  // Verify BenchmarkHub & portal.css render Mobile 2-column side-by-side Giá CTV | Giá công bố (NO tab toggle)
  const hubSrc = read('src/views/BenchmarkHub.js');
  const portalCss = read('assets/portal.css');
  assert.ok(hubSrc.includes('tt-ticket-price-pair') && hubSrc.includes('data-ticket-price-pair'), 'BenchmarkHub must render parallel 2-col Mobile price pair');
  assert.ok(portalCss.includes('.tt-ticket-price-pair') && /repeat\(\s*2\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/.test(portalCss), 'portal.css must style 2 parallel columns on Mobile');
});

test('v6.8.10 [TC04] #11 Inline heart button in hotel actions row & #19 Meliá Ba Vì rates scroll + retry fallback', () => {
  const hubSrc = read('src/views/BenchmarkHub.js');
  const portalCss = read('assets/portal.css');

  // #11: Inline heart button alongside Hỏi phòng Sales & Thao tác khác
  assert.ok(hubSrc.includes('data-hotel-actions-row') && hubSrc.includes('tt-hotel-actions-row'));
  assert.ok(hubSrc.includes('data-tt-fav-inline') && hubSrc.includes('tt-btn-fav-heart'));
  assert.ok(hubSrc.includes('Bỏ yêu thích') && hubSrc.includes('Yêu thích'));
  assert.ok(hubSrc.includes('tt-hotel-fav-legacy-row'));
  assert.ok(portalCss.includes('.tt-detail-card .tt-hotel-actions-row .tt-btn-fav-heart') && /min-height:\s*44px\s*!important/.test(portalCss));
  assert.ok(portalCss.includes('.tt-hotel-fav-legacy-row'));

  // #19: Stable rates anchor, smooth scroll with header offset, expand details & error retry button
  assert.ok(hubSrc.includes('tt-hotel-rates-anchor') && hubSrc.includes('data-hotel-rates-anchor'));
  assert.ok(hubSrc.includes('Chưa tải được bảng giá') && hubSrc.includes('data-hotel-rates-retry'));
  assert.ok(portalCss.includes('#tt-hotel-rates-anchor') && portalCss.includes('scroll-margin-top'));
});

test('v6.8.10 [TC05] #13 Stay Mobile vertical stack, #23 1-row Hotline toggle, #29 aligned Mobile quote & #30 Banner NFC + self-hosted Be Vietnam Pro', async () => {
  const prompt4Src = read('assets/prompt4.js');
  const ctvToolsSrc = read('src/views/CtvTools.js');
  const bannerSrc = read('src/views/HomeBannerGrid.js');
  const portalCss = read('assets/portal.css');
  const prompt4Css = read('assets/prompt4.css');

  // #13: Stay search Mobile vertical stack (full total row + full-width button)
  assert.ok(prompt4Src.includes('tt-stay-total-row') && prompt4Src.includes('data-stay-total-row'));
  assert.ok(portalCss.includes('.tt-stay-total-row') && /text-overflow:\s*clip/.test(portalCss));

  // #23: Compact 1-row Hotline bar + expandable extra panel
  assert.ok(prompt4Src.includes('tt-hotline-compact-bar') && prompt4Src.includes('data-hotline-more-toggle'));
  assert.ok(prompt4Src.includes('Xem liên hệ khác') && prompt4Src.includes('Thu gọn liên hệ'));
  assert.ok(prompt4Src.includes('tt-hotline-extra-panel'));

  // #29: Mobile aligned room rows + single preview area + showPresets
  assert.ok(ctvToolsSrc.includes('data-tt-extra-room-row') && ctvToolsSrc.includes('data-tt-quote-preview-area'));
  assert.ok(portalCss.includes('.tt-qb-multi-room-price') && /white-space:\s*nowrap/.test(portalCss));

  // #30: Banner NFC normalization + self-hosted Be Vietnam Pro + Hero Slider NFD classification + safe arrow padding
  const bannerMod = await importEsm('src', 'views', 'HomeBannerGrid.js');
  const hubMod = await importEsm('src', 'views', 'BenchmarkHub.js');
  const nfdTitle = 'Tri a\u0302n cuo\u0302\u0301i na\u0306m – Sa\u0306n Deal sie\u0302u khu\u0309ng cu\u0300ng Times Travel';
  assert.equal(bannerMod.normalizeBannerText(nfdTitle), nfdTitle.normalize('NFC'), 'Banner title must be normalized to Unicode NFC');
  assert.equal(hubMod.classifyHeroSlideTriAn({ title: nfdTitle }), true, 'Hero slider must recognize NFD Tri ân cuối năm title');
  assert.ok(bannerSrc.includes('be_vietnam_pro'), 'HomeBannerGrid must load self-hosted Be Vietnam Pro via FontRegistry');
  assert.ok(read('src/views/BenchmarkHub.js').includes("'be_vietnam_pro'"), 'BenchmarkHub hero slider must preload self-hosted Be Vietnam Pro');
  assert.ok(/padding-inline:\s*52px/.test(prompt4Css) && /padding-inline:\s*44px/.test(prompt4Css), 'Banner must keep arrow-safe padding on Desktop & Mobile');
});

test('v6.8.10 [TC06] Hygiene: Zero-Emoji in touched files, Zero-CDN, 0-KB CTV Isolation & 4-file v6.8.10 version parity', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const emojiPictoRe = /\p{Extended_Pictographic}/u;
  for (const rel of [
    'src/views/CtvHub.js',
    'src/utils/CurrencyMarkupInput.js',
    'src/utils/TicketCatalogNormalizer.js',
    'src/views/CtvTools.js',
    'assets/portal.css',
    'assets/prompt4.css'
  ]) {
    const txt = read(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
  assert.equal(emojiPictoRe.test(read('src/views/HomeBannerGrid.js')), false, 'Zero-Emoji violation in HomeBannerGrid.js');
  assert.equal(cdnRe.test(read('src/views/HomeBannerGrid.js')), false);
  assert.equal(cdnRe.test(read('src/views/BenchmarkHub.js')), false);
  assert.equal(cdnRe.test(read('assets/prompt4.js')), false);

  const staticOpsRe = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:views\/ops\/|OpsClient\.js)['"]/m;
  for (const entry of ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js', 'src/views/CtvHub.js', 'src/views/BenchmarkHub.js']) {
    assert.doesNotMatch(read(entry), staticOpsRe);
  }

  const curVer = JSON.parse(read('version.json')).version;
  assert.match(curVer, /^6\.8\.(?:10|11|12|13|\d{2,})$/);
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${curVer}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${curVer}'`));
  const swTxt = read('sw.js');
  assert.ok(swTxt.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${curVer}'`));
  assert.ok(swTxt.includes(`'v${curVer}','v${curVer}-pro'`));
});
