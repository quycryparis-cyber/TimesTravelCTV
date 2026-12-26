'use strict';

/**
 * v6.11.4 (The 27 — #4 / T27-M04 Landtour Anti-Fallback & Card Guest Group Label):
 * 1) LandtourDocViewer.js:
 *    - Hard-locks resolveTourDocSource against falling back to MASTER_DN_DOC_ID (or stale master docSource/docUrl)
 *      when a tour is canonical (LANDTOUR_DN_CHUAN_MOI / sourceGid=878309545), PENDING_UPDATE, or has an empty/invalid
 *      scheduleImageUrl / itineraryImageUrl column.
 *    - Displays polite "Lịch trình đang cập nhật" notice instead of opening wrong Ba Na PDF or wrong tour image.
 *    - Keeps legacy non-canonical tours backward-compatible.
 * 2) LandtourPricingSchema.js (Wave 0 contract verification):
 *    - normalizeCanonicalLandtourBlocks cleanly separates Rừng Dừa A118 "Phụ thu đón tiễn..." from KHÔNG BAO GỒM
 *      into GHI CHÚ & LƯU Ý while preserving verbatim includes & deduplicating notes.
 * 3) LandtourGridView.js:
 *    - Card "Giá CTV từ ..." skips free 0đ rows, picks lowest positive price row, and renders concise guest-group label
 *      right next to the price (e.g. "Giá CTV từ 540.000đ (Đón tại cảng · Người lớn VN)").
 * 4) Static Hygiene: Zero Unicode Emoji, Zero CDN, Zero Ops/VisualEditor imports across owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = resolveRepo();
const { Window } = loadHappyDom();
const MASTER_DN_DOC_ID = '1_uk4Ce6_X--EIvvJOzI9FOU7HIgYe8pwZLkcmHwih5w';

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  for (const k of keys) {
    if (k === 'requestAnimationFrame') setG(k, (cb) => setTimeout(cb, 0));
    else if (k === 'window') setG(k, win);
    else setG(k, win[k]);
  }
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.happyDOM?.close?.(); } catch (_) {}
      try { win.close?.(); } catch (_) {}
    }
  };
}

test('v6.11.4 [1/6] LandtourDocViewer.resolveTourDocSource: hard lock blocks MASTER_DN_DOC_ID fallback on canonical, PENDING_UPDATE & empty image columns', async () => {
  const {
    resolveTourDocSource,
    resolveLandtourItineraryImage
  } = await import(repoFileUrl('src', 'views', 'LandtourDocViewer.js'));

  const blockedFixtures = [
    {
      name: 'Canonical LANDTOUR_DN_CHUAN_MOI with legacy shortDesc trigger',
      tour: {
        id: 'lt-edd626bd7a73',
        canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
        sourceGid: '878309545',
        title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
        shortDesc: 'NGŨ HÀNH SƠN 1.1.26',
        scheduleImageUrl: '',
        itineraryImageStatus: 'PENDING_UPDATE'
      }
    },
    {
      name: 'Canonical sourceGid=878309545 with stale MASTER_DN_DOC_ID docSource',
      tour: {
        id: 'lt-53e9fce8a4ed',
        sourceGid: '878309545',
        title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
        shortDesc: 'BÀ NÀ 1.1.25',
        scheduleImageUrl: '',
        docSource: {
          sourceType: 'GOOGLE_DOC',
          originDocId: MASTER_DN_DOC_ID,
          mirrorDocId: MASTER_DN_DOC_ID,
          fallbackPreviewUrl: `https://docs.google.com/document/d/${MASTER_DN_DOC_ID}/preview`
        }
      }
    },
    {
      name: 'PENDING_UPDATE tour with stale MASTER_DN_DOC_ID docUrl',
      tour: {
        id: 'lt-pending-custom',
        title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
        shortDesc: 'BÀ NÀ 1.1.25',
        itineraryImageStatus: 'PENDING_UPDATE',
        docUrl: `https://docs.google.com/document/d/${MASTER_DN_DOC_ID}/edit`
      }
    },
    {
      name: 'Tour with explicitly empty scheduleImageUrl column',
      tour: {
        id: 'lt-empty-sched',
        title: 'ĐN – NGŨ HÀNH SƠN – HỘI AN',
        shortDesc: 'NGŨ HÀNH SƠN 1.1.26',
        scheduleImageUrl: ''
      }
    },
    {
      name: 'Tour with explicitly empty itineraryImageUrl column',
      tour: {
        id: 'lt-empty-itin',
        title: 'ĐN – BÀ NÀ HILLS',
        shortDesc: 'BÀ NÀ 1.1.25',
        itineraryImageUrl: '   '
      }
    },
    {
      name: 'Tour with non-URL placeholder text in itineraryImageUrl',
      tour: {
        id: 'lt-text-itin',
        title: 'ĐN – NGŨ HÀNH SƠN – HỘI AN',
        shortDesc: 'NGŨ HÀNH SƠN 1.1.26',
        itineraryImageUrl: 'Đang cập nhật ảnh đúng tour'
      }
    }
  ];

  for (const fx of blockedFixtures) {
    const docRes = resolveTourDocSource(fx.tour);
    assert.equal(docRes.status, 'NO_LINK', `${fx.name}: must return NO_LINK`);
    assert.equal(docRes.docSource, null, `${fx.name}: docSource must be null (NEVER MASTER_DN_DOC_ID)`);
    assert.equal(resolveLandtourItineraryImage(fx.tour, null), null, `${fx.name}: must NOT attach another tour pilot image`);
  }

  // Backward compatibility: legacy non-canonical tour without image column still resolves legacy Master Doc
  const legacyRes = resolveTourDocSource({
    id: 'lt-legacy-nhs',
    title: 'ĐN – NGŨ HÀNH SƠN – HỘI AN',
    shortDesc: 'NGŨ HÀNH SƠN 1.1.26'
  });
  assert.equal(legacyRes.status, 'OK');
  assert.equal(legacyRes.docSource?.originDocId, MASTER_DN_DOC_ID);
});

test('v6.11.4 [2/6] LandtourDocViewer.mountLandtourDocViewer: shows polite "Lịch trình đang cập nhật" instead of Ba Na PDF when itinerary image is missing or fails to load', async (t) => {
  const dom = mountDom({ width: 390, height: 844 });
  t.after(dom.cleanup);

  const {
    mountLandtourDocViewer,
    clearLandtourBookingDraftsForTest
  } = await import(repoFileUrl('src', 'views', 'LandtourDocViewer.js'));
  clearLandtourBookingDraftsForTest();
  t.after(clearLandtourBookingDraftsForTest);

  // Case A: Canonical NHS PENDING_UPDATE with legacy Ba Na trigger text
  const hostPending = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostPending);
  const hPending = mountLandtourDocViewer(hostPending, {
    id: 'lt-edd626bd7a73',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
    shortDesc: 'BÀ NÀ 1.1.25',
    scheduleImageUrl: '',
    itineraryImageStatus: 'PENDING_UPDATE',
    prices: [{ label: 'Người lớn Việt Nam', retailPrice: 550000, agencyPrice: 500000 }]
  }, { useItineraryImage: true });

  assert.equal(hPending.status, 'PENDING_IMAGE');
  assert.equal(hPending.mode, 'pending_image');
  assert.ok(hostPending.querySelector('[data-tt-itinerary-pending="1"]'));
  assert.match(hostPending.textContent, /Lịch trình đang cập nhật/);
  assert.equal(hostPending.querySelector('img'), null, 'Must NOT render wrong tour <img>');
  assert.equal(hostPending.querySelector('iframe'), null, 'Must NOT render MASTER_DN_DOC_ID iframe');
  assert.equal(hostPending.innerHTML.includes(MASTER_DN_DOC_ID), false, 'Must NEVER reference MASTER_DN_DOC_ID');
  assert.ok(hostPending.querySelector('[data-tt-lt-booking-bar="1"]'), 'Booking bar must remain usable');
  hPending.destroy();

  // Case B: Non-canonical tour with explicitly empty itineraryImageUrl
  const hostEmptyCol = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostEmptyCol);
  const hEmptyCol = mountLandtourDocViewer(hostEmptyCol, {
    id: 'lt-empty-col',
    title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
    shortDesc: 'NGŨ HÀNH SƠN 1.1.26',
    itineraryImageUrl: '',
    prices: [{ label: 'Người lớn', retailPrice: 550000, agencyPrice: 500000 }]
  }, { useItineraryImage: true });
  assert.equal(hEmptyCol.status, 'PENDING_IMAGE');
  assert.match(hostEmptyCol.textContent, /Lịch trình đang cập nhật/);
  assert.equal(hostEmptyCol.innerHTML.includes(MASTER_DN_DOC_ID), false);
  hEmptyCol.destroy();

  // Case C: Canonical tour with valid URL whose <img> fails to load (onerror) -> shows "Lịch trình đang cập nhật", NEVER MASTER_DN_DOC_ID PDF
  const hostErr = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostErr);
  const hErr = mountLandtourDocViewer(hostErr, {
    id: 'lt-53e9fce8a4ed',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    shortDesc: 'BÀ NÀ 1.1.25',
    scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp',
    prices: [{ label: 'Người lớn Việt Nam', retailPrice: 1320000, agencyPrice: 1270000 }]
  }, { useItineraryImage: true });
  assert.equal(hErr.status, 'IMAGE_READY');
  const img = hostErr.querySelector('img.tt-lt-itinerary-img');
  assert.ok(img);
  img.onerror();
  assert.equal(hostErr.querySelector('iframe'), null, 'img.onerror on canonical tour must NOT fallback to PDF iframe');
  assert.equal(hostErr.innerHTML.includes(MASTER_DN_DOC_ID), false);
  assert.match(hostErr.textContent, /Lịch trình đang cập nhật/);
  hErr.destroy();
});

test('v6.11.4 [3/6] LandtourPricingSchema.normalizeCanonicalLandtourBlocks: separates Rừng Dừa A118 pickup surcharge out of excludes into notes', async () => {
  const {
    normalizeCanonicalLandtourBlocks,
    isLandtourPickupSurchargeLine
  } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));

  assert.equal(isLandtourPickupSurchargeLine('• Phụ thu đón tiễn ngoài khu vực trung tâm Đà Nẵng: 100.000đ/lượt'), true);
  assert.equal(isLandtourPickupSurchargeLine('Phụ thu đón tiễn khu vực Sơn Trà, Hòa Hải'), true);
  assert.equal(isLandtourPickupSurchargeLine('• Chi phí thang máy Ngũ Hành Sơn (nếu quý khách có nhu cầu sử dụng).'), false);
  assert.equal(isLandtourPickupSurchargeLine('• Chi phí cá nhân ngoài chương trình'), false);

  const rungDuaA118 = {
    id: 'lt-59259559f13a',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'NGŨ HÀNH SƠN – RỪNG DỪA BẢY MẪU – PHỐ CỔ HỘI AN',
    includes: '\u2022 Xe du lịch đưa đón theo chương trình\n\u2022 Thuyền thúng Rừng Dừa Bảy Mẫu',
    excludes: [
      '\u2022 Chi phí thang máy Ngũ Hành Sơn (nếu quý khách có nhu cầu sử dụng).',
      '\u2022 Chi phí cá nhân và đồ uống ngoài chương trình.',
      '\u2022 Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/khách.'
    ].join('\n'),
    notes: '\u2022 Trẻ em dưới 1 tuổi: miễn phí.\n\u2022 Lịch trình có thể linh hoạt theo thời tiết.',
    childPolicy: '\u2022 Stale duplicate child policy',
    surcharges: '\u2022 Stale duplicate surcharge'
  };

  const blocks = normalizeCanonicalLandtourBlocks(rungDuaA118);
  assert.equal(blocks.isCanonicalSource, true);
  assert.deepEqual(blocks.childPolicy, []);
  assert.deepEqual(blocks.surcharges, []);
  assert.equal(blocks.excludes.length, 2);
  assert.ok(blocks.excludes.every((ln) => !/^Phụ thu đón tiễn/i.test(ln)), 'Rừng Dừa A118 pickup surcharge must be removed from excludes');
  assert.ok(
    blocks.notes.some((ln) => ln === 'Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/khách.'),
    'Rừng Dừa A118 pickup surcharge must appear in notes (Ghi chú & lưu ý)'
  );
  assert.equal(blocks.notes.length, 3);

  // Deduplication check when the exact same pickup surcharge is already present in notes
  const dupRes = normalizeCanonicalLandtourBlocks({
    ...rungDuaA118,
    notes: `${rungDuaA118.notes}\n\u2022 Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/khách.`
  });
  assert.equal(
    dupRes.notes.filter((ln) => /Phụ thu đón tiễn/i.test(ln)).length,
    1,
    'Moved pickup surcharge must not duplicate existing identical note'
  );
});

test('v6.11.4 [4/6] LandtourGridView.normalizeLandtourItemV2 & formatCompactLandtourGuestGroupLabel: skips 0đ free rows and labels lowest positive guest group', async () => {
  const {
    normalizeLandtourItemV2,
    formatCompactLandtourGuestGroupLabel
  } = await import(repoFileUrl('src', 'views', 'LandtourGridView.js'));

  assert.equal(
    formatCompactLandtourGuestGroupLabel({ label: 'Đón tại cảng · Người lớn Việt Nam', condition: 'Trên 9 tuổi' }),
    'Đón tại cảng · Người lớn VN'
  );
  assert.equal(
    formatCompactLandtourGuestGroupLabel({ label: 'Đón tại cảng · Trẻ em Việt Nam', condition: '1–<4 tuổi · 50% giá NL' }),
    'Đón tại cảng · Trẻ em VN · 1–<4 tuổi'
  );
  assert.equal(
    formatCompactLandtourGuestGroupLabel({ label: 'Trẻ em Việt Nam', condition: '1–1,4m' }),
    'Trẻ em VN · 1–1,4m'
  );
  assert.equal(
    formatCompactLandtourGuestGroupLabel({ label: 'Em bé Việt Nam', condition: '1–4 tuổi · Có ghế và nước trên xe' }),
    'Em bé VN · 1–4 tuổi'
  );

  // 1) Cù Lao Chàm (adult options + free 0đ infant) -> 540.000đ (Đón tại cảng · Người lớn VN), NEVER 0đ
  const clcAdult = normalizeLandtourItemV2({
    id: 'lt-clc-adult',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – CÙ LAO CHÀM',
    destination: 'Đà Nẵng',
    departure: '08h00 – 15h00',
    scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-cu-lao-cham.webp',
    prices: [
      { label: 'Đón tại Đà Nẵng · Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 650000, agencyPrice: 600000 },
      { label: 'Đón tại cảng · Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 590000, agencyPrice: 540000 },
      { label: 'Đón tại cảng · Người lớn quốc tế', condition: 'Trên 9 tuổi', retailPrice: 690000, agencyPrice: 640000 },
      { label: 'Em bé', condition: 'Dưới 1 tuổi', retailPrice: 0, agencyPrice: 0, isFree: true }
    ]
  });
  assert.equal(clcAdult.minAgencyPrice, 540000);
  assert.equal(clcAdult.minAgencyPriceGuestLabel, 'Đón tại cảng · Người lớn VN');
  assert.match(clcAdult.priceDisplay, /^540\.000\s*[đ₫]$/);
  assert.match(clcAdult.priceDisplayWithGuest, /^540\.000\s*[đ₫] \(Đón tại cảng · Người lớn VN\)$/);

  // 2) Bà Nà Hills (Em bé 0đ skipped -> lowest positive is Trẻ em VN 1–1,4m = 1.060.000đ)
  const baNa = normalizeLandtourItemV2({
    id: 'lt-53e9fce8a4ed',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    departure: '08h30 – 16h00',
    scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp',
    prices: [
      { label: 'Người lớn Việt Nam', retailPrice: 1320000, agencyPrice: 1270000 },
      { label: 'Người lớn quốc tế', retailPrice: 1370000, agencyPrice: 1320000 },
      { label: 'Trẻ em Việt Nam', condition: '1–1,4m', retailPrice: 1110000, agencyPrice: 1060000 },
      { label: 'Trẻ em quốc tế', condition: '1–1,4m', retailPrice: 1150000, agencyPrice: 1100000 },
      { label: 'Em bé', condition: 'Dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true }
    ]
  });
  assert.equal(baNa.minAgencyPrice, 1060000);
  assert.equal(baNa.minAgencyPriceGuestLabel, 'Trẻ em VN · 1–1,4m');

  // 3) Free-only tour MUST NEVER display 0đ as "Giá CTV từ"
  const freeOnly = normalizeLandtourItemV2({
    id: 'lt-free-only',
    title: 'TOUR CHỈ CÓ DÒNG MIỄN PHÍ',
    destination: 'Đà Nẵng',
    prices: [
      { label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true }
    ]
  });
  assert.equal(freeOnly.minAgencyPrice, null);
  assert.equal(freeOnly.priceStatus, 'CONTACT');
  assert.equal(freeOnly.priceDisplay, 'Liên hệ');
  assert.equal(freeOnly.minAgencyPriceGuestLabel, '');
});

test('v6.11.4 [5/6] LandtourGridView.renderLandtourGridV2 DOM: renders guest-group label beside "Giá CTV từ ..." and never uses 0đ', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { renderLandtourGridV2 } = await import(repoFileUrl('src', 'views', 'LandtourGridView.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const tours = [
    {
      id: 'lt-clc-card',
      canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
      sourceGid: '878309545',
      title: 'ĐÀ NẴNG – CÙ LAO CHÀM',
      destination: 'Đà Nẵng',
      departure: '08h00 – 15h00',
      scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-cu-lao-cham.webp',
      prices: [
        { label: 'Đón tại Đà Nẵng · Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 650000, agencyPrice: 600000 },
        { label: 'Đón tại cảng · Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 590000, agencyPrice: 540000 },
        { label: 'Em bé', condition: 'Dưới 1 tuổi', retailPrice: 0, agencyPrice: 0, isFree: true }
      ],
      active: true
    },
    {
      id: 'lt-bana-card',
      canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
      sourceGid: '878309545',
      title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
      destination: 'Đà Nẵng',
      departure: '08h30 – 16h00',
      scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp',
      prices: [
        { label: 'Người lớn Việt Nam', retailPrice: 1320000, agencyPrice: 1270000 },
        { label: 'Trẻ em Việt Nam', condition: '1–1,4m', retailPrice: 1110000, agencyPrice: 1060000 },
        { label: 'Em bé', condition: 'Dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true }
      ],
      active: true
    },
    {
      id: 'lt-free-only-card',
      title: 'TOUR TEST FREE ONLY',
      destination: 'Đà Nẵng',
      prices: [{ label: 'Em bé', retailPrice: 0, agencyPrice: 0, isFree: true }],
      active: true
    },
    {
      id: 'lt-rd-unverified-card',
      title: 'RỪNG DỪA – HỘI AN',
      destination: 'Đà Nẵng',
      prices: [{ label: 'Người lớn', retailPrice: 800000, agencyPrice: 750000 }],
      active: true
    }
  ];

  renderLandtourGridV2(host, tours);

  const clcCard = host.querySelector('[data-tt-entity-id="lt-clc-card"]');
  assert.ok(clcCard);
  const clcPriceWrap = clcCard.querySelector('.tt-ltv2-price-wrap');
  assert.match(clcPriceWrap.textContent.trim(), /^Giá CTV từ 540\.000\s*[đ₫] \(Đón tại cảng · Người lớn VN\)$/);
  assert.equal(clcCard.querySelector('[data-tt-lt-price-guest="1"]')?.textContent, '(Đón tại cảng · Người lớn VN)');

  const baNaCard = host.querySelector('[data-tt-entity-id="lt-bana-card"]');
  assert.ok(baNaCard);
  const baNaPriceWrap = baNaCard.querySelector('.tt-ltv2-price-wrap');
  assert.match(baNaPriceWrap.textContent.trim(), /^Giá CTV từ 1\.060\.000\s*[đ₫] \(Trẻ em VN · 1–1,4m\)$/);
  assert.doesNotMatch(baNaPriceWrap.textContent, /\b0\s*[đ₫]/, 'Must NEVER show 0đ as Giá CTV từ');

  const freeCard = host.querySelector('[data-tt-entity-id="lt-free-only-card"]');
  assert.ok(freeCard);
  assert.match(freeCard.querySelector('.tt-ltv2-price-wrap').textContent, /Liên hệ/);
  assert.equal(freeCard.querySelector('[data-tt-lt-price-guest="1"]'), null);
  assert.doesNotMatch(freeCard.querySelector('.tt-ltv2-price-wrap').textContent, /\b0\s*[đ₫]/);

  const rdCard = host.querySelector('[data-tt-entity-id="lt-rd-unverified-card"]');
  assert.ok(rdCard);
  assert.match(rdCard.querySelector('.tt-ltv2-price-wrap').textContent, /Cần kiểm giá/);
  assert.equal(rdCard.querySelector('[data-tt-lt-price-guest="1"]'), null);
});

test('v6.11.4 [6/6] Static hygiene: Zero Unicode Emoji, Zero external CDN & Zero Ops/VisualEditor imports across owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  const forbiddenImportRx = /(?:from\s+['"][^'"]*(?:\/ops\/|VisualEditor|views\/ve\/|LoyaltyAdminPanel)|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor|views\/ve\/|LoyaltyAdminPanel))/i;

  const ownedFiles = [
    ['src', 'views', 'LandtourDocViewer.js'],
    ['src', 'views', 'LandtourGridView.js'],
    ['tests', 'v6114_t27_m04_landtour.test.cjs']
  ];

  for (const parts of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    const emojiHit = src.match(emojiRx);
    assert.equal(emojiHit, null, `Disallowed Unicode Emoji "${emojiHit?.[0]}" in ${parts.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${parts.join('/')}`);
    if (parts[0] === 'src') {
      assert.equal(forbiddenImportRx.test(src), false, `Disallowed Ops/VisualEditor import in ${parts.join('/')}`);
    }
  }
});
