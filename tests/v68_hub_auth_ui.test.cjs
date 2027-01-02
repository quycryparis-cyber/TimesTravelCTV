'use strict';
const { resolveWork: __pWork } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

let Window;
for (const candidate of [
  __pWork('tools', 'node_modules', 'happy-dom'),
  'happy-dom'
]) {
  try {
    ({ Window } = require(candidate));
    if (Window) break;
  } catch (_) {}
}

const OWNED_FILES = [
  'src/views/BenchmarkHub.js',
  'src/views/HomeBannerGrid.js',
  'src/views/CtvHub.js',
  'src/views/DesignStudio.js',
  'src/views/LoyaltyAdminPanel.js',
  'assets/prompt4.js',
  'assets/prompt4.css',
  'assets/pilot5.js',
  'index.html',
  'catalog.html',
  'tests/v68_hub_auth_ui.test.cjs'
];

function withDomEnv(url, { width = 1280, height = 900 } = {}, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'location', 'history', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'localStorage', 'sessionStorage'
  ];
  const prev = {};
  for (const k of keys) prev[k] = globalThis[k];
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    history: win.history,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage,
    sessionStorage: win.sessionStorage
  });
  const restore = () => {
    for (const k of keys) {
      if (prev[k] === undefined) delete globalThis[k];
      else globalThis[k] = prev[k];
    }
    try { win.happyDOM?.close?.(); } catch (_) {}
  };
  return Promise.resolve().then(() => fn(win)).finally(restore);
}

function makeActiveProgram(title, from, to, amount, { expired = false } = {}) {
  return {
    title,
    expired,
    prices: [
      {
        rows: [
          {
            room: 'Deluxe King',
            rates: [
              {
                colLabel: 'Trong tuần',
                amount,
                period: { from, to }
              }
            ]
          }
        ]
      }
    ]
  };
}

test('v6.8 Guard [1]: 0 Google Fonts CDN, ?v=v6.8 synced in Wave 2, 0 Emoji Unicode across all 11 OWNED_FILES', () => {
  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;
  const mm = ver.split('.').slice(0, 2).join('.');
  for (const htmlRel of ['index.html', 'catalog.html']) {
    const html = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
    assert.doesNotMatch(html, /fonts\.googleapis\.com/i, `${htmlRel} must not load fonts.googleapis.com`);
    assert.doesNotMatch(html, /fonts\.gstatic\.com/i, `${htmlRel} must not load fonts.gstatic.com`);
    assert.ok(html.includes(`?v=v${mm}`), `${htmlRel} must load ?v=v${mm} synced with version.json (${ver})`);
    assert.doesNotMatch(html, /\?v=v6\.7\b/, `${htmlRel} must not retain stale ?v=v6.7 after Wave 2 bump`);
    assert.match(html, /id="tt-roleplay-banner"/, `${htmlRel} must include #tt-roleplay-banner`);
    assert.match(html, /id="gate-signup-staff-code"/, `${htmlRel} must include optional staffCode input`);
    assert.match(html, /id="tt-stay-drp-host"/, `${htmlRel} must include #tt-stay-drp-host`);
  }

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(indexHtml, /id="tt-ctv-header-bar"/, 'index.html must include #tt-ctv-header-bar');
  assert.match(indexHtml, /id="tt-hdr-orders-btn"/, 'index.html must include #tt-hdr-orders-btn');
  assert.match(indexHtml, /id="tt-hdr-noti-btn"/, 'index.html must include #tt-hdr-noti-btn');
  assert.match(indexHtml, /id="tt-hdr-noti-mark-all"/, 'index.html must include #tt-hdr-noti-mark-all');
  assert.match(indexHtml, /id="tt-hdr-points-btn"/, 'index.html must include #tt-hdr-points-btn');

  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const rel of OWNED_FILES) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const m = content.match(emojiRe);
    assert.equal(m, null, `Zero-Emoji violation in ${rel}: found ${m ? m[0] : ''}`);
  }
});

test('v6.8 Guard [2]: Zero-KB CTV Isolation & Dynamic-Only Import Rules (BenchmarkHub, DesignStudio, prompt4, pilot5)', () => {
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  assert.doesNotMatch(hubSrc, /^\s*import\s+[\s\S]*?from\s+['"][^'"]*QuotePdfBuilder\.js['"]/m, 'BenchmarkHub must NEVER statically import QuotePdfBuilder.js');
  assert.match(hubSrc, /await\s+import\(['"]\.\/QuotePdfBuilder\.js['"]\)/, 'BenchmarkHub must dynamically import QuotePdfBuilder.js inside Xuất PDF');

  const dsSrc = fs.readFileSync(path.join(ROOT, 'src/views/DesignStudio.js'), 'utf8');
  assert.doesNotMatch(dsSrc, /^\s*import\s+[\s\S]*?from\s+['"][^'"]*LoyaltyAdminPanel\.js['"]/m, 'DesignStudio must NEVER statically import LoyaltyAdminPanel.js');
  assert.doesNotMatch(dsSrc, /^\s*import\s+[\s\S]*?from\s+['"][^'"]*VisualEditor\.js['"]/m, 'DesignStudio must NEVER statically import VisualEditor.js');
  assert.match(dsSrc, /await\s+import\(['"]\.\/LoyaltyAdminPanel\.js['"]\)/, 'DesignStudio must lazy-load LoyaltyAdminPanel.js via dynamic import()');
  assert.match(dsSrc, /ctx\.firestore\.updateCtvAccount\s*\(/, 'DesignStudio must keep ctx.firestore.updateCtvAccount call for CTV approve/reject');

  for (const rel of ['assets/prompt4.js', 'assets/pilot5.js', 'src/views/BenchmarkHub.js', 'src/views/HomeBannerGrid.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(
      src,
      /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|LoyaltyAdminPanel\.js|views\/ve\/)['"]/m,
      `${rel} must not statically import VE or LoyaltyAdminPanel`
    );
  }
});

test('v6.8 Mục 3, 15, 18: HomeBannerGrid Hyatt white+gold, new_1 verified openingDate/Year + active price, fieldStyles', async () => {
  const hbg = await importEsm('src/views/HomeBannerGrid.js');

  // Mục 3: Hyatt classification & CSS rules (preserving Tri ân cuối năm)
  assert.equal(hbg.classifyHeroSlideHyatt({
    title: 'Ưu đãi khai trương Hyatt Regency Hạ Long Bay',
    subtitle: 'Tặng 500.000đ tín dụng ẩm thực/phòng/kỳ lưu trú'
  }), true);
  assert.equal(hbg.classifyHeroSlideHyatt({
    title: 'Tri ân cuối năm',
    subtitle: 'Gửi tặng Cộng tác viên'
  }), false);

  const css = fs.readFileSync(path.join(ROOT, 'assets/prompt4.css'), 'utf8');
  assert.match(css, /\.tt-slide-hyatt\s+h2[\s\S]{0,400}color:\s*#FFFFFF\s*!important/i, 'Hyatt heading must be white #FFFFFF');
  assert.match(css, /\.tt-hyatt-gold-line[\s\S]{0,400}background:\s*linear-gradient/i, 'Hyatt credit line must have metallic gold gradient');
  assert.match(css, /\.tt-slide-hyatt\s+\.tt-slide-overlay[\s\S]{0,300}padding-left:/i, 'Hyatt slide overlay must add left padding to clear < arrow');

  // Mục 15: new_1 verified openingDate/Year + active CTV price (VN current year > prev year; never updatedAt)
  const hotels = [
    {
      id: 'ht-updated-only',
      hotelName: 'Khách sạn chỉ vừa cập nhật giá',
      province: 'Đà Nẵng',
      updatedAt: '2026-12-19',
      programs: [makeActiveProgram('Bảng giá CTV 2026', '2026-01-01', '2026-12-31', 1500000)]
    },
    {
      id: 'ht-open-2025-active',
      hotelName: 'Resort Khai Trương 2025',
      province: 'Quảng Ninh',
      openingDate: '2025-11-15',
      programs: [makeActiveProgram('Bảng giá CTV 2026', '2026-01-01', '2026-12-31', 2100000)]
    },
    {
      id: 'ht-open-2026-expired',
      hotelName: 'Resort 2026 Hết Hạn Giá',
      province: 'Phú Quốc',
      openingDate: '2026-04-01',
      programs: [makeActiveProgram('Bảng giá cũ 2025', '2025-01-01', '2025-12-31', 1900000, { expired: true })]
    },
    {
      id: 'ht-open-2026-active',
      hotelName: 'Hyatt Regency Hạ Long Bay',
      province: 'Quảng Ninh',
      openingYear: 2026,
      programs: [makeActiveProgram('Ưu đãi khai trương 2026', '2026-01-01', '2026-12-31', 2800000)]
    }
  ];

  const picked2026 = hbg.pickVerifiedNewHotelForSlot1({
    hotels,
    todayIso: '2026-06-15'
  });
  assert.equal(picked2026?.id, 'ht-open-2026-active', 'new_1 must pick current-year verified opening hotel with active CTV price');

  // When no current-year active candidate exists, falls back to previous year verified opening hotel (never updatedAt-only)
  const picked2025 = hbg.pickVerifiedNewHotelForSlot1({
    hotels: hotels.filter((h) => h.id !== 'ht-open-2026-active'),
    todayIso: '2026-06-15'
  });
  assert.equal(picked2025?.id, 'ht-open-2025-active', 'new_1 must prefer previous-year verified hotel over updatedAt-only hotel');

  // Admin hotelMedia openingDate override works
  const pickedAdminOverride = hbg.pickVerifiedNewHotelForSlot1({
    hotels: [hotels[0], hotels[1]],
    hotelMedia: { 'ht-updated-only': { openingDate: '2026-03-01' } },
    todayIso: '2026-06-15'
  });
  assert.equal(pickedAdminOverride?.id, 'ht-updated-only', 'Admin hotelMedia openingDate override must be respected');

  // When NO verified opening candidate exists at all, returns null so existing display is preserved
  const pickedNone = hbg.pickVerifiedNewHotelForSlot1({
    hotels: [hotels[0], hotels[2]],
    todayIso: '2026-06-15'
  });
  assert.equal(pickedNone, null, 'new_1 must return null (preserving existing display) when no verified active candidate exists');

  // Mục 18: applyBannerFieldStyle applies color, FontRegistry font stack, and badge bgColor
  await withDomEnv('https://ctv.timestravel.vn/#hub', {}, (win) => {
    const badge = win.document.createElement('span');
    hbg.applyBannerFieldStyle(badge, { color: '#FFFFFF', font: 'be-vietnam-pro', bgColor: '#133C31' }, { allowBg: true });
    assert.equal(badge.style.color, '#FFFFFF');
    assert.match(badge.style.fontFamily, /Be Vietnam Pro/i);
    assert.equal(badge.style.backgroundColor, '#133C31');
  });
});

test('v6.8 Mục 2, 5, 17: BenchmarkHub Tickets heading, Fansipan Cable Car price, Danh mục vé & filter persistence', async () => {
  const hubMod = await importEsm('src/views/BenchmarkHub.js');

  await withDomEnv('https://ctv.timestravel.vn/#tickets', { width: 1280, height: 900 }, async (win) => {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const tickets = [
      {
        id: 'sw-fansipan-1',
        title: 'Sun World Fansipan Legend',
        destination: 'Sa Pa',
        active: true,
        shortDesc: 'Trẻ em 1m - 1m4 tính giá trẻ em; giờ mở cửa 07:30 - 16:30.',
        notes: ['Quét mã QR trực tiếp tại cổng cáp treo.'],
        prices: [
          { label: 'Tàu hỏa leo núi Mường Hoa 2 chiều', retailPrice: 200000, agencyPrice: 180000 },
          { label: 'Vé Cáp treo Fansipan khứ hồi', retailPrice: 850000, agencyPrice: 800000 }
        ]
      },
      {
        id: 'sw-fansipan-dup',
        title: 'Sun World Fansipan Legend',
        destination: 'Sa Pa',
        active: true,
        prices: [
          { label: 'Vé Cáp treo Fansipan + Buffet trưa', retailPrice: 1100000, agencyPrice: 1050000 }
        ]
      },
      {
        id: 'sw-bana-1',
        title: 'Sun World Ba Na Hills',
        destination: 'Đà Nẵng',
        active: true,
        prices: [
          { label: 'Vé Cáp treo Bà Nà Hills', retailPrice: 950000, agencyPrice: 900000 }
        ]
      }
    ];

    const hub = hubMod.createBenchmarkHub(host, {
      onAskSales: () => {},
      onCopy: () => {}
    });
    hub.setData({
      hotels: [],
      siteContent: { tickets, deals: [], landtours: [], inventory: [], flights: [], design: {} }
    });
    hub.setTab('tickets');

    // Heading (updated v6.10.6 T25-M02: compact heading 'Vé vui chơi & cáp treo')
    const heading = host.querySelector('[data-tt-scope="tickets"] [data-tt-slot="sec-title"]');
    assert.ok(heading, 'Tickets view must render heading');
    assert.equal(heading.textContent.trim(), 'Vé vui chơi & cáp treo');

    // Grouped 1 card per park (2 cards total, not 3) — Tickets V2 (v6.8.24 #20)
    const cards = [...host.querySelectorAll('.tt-tkv2-park-card')];
    assert.equal(cards.length, 2, 'Duplicate Fansipan entries must be grouped into 1 card');

    const fanCard = cards.find((c) => c.textContent.includes('Fansipan'));
    assert.ok(fanCard, 'Fansipan card must exist');
    assert.match(fanCard.textContent, /800\.000đ/, 'Fansipan card must show Cable Car price 800.000đ, not 180.000đ Mường Hoa train');

    // Destination filter bar filters directly to Sa Pa (no extra "Danh mục vé" dropdown or "Xem bảng giá" gate)
    const destBar = host.querySelector('[data-tt-tkv2-dest-bar="1"]');
    assert.ok(destBar, 'Must render destination filter bar');
    const sapaPill = [...destBar.querySelectorAll('button')].find((el) => el.textContent.includes('Sa Pa'));
    assert.ok(sapaPill, 'Destination bar must include Sa Pa pill');
    sapaPill.click();
    assert.equal(host.querySelectorAll('.tt-tkv2-park-card').length, 1, 'Filtering by Sa Pa must leave 1 park card');

    // Select Fansipan park directly -> verify real program notes, conditions text & CurrencyMarkupInput
    const openParkBtn = host.querySelector('.tt-tkv2-park-card .tt-tkv2-park-trigger');
    assert.ok(openParkBtn, 'Ticket card must have direct trigger button');
    openParkBtn.click();
    assert.match(host.textContent, /Quét mã QR trực tiếp tại cổng cáp treo/, 'Must show real program note');
    assert.match(host.textContent, /07:30 - 16:30/, 'Must show condition text');
    assert.ok(host.querySelector('[data-tt-cmi="1"]'), 'Tickets V2 must mount CurrencyMarkupInput');

    // Verify CSS contrast for .tt-ticket-tbl-v68
    const css = fs.readFileSync(path.join(ROOT, 'assets/prompt4.css'), 'utf8');
    assert.match(css, /\.tt-ticket-tbl-v68\s+thead\s+th[\s\S]{0,200}color:\s*#133C31/i, 'Loại vé header must use dark high-contrast text #133C31');
  });
});

test('v6.8 Mục 10 & Mục 13 -> v6.11.98 Item #16: Mobile Meliá Ba Vì buttons + Mobile Home Daily Rotated Top-5 (Tier 1 Voucher/Commit priority + Tier 2 backfill)', async () => {
  const hubMod = await importEsm('src/views/BenchmarkHub.js');

  // v6.11.98 Item #16: Tier 1 active Voucher/Commit prioritized first, backfill from Tier 2 active-priced when Tier 1 < 5
  const allHotels = [
    { id: 'v1', hotelName: 'Hotel Voucher 1', area: 'Miền Trung', province: 'Đà Nẵng', minPrice: 2100000 },
    { id: 'v2', hotelName: 'Hotel Voucher 2', area: 'Miền Nam', province: 'Phú Quốc', minPrice: 2200000 },
    { id: 'v3', hotelName: 'Hotel Voucher 3', area: 'Miền Trung', province: 'Nha Trang', minPrice: 2300000 },
    { id: 'reg1', hotelName: 'Regular Hotel 1', area: 'Miền Bắc', province: 'Hà Nội', minPrice: 1800000 },
    { id: 'reg2', hotelName: 'Regular Hotel 2', area: 'Miền Bắc', province: 'Hải Phòng', minPrice: 1900000 },
    { id: 'reg3', hotelName: 'Regular Hotel 3', area: 'Miền Bắc', province: 'Sa Pa', minPrice: 1700000 }
  ];
  const activeVouchersOnly3 = [
    allHotels[0],
    allHotels[1],
    allHotels[2],
    allHotels[0] // duplicate must be deduped
  ];
  const res3 = hubMod.computeVisibleHotels(allHotels, {
    isMobile: true,
    showAll: false,
    tab: 'hotels',
    q: '',
    province: '',
    voucherCatalogHotels: activeVouchersOnly3,
    todayIso: '2026-06-15'
  });
  const ids3 = res3.visible.map((h) => h.id);
  assert.equal(ids3.length, 5, 'Mobile Top-5 backfills 2 active Tier 2 hotels when only 3 active Tier 1 exist');
  assert.deepEqual(ids3.slice(0, 3).sort(), ['v1', 'v2', 'v3'], 'All 3 active Tier 1 Voucher/Commit hotels must be prioritized first');
  assert.equal(new Set(ids3).size, 5, 'Must dedupe duplicates cleanly');
  assert.equal(res3.total, 6);

  // When 6 active Voucher/Commit exist, cap at 5 distinct
  const activeVouchers6 = [
    { id: 'vc1', hotelName: 'VC 1', area: 'Miền Bắc', province: 'Hà Nội', minPrice: 2000000 },
    { id: 'vc2', hotelName: 'VC 2', area: 'Miền Trung', province: 'Đà Nẵng', minPrice: 2100000 },
    { id: 'vc3', hotelName: 'VC 3', area: 'Miền Nam', province: 'Phú Quốc', minPrice: 2200000 },
    { id: 'vc4', hotelName: 'VC 4', area: 'Miền Bắc', province: 'Sa Pa', minPrice: 2300000 },
    { id: 'vc5', hotelName: 'VC 5', area: 'Miền Trung', province: 'Hội An', minPrice: 2400000 },
    { id: 'vc6', hotelName: 'VC 6', area: 'Miền Nam', province: 'Đà Lạt', minPrice: 2500000 }
  ];
  const res5 = hubMod.computeVisibleHotels(activeVouchers6, {
    isMobile: true,
    showAll: false,
    tab: 'hotels',
    q: '',
    province: '',
    voucherCatalogHotels: activeVouchers6,
    todayIso: '2026-06-15'
  });
  assert.equal(res5.visible.length, 5, 'Mobile Top-5 must cap at 5 distinct active Voucher/Commit hotels');

  // Mục 10: Mobile 390px Meliá Ba Vì detail -> "Sửa ảnh", compact Ask button, right-anchored more menu; Desktop 1280px -> "Sửa ảnh khách sạn"
  const melia = {
    id: 'melia-ba-vi',
    hotelName: 'Meliá Ba Vì Mountain Retreat',
    province: 'Hà Nội',
    stars: 5,
    programs: [makeActiveProgram('Bảng giá CTV 2026', '2026-01-01', '2026-12-31', 3200000)]
  };
  const meliaDetail = {
    ...melia,
    albumPhotos: [{ url: 'https://example.com/melia.jpg', thumb: 'https://example.com/melia.jpg' }]
  };

  await withDomEnv('https://ctv.timestravel.vn/#hub', { width: 390, height: 844 }, async (win) => {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const hub = hubMod.createBenchmarkHub(host, {
      canManagePhotos: () => true,
      onAskSales: () => {},
      loadDetail: async () => meliaDetail
    });
    hub.setData({
      hotels: [melia],
      siteContent: { tickets: [], deals: [], landtours: [], inventory: [], flights: [], design: {} }
    });
    hub.openHotel(melia.id);
    await new Promise((r) => setTimeout(r, 30));

    const askBtn = host.querySelector('.tt-btn-ask-compact');
    assert.ok(askBtn, 'Mobile Meliá Ba Vì must render compact .tt-btn-ask-compact button');
    assert.ok(host.querySelector('.tt-more-menu-right'), 'Mobile Meliá Ba Vì must render right-anchored .tt-more-menu-right');
    const editPhotoBtn = host.querySelector('.tt-dtab-edit-photo');
    assert.ok(editPhotoBtn, 'Admin must see .tt-dtab-edit-photo');
    assert.equal(editPhotoBtn.textContent.trim(), 'Sửa ảnh', 'On Mobile <=768px, edit photo button label must be "Sửa ảnh"');
  });

  await withDomEnv('https://ctv.timestravel.vn/#hub', { width: 1280, height: 900 }, async (win) => {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const hub = hubMod.createBenchmarkHub(host, {
      canManagePhotos: () => true,
      onAskSales: () => {},
      loadDetail: async () => meliaDetail
    });
    hub.setData({
      hotels: [melia],
      siteContent: { tickets: [], deals: [], landtours: [], inventory: [], flights: [], design: {} }
    });
    hub.openHotel(melia.id);
    await new Promise((r) => setTimeout(r, 30));

    const editPhotoBtn = host.querySelector('.tt-dtab-edit-photo');
    assert.ok(editPhotoBtn);
    assert.equal(editPhotoBtn.textContent.trim(), 'Sửa ảnh khách sạn', 'On Desktop >768px, edit photo button label must stay "Sửa ảnh khách sạn"');
  });
});

test('v6.8 Mục 12: 7-Group Staff Directory hides Đặng Thị Xuân and powers prompt4, pilot5 & DesignStudio', async () => {
  const fc = await importEsm('src/FirestoreCatalog.js');
  const dir = fc.getPortalStaffDirectoryV68([]);
  assert.ok(Array.isArray(dir) && dir.length > 0, 'getPortalStaffDirectoryV68 must return non-empty directory');

  const names = dir.map((s) => s.name);
  assert.equal(names.some((n) => /Đặng Thị Xuân/i.test(n)), false, 'Đặng Thị Xuân must be hidden from active staff directory');
  assert.ok(names.some((n) => /Ngô Thị Minh/i.test(n)), 'Ngô Thị Minh must be included');
  assert.ok(names.some((n) => /Huỳnh Thị Hà Nhân/i.test(n)), 'Huỳnh Thị Hà Nhân must be included');

  const groups = new Set(dir.map((s) => s.portalGroupKey));
  assert.equal(groups.size, 7, 'Staff directory must map cleanly into 7 canonical portalGroupKey groups');

  for (const rel of ['assets/prompt4.js', 'assets/pilot5.js', 'src/views/DesignStudio.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /getPortalStaffDirectoryV68/, `${rel} must consume getPortalStaffDirectoryV68`);
  }
});

test('v6.8 Mục 19 & 20: Auth times160120, ?ref=SALES08, ?roleplay=1 3-Lock Isolation (0 Cookie / 0 IDB bleed)', async () => {
  const pilot5Src = fs.readFileSync(path.join(ROOT, 'assets/pilot5.js'), 'utf8');
  assert.doesNotMatch(pilot5Src, /switchTab\(['"]signup['"]\)/, 'pilot5.js must no longer kick TIMES160120 to signup tab');
  assert.match(pilot5Src, /MAIHAIDANG/, 'pilot5.js must explicitly reject retired MAIHAIDANG code');
  assert.match(pilot5Src, /QUICK_CODE_REVOKED/, 'pilot5.js must handle 0s QUICK_CODE_REVOKED invalidation cleanly');
  assert.doesNotMatch(pilot5Src, /times160120|timestravel2027/i, 'pilot5.js must not leak access code values in UI messages');
  assert.match(pilot5Src, /TimesTravelCTV-Roleplay/, 'pilot5.js must use isolated Firebase appName TimesTravelCTV-Roleplay');
  assert.match(pilot5Src, /tt_pending_reg_proof_v1/, 'pilot5.js must persist otpProofToken for Orphan CTV 503 recovery');
  assert.match(pilot5Src, /credentials:\s*['"]omit['"]/, 'pilot5.js must use credentials: "omit" in roleplay mode');

  const p5 = await importEsm('assets/pilot5.js');

  await withDomEnv('https://ctv.timestravel.vn/?roleplay=1&rpNonce=abc123&ref=SALES08#hub', {}, async (win) => {
    const detected = p5.detectAndPersistRoleplayFlag();
    assert.equal(detected, true, 'detectAndPersistRoleplayFlag must detect ?roleplay=1');
    assert.equal(win.sessionStorage.getItem(p5.ROLEPLAY_ACTIVE_KEY), '1');
    assert.equal(win.sessionStorage.getItem(p5.ROLEPLAY_NONCE_KEY), 'abc123');
    assert.doesNotMatch(win.location.search, /rpNonce=/, 'rpNonce must be stripped from URL via history.replaceState');
    assert.equal(p5.isRoleplayTab(), true);

    assert.equal(p5.extractReferralStaffCodeFromUrl(), 'SALES08', 'Must extract ?ref=SALES08');

    // 3-Lock Isolation check: purgeSensitivePricingCache in roleplay tab must NOT delete cookie, IDB, or Tab 1 localStorage
    win.localStorage.setItem('tt_tab1_sentinel', 'keep-me');
    let fetchCalled = 0;
    let idbCleared = 0;
    await p5.purgeSensitivePricingCache({
      deleteCookie: true,
      roleplaySafe: true,
      fetcher: async () => { fetchCalled += 1; return { ok: true }; },
      idbCache: { clearAll: async () => { idbCleared += 1; } }
    });
    assert.equal(fetchCalled, 0, 'Roleplay exit must NOT DELETE /api/session cookie');
    assert.equal(idbCleared, 0, 'Roleplay exit must NOT wipe Tab 1 IndexedDB');
    assert.equal(win.localStorage.getItem('tt_tab1_sentinel'), 'keep-me', 'Roleplay exit must NOT wipe Tab 1 localStorage');
  });
});

test('v6.8 Mục 20: CtvHub Wallet & LoyaltyAdminPanel (3 Sales Milestones default 0, hide CTVAdmin by default, Export/Roleplay)', async () => {
  const ctvHub = await importEsm('src/views/CtvHub.js');
  const lap = await importEsm('src/views/LoyaltyAdminPanel.js');

  // CtvHub wallet & orders rendering
  await withDomEnv('https://ctv.timestravel.vn/#ctv', {}, async (win) => {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      loyaltyDetail: {
        usablePoints: 120,
        tierPoints: 250,
        pointDebt: 15,
        tierName: 'Vàng',
        recentLedger: [
          { createdAt: '2026-06-10', type: 'earn', points: 4, note: 'Đơn #ORD-101 (4 đêm phòng)' }
        ]
      },
      bookings: [
        { orderCode: 'ORD-101', hotelName: 'Hyatt Regency', status: 'confirmed', quotedRoomNights: 4 }
      ]
    });
    assert.match(host.textContent, /120/, 'Wallet must show usablePoints');
    assert.match(host.textContent, /120\.000đ/, 'Wallet must show 1 điểm = 1.000đ conversion');
    assert.match(host.textContent, /15/, 'Wallet must show pointDebt when > 0');
    assert.match(host.textContent, /Đơn #ORD-101/, 'Wallet must render ledger history');
  });

  // LoyaltyAdminPanel: hide CTVAdmin by default + checkbox reveals it + 3 Sales milestones default 0 + buttons
  await withDomEnv('https://ctv.timestravel.vn/#admin', {}, async (win) => {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const sampleOrders = [
      { id: 'ORD-REAL-1', orderId: 'ORD-REAL-1', orderCode: 'ORD-REAL-1', hotelName: 'Melia Ba Vi', ctvEmail: 'real.ctv@gmail.com', status: 'confirmed', quotedRoomNights: 2, isTestCtvAdmin: false },
      { id: 'ORD-TEST-9', orderId: 'ORD-TEST-9', orderCode: 'ORD-TEST-9', hotelName: 'Hyatt Ha Long', ctvEmail: 'ctvadmin@timestravel.vn', status: 'confirmed', quotedRoomNights: 5, isTestCtvAdmin: true }
    ];

    assert.equal(lap.filterOrdersForLoyaltyPanel(sampleOrders, { includeCtvAdmin: false }).length, 1);
    assert.equal(lap.filterOrdersForLoyaltyPanel(sampleOrders, { includeCtvAdmin: true }).length, 2);

    lap.renderLoyaltyAdminPanel(host, {
      isSuperAdmin: true,
      getAdminToken: async () => 'admin-tok',
      firestore: {
        fetchLoyaltyAdminOverview: async () => ({
          config: null,
          orders: sampleOrders,
          salesRewards: [],
          ctvSummaries: []
        })
      }
    });

    await new Promise((r) => setTimeout(r, 25));

    assert.match(host.textContent, /Đóng vai CTVAdmin \(Tab riêng\)/, 'Must render CTVAdmin roleplay launch button');
    assert.match(host.textContent, /Đồng bộ Google Sheet CTV nội bộ/, 'Must render internal Google Sheet sync button');
    assert.match(host.textContent, /Tải CSV danh sách CTV an toàn/, 'Must render safe CSV download button');
    assert.match(host.textContent, /ORD-REAL-1/, 'Must display real CTV order');
    assert.doesNotMatch(host.textContent, /ORD-TEST-9/, 'Must hide CTVAdmin test order by default');

    const toggle = [...host.querySelectorAll('label')].find((l) => l.textContent.includes('Bao gồm CTVAdmin'))?.querySelector('input[type="checkbox"]');
    assert.ok(toggle, 'Must render "Bao gồm CTVAdmin" checkbox');
    toggle.checked = true;
    toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.match(host.textContent, /ORD-TEST-9/, 'Checking "Bao gồm CTVAdmin" must reveal CTVAdmin test order');

    // 3 Sales milestones default to 0
    const milestoneInputs = [...host.querySelectorAll('input[data-milestone-amount]')];
    assert.equal(milestoneInputs.length, 3, 'Must render 3 Sales milestone amount inputs');
    for (const inp of milestoneInputs) {
      assert.equal(Number(inp.value), 0, 'Sales milestone default amountVnd must be 0 for Admin to configure');
    }
  });
});

test('v6.8 Mục 1, 7, 9, 16, 20: prompt4.js Stay DateRangePicker, CurrencyMarkupInput, list-order preservation (0đ forbidden), mediaRev & loyalty header', () => {
  const p4Src = fs.readFileSync(path.join(ROOT, 'assets/prompt4.js'), 'utf8');
  assert.match(p4Src, /mountDateRangePicker\s*\(/, 'prompt4.js must mount DateRangePicker on Stay search');
  assert.match(p4Src, /mountCurrencyMarkupInput\s*\(/, 'prompt4.js must mount CurrencyMarkupInput on Stay markup');
  assert.match(p4Src, /tt-stay-card-v68/, 'prompt4.js renderQuotes must render compact .tt-stay-card-v68 cards');
  assert.match(p4Src, /Chưa có giá kỳ này/, 'prompt4.js must show "Chưa có giá kỳ này" instead of 0đ');
  assert.doesNotMatch(p4Src, /quotes\.sort\([\s\S]{0,200}hasRate|noRate/, 'prompt4.js must NEVER sort "Chưa có giá kỳ này" to the bottom');
  assert.match(p4Src, /saveHotelMediaOrder/, 'prompt4.js onSaveHotelPhotoOrder must call fsClient.saveHotelMediaOrder');
  assert.match(p4Src, /hm\?\.mediaRev\s*\|\|\s*hObj\?\.mediaHash/, 'prompt4.js must propagate mediaRev cache-bust param mh');
  assert.match(p4Src, /times-loyalty-updated/, 'prompt4.js must listen to times-loyalty-updated for CTV header bar');
  assert.match(p4Src, /markNotificationsReadEdge/, 'prompt4.js must wire O(1) "Đọc tất cả" via markNotificationsReadEdge');
  assert.match(p4Src, /ensureFontsLoaded\s*\(\s*collectDesignFontTokens/, 'prompt4.js must lazy-load FontRegistry fonts for design');
});
