'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Window } = require('./_portable.cjs').loadHappyDom();

const ROOT = path.resolve(__dirname, '..');
const modUrl = (...parts) => pathToFileURL(path.join(ROOT, ...parts)).href;

function withDom(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.localStorage = win.localStorage;
  return {
    win,
    restore: async () => {
      Object.assign(globalThis, prev);
      await win.close();
    }
  };
}

test('v6.8.28 Landtour [1/8]: splitBaNaPriceGroups cleans BÀ NÀ 1.1.25 + glued audience strings and splits 4 clean price groups', async () => {
  const { splitBaNaPriceGroups } = await import(modUrl('src', 'views', 'LandtourGridView.js'));

  const res = splitBaNaPriceGroups(
    'Đà Nẵng – Bà Nà Hills BÀ NÀ 1.1.25 Khách Việt Nam Khách Quốc tế Trẻ em 1m-1m4',
    [
      { label: 'BÀ NÀ 1.1.25 Khách Việt Nam (Có Buffet)', retailPrice: 1350000, agencyPrice: 1270000, unit: 'khách' },
      { label: 'Khách Việt Nam (Không Buffet)', retailPrice: 1050000, agencyPrice: 980000, unit: 'khách' },
      { label: 'Khách Quốc tế (Có Buffet)', retailPrice: 1450000, agencyPrice: 1370000, unit: 'khách' },
      { label: 'Khách Quốc tế (Không Buffet)', retailPrice: 1150000, agencyPrice: 1080000, unit: 'khách' }
    ]
  );

  assert.equal(res.cleanTitle, 'Đà Nẵng – Bà Nà Hills');
  assert.equal(/1\.1\.25/i.test(res.cleanTitle), false, 'Must strip version label BÀ NÀ 1.1.25');
  assert.equal(/Khách\s+Việt\s+Nam|Khách\s+Quốc\s+tế|Trẻ\s+em/i.test(res.cleanTitle), false, 'Title must not contain glued audience text');
  assert.equal(res.groups.length, 4);
  assert.deepEqual(
    res.groups.map((g) => g.key),
    ['vn_buffet', 'vn_no_buffet', 'intl_buffet', 'intl_no_buffet']
  );
  assert.equal(res.groups[0].minAgencyPrice, 1270000);
  assert.equal(res.groups[1].minAgencyPrice, 980000);
  assert.equal(res.groups[2].minAgencyPrice, 1370000);
  assert.equal(res.groups[3].minAgencyPrice, 1080000);
});

test('v6.8.28 Landtour [2/8]: filterTourNotesForTour keeps only matching tour notes & general notes, excluding cross-tour leakage', async () => {
  const { filterTourNotesForTour } = await import(modUrl('src', 'views', 'LandtourGridView.js'));

  const mixedNotes = [
    'Trẻ em dưới 1m miễn phí theo chiều cao thực tế.',
    'Tour Bà Nà 1.1.25: Trẻ em 1m-1m4 áp dụng vé cáp treo trẻ em.',
    'Tour Cù Lao Chàm: Trẻ dưới 2 tuổi ngồi chung cano cao tốc với bố mẹ.',
    'Núi Thần Tài: Đã bao gồm tắm khoáng nóng và công viên nước.',
    'Chốt danh sách khách trước 17h ngày hôm trước.'
  ];

  const baNaNotes = filterTourNotesForTour('Đà Nẵng – Bà Nà Hills', mixedNotes);
  assert.ok(baNaNotes.some((n) => n.includes('dưới 1m')));
  assert.ok(baNaNotes.some((n) => n.includes('cáp treo')));
  assert.ok(baNaNotes.some((n) => n.includes('trước 17h')));
  assert.equal(baNaNotes.some((n) => /Cù Lao Chàm/i.test(n)), false, 'Must exclude Cu Lao Cham note from Ba Na');
  assert.equal(baNaNotes.some((n) => /Núi Thần Tài/i.test(n)), false, 'Must exclude Nui Than Tai note from Ba Na');
  assert.equal(baNaNotes.some((n) => /1\.1\.25/.test(n)), false, 'Must strip version marker 1.1.25');

  const clcNotes = filterTourNotesForTour('Đà Nẵng – Cù Lao Chàm', mixedNotes);
  assert.ok(clcNotes.some((n) => n.includes('cano cao tốc')));
  assert.equal(clcNotes.some((n) => /cáp treo/i.test(n)), false, 'Must exclude Ba Na note from Cu Lao Cham');
});

test('v6.8.28 Landtour [3/8]: normalizeLandtourItemV2 separates Linh Ung (13:30-21:00) vs plain NHS-Hoi An & enforces Rung Dua Can kiem gia', async () => {
  const { normalizeLandtourItemV2 } = await import(modUrl('src', 'views', 'LandtourGridView.js'));

  const linhUng = normalizeLandtourItemV2({
    id: 'lt-lu',
    title: 'Linh Ứng – Ngũ Hành Sơn – Hội An',
    destination: 'Đà Nẵng',
    departure: '16:00–21:00',
    prices: [{ label: 'Người lớn', retailPrice: 600000, agencyPrice: 555000 }]
  });
  assert.equal(linhUng.departure, '13:30–21:00');
  assert.equal(linhUng.tourVariant, 'linh-ung-nhs-hoi-an');
  assert.equal(linhUng.minAgencyPrice, 555000);
  assert.equal(linhUng.isCroppedFromItinerary, true);
  assert.equal(linhUng.coverUrl, 'assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp');

  const plainNhs = normalizeLandtourItemV2({
    id: 'lt-nhs-plain',
    title: 'ĐN – Ngũ Hành Sơn – Hội An',
    destination: 'Đà Nẵng',
    departure: '16:00–21:00',
    prices: [{ label: 'Người lớn', retailPrice: 450000, agencyPrice: 380000 }]
  });
  assert.equal(plainNhs.departure, '16:00–21:00', 'Plain DN - Ngu Hanh Son - Hoi An stays distinct from Linh Ung 13:30');
  assert.equal(plainNhs.tourVariant, 'nhs-hoi-an');

  // Rừng Dừa – Hội An MUST NOT auto-attach 750.000đ when not verified
  const rungDuaUnverified = normalizeLandtourItemV2({
    id: 'lt-rd',
    title: 'Rừng Dừa – Hội An',
    destination: 'Đà Nẵng',
    prices: [{ label: 'Người lớn', retailPrice: 750000, agencyPrice: 750000 }]
  });
  assert.equal(rungDuaUnverified.priceStatus, 'NEEDS_PRICE_CHECK');
  assert.equal(rungDuaUnverified.priceDisplay, 'Cần kiểm giá');
  assert.equal(rungDuaUnverified.minAgencyPrice, null);
  assert.equal(rungDuaUnverified.canBookDirect, false);
  assert.equal(rungDuaUnverified.coverUrl, 'assets/landtour-itineraries/dn-rung-dua-hoi-an.webp');

  // Once explicitly priceVerified === true on File Chuẩn, price opens normally
  const rungDuaVerified = normalizeLandtourItemV2({
    id: 'lt-rd-ok',
    title: 'Rừng Dừa – Hội An',
    priceVerified: true,
    prices: [{ label: 'Người lớn', retailPrice: 650000, agencyPrice: 590000 }]
  });
  assert.equal(rungDuaVerified.priceStatus, 'OK');
  assert.equal(rungDuaVerified.minAgencyPrice, 590000);
  assert.equal(rungDuaVerified.canBookDirect, true);
});

test('v6.8.28 Landtour [4/8]: renderLandtourGridV2 & renderLandtourGridCompact render 6 cards, crop WebP covers, 0 TIMES TRAVEL pink box & Admin cover button', async () => {
  const { renderLandtourGridV2, renderLandtourGridCompact } = await import(modUrl('src', 'views', 'LandtourGridView.js'));
  assert.equal(renderLandtourGridCompact, renderLandtourGridV2, 'Compact alias must match V2 export for BenchmarkHub facade');

  const env = withDom();
  try {
    const items = [
      { id: 'lt-1', title: 'Linh Ứng – Ngũ Hành Sơn – Hội An', destination: 'Đà Nẵng', departure: '16:00–21:00', prices: [{ agencyPrice: 555000 }] },
      { id: 'lt-2', title: 'Đà Nẵng – Bà Nà Hills BÀ NÀ 1.1.25 Khách Việt Nam Khách Quốc tế', destination: 'Đà Nẵng', departure: '08:30–16:00', prices: [{ label: 'Khách Việt Nam (Có Buffet)', agencyPrice: 1270000 }] },
      { id: 'lt-3', title: 'Suối khoáng Núi Thần Tài', destination: 'Đà Nẵng', departure: '08:30–15:30', prices: [{ agencyPrice: 1030000 }] },
      { id: 'lt-4', title: 'Cù Lao Chàm', destination: 'Đà Nẵng', departure: '08:00–15:00', prices: [{ agencyPrice: 540000 }] },
      { id: 'lt-5', title: 'Cố đô Huế', destination: 'Đà Nẵng', departure: '07:30–17:45', prices: [{ agencyPrice: 790000 }] },
      { id: 'lt-6', title: 'Rừng Dừa – Hội An', destination: 'Đà Nẵng', prices: [{ agencyPrice: 750000 }] }
    ];

    const host = env.win.document.createElement('div');
    let selectedId = null;
    let editCoverTourKey = null;

    renderLandtourGridV2(host, items, {
      isAdmin: true,
      onSelect: (norm) => { selectedId = norm.id; },
      onEditCover: (norm) => { editCoverTourKey = norm.tourKey; }
    });

    const cards = host.querySelectorAll('.tt-ltv2-card');
    assert.equal(cards.length, 6);
    assert.equal(host.querySelectorAll('.tt-deal-wm').length, 0, 'Must completely remove large pink TIMES TRAVEL watermark box');

    // Verify top-crop class on itinerary WebP covers
    const imgs = host.querySelectorAll('img.tt-ltv2-thumb-img.is-itinerary-crop');
    assert.equal(imgs.length, 6);
    assert.ok(imgs[0].src.includes('assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp'));
    assert.ok(imgs[5].src.includes('assets/landtour-itineraries/dn-rung-dua-hoi-an.webp'));

    // Verify Rung Dua shows 'Cần kiểm giá' and never 750.000
    assert.ok(cards[5].textContent.includes('Cần kiểm giá'));
    assert.equal(cards[5].textContent.includes('750'), false);

    // Verify Linh Ung shows 13:30–21:00
    assert.ok(cards[0].textContent.includes('13:30–21:00'));

    // Verify Admin cover button stops propagation (doesn't trigger card click)
    const editBtn = cards[1].querySelector('[data-tt-edit-cover="1"]');
    assert.ok(editBtn, 'Admin must see cover edit button');
    editBtn.click();
    assert.equal(editCoverTourKey, 'dn-ba-na-hills');
    assert.equal(selectedId, null, 'Clicking Admin cover button must not open tour detail');

    // Clicking card opens tour detail
    cards[0].click();
    assert.equal(selectedId, 'lt-1');

    // CTV must NOT see Admin cover button
    const ctvHost = env.win.document.createElement('div');
    renderLandtourGridV2(ctvHost, items, { isAdmin: false });
    assert.equal(ctvHost.querySelectorAll('[data-tt-edit-cover="1"]').length, 0);
  } finally {
    await env.restore();
  }
});

test('v6.8.28 Landtour [5/8]: Cover image (coverUrl) is strictly separated from vertical scheduleImageUrl in LandtourDocViewer & LandtourEditor', async () => {
  const { resolveLandtourCoverImage, resolveLandtourItineraryImage, setRuntimeLandtourCoverOverrides } = await import(modUrl('src', 'views', 'LandtourDocViewer.js'));
  const { createLandtourCoverImagePanel } = await import(modUrl('src', 'views', 'LandtourEditor.js'));
  const env = withDom();
  try {
    setRuntimeLandtourCoverOverrides(null);
    const tour = {
      id: 'lt-bana',
      title: 'Đà Nẵng – Bà Nà Hills',
      coverUrl: '',
      scheduleImageUrl: 'https://cdn.timestravel.vn/itineraries/bana-vertical.webp'
    };

    // Initially cover falls back to cropped schedule image
    const initialCover = resolveLandtourCoverImage(tour);
    assert.equal(initialCover.isCroppedFromItinerary, true);
    assert.equal(initialCover.url, 'https://cdn.timestravel.vn/itineraries/bana-vertical.webp');

    // Admin uploads custom cover via createLandtourCoverImagePanel
    const panel = createLandtourCoverImagePanel(tour, {
      isAdmin: true,
      actorEmail: 'admin@timestravel.vn',
      getAdminToken: async () => 'tok-123',
      uploader: async () => ({ ok: true, url: 'https://cdn.timestravel.vn/covers/bana-16x9.webp' }),
      revFactory: () => 'revCover1'
    });
    env.win.document.body.append(panel);

    const fileIn = panel.querySelector('[data-tt-cover-file="1"]');
    const saveBtn = panel.querySelector('[data-tt-cover-save="1"]');
    const fakeFile = new File([new Uint8Array([1, 2, 3])], 'bana-cover.webp', { type: 'image/webp' });
    Object.defineProperty(fileIn, 'files', { value: [fakeFile], configurable: true });
    fileIn.onchange();
    await saveBtn.onclick();

    // Cover updated, vertical scheduleImageUrl untouched!
    assert.equal(tour.coverUrl, 'https://cdn.timestravel.vn/covers/bana-16x9.webp');
    assert.equal(tour.scheduleImageUrl, 'https://cdn.timestravel.vn/itineraries/bana-vertical.webp');
    const updatedCover = resolveLandtourCoverImage(tour);
    assert.equal(updatedCover.isCroppedFromItinerary, false);
    assert.equal(updatedCover.url, 'https://cdn.timestravel.vn/covers/bana-16x9.webp');
    const sched = resolveLandtourItineraryImage(tour);
    assert.equal(sched.url, 'https://cdn.timestravel.vn/itineraries/bana-vertical.webp');

    // CTV sees read-only cover panel
    const ctvPanel = createLandtourCoverImagePanel(tour, { role: 'ctv' });
    assert.equal(ctvPanel.querySelector('[data-tt-cover-upload="1"]'), null);
    assert.ok(ctvPanel.querySelector('[data-tt-cover-readonly="1"]'));
  } finally {
    setRuntimeLandtourCoverOverrides(null);
    await env.restore();
  }
});

test('v6.8.28 Stop Sales [6/8]: renderStopSalesBannerCompact renders 1-2 alerts directly & collapses >=3 alerts to 2 rows + Xem thêm (+N) with full in-place expand', async () => {
  const { renderStopSalesBannerCompact, partitionStopSalesAlerts } = await import(modUrl('src', 'views', 'StopSalesBannerView.js'));
  const env = withDom();
  try {
    // 1 alert -> 1 row, no toggle button
    const host1 = env.win.document.createElement('div');
    let openedHotelId = '';
    renderStopSalesBannerCompact(host1, [
      { id: 'ss-1', hotelId: 'h-sapa', title: 'DELA COUPOLE SAPA', stopDates: '18–31/12/2026', active: true }
    ], {
      onSelectHotel: (hid) => { openedHotelId = hid; }
    });
    const rows1 = host1.querySelectorAll('.tt-stopv2-row');
    assert.equal(rows1.length, 1);
    assert.ok(rows1[0].textContent.includes('STOP SALES'));
    assert.ok(rows1[0].textContent.includes('DELA COUPOLE SAPA'));
    assert.ok(rows1[0].textContent.includes('18–31/12/2026'));
    assert.ok(rows1[0].textContent.includes('Xem khách sạn'));
    assert.equal(host1.querySelector('[data-tt-stop-toggle="1"]').hidden, true);
    rows1[0].click();
    assert.equal(openedHotelId, 'h-sapa', 'Tapping the compact Stop Sales row must open the hotel');

    // 4 active alerts + 1 inactive -> 2 rows + 'Xem thêm (+2)' -> click expands to all 4 -> click collapses back
    const alerts4 = [
      { id: 'ss-1', hotelId: 'h-1', title: 'DELA COUPOLE SAPA', stopDates: '18–31/12/2026', active: true },
      { id: 'ss-2', hotelId: 'h-2', title: 'RADISSON BLU PHÚ QUỐC', stopDates: '24–25/12/2026', active: true },
      { id: 'ss-3', hotelId: 'h-3', title: 'M VILLAGE PREMIER ĐÀ NẴNG', stopDates: '30/12/2026–02/01/2027', active: true },
      { id: 'ss-4', hotelId: 'h-4', title: 'BLISS HỘI AN', stopDates: '01–03/01/2027', active: true },
      { id: 'ss-off', hotelId: 'h-off', title: 'EXPIRED HOTEL', stopDates: '01/01/2025', active: false }
    ];

    const part = partitionStopSalesAlerts(alerts4);
    assert.equal(part.total, 4);
    assert.equal(part.visible.length, 2);
    assert.equal(part.hiddenCount, 2);

    const host4 = env.win.document.createElement('div');
    renderStopSalesBannerCompact(host4, alerts4, {
      onSelectHotel: (hid) => { openedHotelId = hid; }
    });
    assert.equal(host4.querySelectorAll('.tt-stopv2-row').length, 2);
    const toggle = host4.querySelector('[data-tt-stop-toggle="1"]');
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.textContent, 'Xem thêm (+2)');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');

    // Expand in place -> all 4 visible, 0 active events lost
    toggle.click();
    assert.equal(host4.querySelectorAll('.tt-stopv2-row').length, 4);
    assert.equal(toggle.textContent, 'Thu gọn');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(host4.textContent.includes('BLISS HỘI AN'));
    assert.equal(host4.textContent.includes('EXPIRED HOTEL'), false);

    // Clicking expanded 4th row opens h-4
    host4.querySelectorAll('.tt-stopv2-row')[3].click();
    assert.equal(openedHotelId, 'h-4');

    // Collapse back to 2 rows
    toggle.click();
    assert.equal(host4.querySelectorAll('.tt-stopv2-row').length, 2);
    assert.equal(toggle.textContent, 'Xem thêm (+2)');
  } finally {
    await env.restore();
  }
});

test('v6.8.28 CSS [7/8]: assets/prompt4.css contains scoped .tt-ltv2-* (3-col Desktop / horizontal 90-110px Mobile) and .tt-stopv2-* (#fff7f5, 42px Desktop / 52px Mobile)', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.css'), 'utf8');
  assert.ok(css.includes('.tt-ltv2-grid'));
  assert.ok(css.includes('grid-template-columns:repeat(3, minmax(0, 1fr))'));
  assert.ok(css.includes('object-position:top center'));
  assert.ok(css.includes('.tt-ltv2-thumb') && css.includes('height:136px'));
  assert.ok(css.includes('flex-direction:row') && css.includes('width:98px') && css.includes('width:90px'));
  assert.ok(css.includes('.tt-stopv2-row') && css.includes('background:#fff7f5'));
  assert.ok(css.includes('min-height:42px') && css.includes('min-height:52px'));
});

test('v6.8.28 Policy [8/8]: Zero Unicode Emoji across all W1C owned files', () => {
  const owned = [
    ['src', 'views', 'LandtourGridView.js'],
    ['src', 'views', 'StopSalesBannerView.js'],
    ['src', 'views', 'LandtourDocViewer.js'],
    ['src', 'views', 'LandtourEditor.js'],
    ['assets', 'prompt4.css'],
    ['tests', 'v6828_landtour_stopsales.test.cjs']
  ];
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const parts of owned) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    // Only check the newly added CSS section in prompt4.css (pre-existing legacy comments may exist elsewhere)
    const slice = parts[0] === 'assets' ? src.slice(src.indexOf('v6.8.28 (BATCH1')) : src;
    assert.equal(emojiRx.test(slice), false, `Disallowed Emoji in ${parts.join('/')}`);
  }
});
