'use strict';
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = __pHappyDom();

function withDomWindow(url, fn) {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });
  return Promise.resolve()
    .then(() => fn(win))
    .finally(() => {
      Object.assign(globalThis, prev);
      win.close();
    });
}

// 1. VoucherCatalogManager — Truthfulness & CTV expiry/pause hiding
test('v6.7 [1] VoucherCatalogManager: CTV hides PAUSED_ERROR and EXPIRED hotels even when manually included; valid CONTACT_SALES remains visible', async () => {
  const {
    isHotelExpiredOrPausedForCtv,
    isHotelInVoucherCatalog,
    filterVoucherCatalogHotels
  } = await import(__pUrl('src', 'utils', 'VoucherCatalogManager.js'));

  const today = '2026-12-20';
  const hActive = { id: 'h-act', hotelName: 'Resort A', specialTypes: ['commit'], minPrice: 2200000, status: 'PUBLISHED' };
  const hManual = { id: 'h-man', hotelName: 'Resort B', specialTypes: [], minPrice: 1800000, status: 'PUBLISHED' };
  const hContact = { id: 'h-cs', hotelName: 'Resort C', specialTypes: [], pricingStatus: 'CONTACT_SALES', status: 'PUBLISHED' };
  const hPaused = { id: 'h-pause', hotelName: 'Resort Paused', specialTypes: ['voucher'], status: 'PAUSED_ERROR', minPrice: 2000000 };
  const hExpired = { id: 'h-exp', hotelName: 'Resort Expired', specialTypes: [], pw: [{ p: 1900000, f: '2025-01-01', t: '2025-12-31' }], status: 'PUBLISHED' };

  assert.equal(isHotelExpiredOrPausedForCtv(hActive, today), false);
  assert.equal(isHotelExpiredOrPausedForCtv(hContact, today), false);
  assert.equal(isHotelExpiredOrPausedForCtv(hPaused, today), true);
  assert.equal(isHotelExpiredOrPausedForCtv(hExpired, today), true);

  const cfg = { includedIds: ['h-man', 'h-cs', 'h-pause', 'h-exp'], excludedIds: [] };
  const ctvList = filterVoucherCatalogHotels([hActive, hManual, hContact, hPaused, hExpired], cfg, { isStaff: false, nowDate: today });
  assert.deepEqual(ctvList.map(h => h.id), ['h-act', 'h-man', 'h-cs']);

  const staffList = filterVoucherCatalogHotels([hActive, hManual, hContact, hPaused, hExpired], cfg, { isStaff: true, nowDate: today });
  assert.deepEqual(staffList.map(h => h.id), ['h-act', 'h-man', 'h-cs', 'h-pause', 'h-exp']);

  assert.equal(isHotelInVoucherCatalog(hPaused, cfg, { isStaff: false, nowDate: today }), false);
  assert.equal(isHotelInVoucherCatalog(hExpired, cfg, { isStaff: false, nowDate: today }), false);
});

// 2. VoucherCatalogManager — Excluded hides native & resolveVoucherBadgeLabel truthfulness
test('v6.7 [2] VoucherCatalogManager: excludedIds hides native hotel and resolveVoucherBadgeLabel NEVER fabricates Commit/Voucher', async () => {
  const { isHotelInVoucherCatalog, resolveVoucherBadgeLabel } = await import(__pUrl('src', 'utils', 'VoucherCatalogManager.js'));

  const hNative = { id: 'h-bliss', hotelName: 'Bliss Hội An', specialTypes: ['voucher', 'commit'], status: 'PUBLISHED', minPrice: 2500000 };
  const hManual = { id: 'h-plain', hotelName: 'Khách sạn Bổ Sung', specialTypes: [], status: 'PUBLISHED', minPrice: 1500000 };
  const hTop = { id: 'h-top', hotelName: 'Top Acc', specialTypes: ['top_account'], status: 'PUBLISHED', minPrice: 2000000 };

  assert.equal(isHotelInVoucherCatalog(hNative, { includedIds: [], excludedIds: ['h-bliss'] }, { isStaff: true }), false);
  assert.equal(resolveVoucherBadgeLabel(hNative), 'Voucher · Commit');
  assert.equal(resolveVoucherBadgeLabel(hTop), 'Ưu đãi riêng');
  assert.equal(resolveVoucherBadgeLabel(hManual), '', 'Manually included hotel without specialTypes must return empty badge string');
});

// 3. BenchmarkHub Voucher/Commit pane — 4-point sync, KHU VỰC KHÁC, no fabricated badge, RBAC gate
test('v6.7 [3] BenchmarkHub Voucher/Commit: unified counts, KHU VỰC KHÁC group, zero fabricated Commit/Voucher badge, RBAC button gate', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    win.innerWidth = 1280;
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const stateEvents = [];
    const hotels = [
      { id: 'h-north', hotelName: 'Silk Path Sapa', area: 'Miền Bắc', province: 'Sa Pa', specialTypes: ['commit'], minPrice: 2100000, status: 'PUBLISHED' },
      { id: 'h-manual-other', hotelName: 'InterContinental Quốc Tế', area: 'Khác', province: 'Phú Yên', specialTypes: [], pricingStatus: 'CONTACT_SALES', status: 'PUBLISHED' },
      { id: 'h-excluded', hotelName: 'Bliss Hội An', gid: '1112921349', area: 'Miền Trung', province: 'Quảng Nam', specialTypes: ['voucher'], minPrice: 2500000, status: 'PUBLISHED' },
      { id: 'h-paused', hotelName: 'Paused Hotel', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['voucher'], status: 'PAUSED_ERROR', minPrice: 1800000 }
    ];

    const hub = createBenchmarkHub(host, {
      canManageVoucherCatalog: false,
      onStateChange: (s) => stateEvents.push(s)
    });
    hub.setData({
      hotels,
      siteContent: {
        design: { voucherCatalog: { includedIds: ['h-manual-other'], excludedIds: ['h-excluded'] } },
        deals: [], inventory: [], landtours: [], tickets: []
      }
    });
    hub.setTab('voucher');

    // CTV sees exactly 2 hotels (h-north + h-manual-other); h-excluded & h-paused hidden
    const lastState = stateEvents[stateEvents.length - 1];
    assert.equal(lastState.counts.voucher, 2);
    const leftIds = [...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')].map(n => n.getAttribute('data-tt-hotel-card'));
    assert.deepEqual(leftIds.sort(), ['h-manual-other', 'h-north']);

    // KHU VỰC KHÁC group exists and manual hotel does NOT have fabricated Commit / Voucher text
    const rightText = host.querySelector('.tt-split-right').textContent;
    assert.match(rightText, /KHU VỰC KHÁC \(1\)/);
    const manualRow = host.querySelector('.tt-vc-row[data-tt-entity-id="h-manual-other"]');
    assert.ok(manualRow, 'Manually included hotel must render in right summary pane');
    assert.doesNotMatch(manualRow.textContent, /\bCommit\b|\bVoucher\b/, 'Must never fabricate Commit or Voucher label');
    assert.match(manualRow.textContent, /Chưa hiện bảng giá/);

    // RBAC: CTV must NOT see "Chỉnh danh mục" button
    assert.equal(host.querySelector('[data-tt-voucher-manage]'), null);

    // setAllotmentCount keeps synchronized voucher count = 2
    hub.setAllotmentCount(3);
    assert.equal(stateEvents[stateEvents.length - 1].counts.voucher, 2);
  });
});

// 4. BenchmarkHub Voucher Catalog Modal — Search, Toggle, Cancel (no mutation) & Save
test('v6.7 [4] BenchmarkHub Chỉnh danh mục modal: Cancel preserves data, Save invokes onSaveVoucherCatalog and updates UI', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    win.innerWidth = 1280;
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const savedPayloads = [];
    const hotels = [
      { id: 'h-1', hotelName: 'Wyndham Grand Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], minPrice: 1850000, status: 'PUBLISHED' },
      { id: 'h-2', hotelName: 'Furama Resort Đà Nẵng', area: 'Miền Trung', province: 'Đà Nẵng', specialTypes: [], minPrice: 3200000, status: 'PUBLISHED' }
    ];

    const hub = createBenchmarkHub(host, {
      canManageVoucherCatalog: () => true,
      onSaveVoucherCatalog: async (payload) => {
        savedPayloads.push(payload);
        return { ok: true, voucherCatalog: payload };
      }
    });
    hub.setData({
      hotels,
      siteContent: { design: { voucherCatalog: { includedIds: [], excludedIds: [] } }, deals: [], inventory: [], landtours: [], tickets: [] }
    });
    hub.setTab('voucher');

    const manageBtn = host.querySelector('[data-tt-voucher-manage]');
    assert.ok(manageBtn, 'Authorized staff must see Chỉnh danh mục button');
    assert.equal(manageBtn.textContent, 'Chỉnh danh mục');

    // Open modal, toggle h-2, then click Cancel -> must NOT save or mutate
    manageBtn.click();
    let dlg = win.document.getElementById('tt-voucher-catalog-dialog');
    assert.ok(dlg);
    const searchIn = dlg.querySelector('.tt-vc-mgr-search');
    searchIn.value = 'da nang';
    searchIn.oninput();
    assert.equal(dlg.querySelectorAll('.tt-vc-mgr-row').length, 1);
    dlg.querySelector('[data-vc-toggle="h-2"]').click();
    dlg.querySelector('[data-vc-action="cancel"]').click();
    assert.equal(savedPayloads.length, 0);
    assert.equal(host.querySelectorAll('.tt-vc-row').length, 1);

    // Re-open modal, add h-2 and hide h-1, then Save
    host.querySelector('[data-tt-voucher-manage]').click();
    dlg = win.document.getElementById('tt-voucher-catalog-dialog');
    dlg.querySelector('[data-vc-toggle="h-2"]').click();
    dlg.querySelector('[data-vc-toggle="h-1"]').click();
    await dlg.querySelector('[data-vc-action="save"]').click();

    assert.equal(savedPayloads.length, 1);
    assert.deepEqual(savedPayloads[0], { includedIds: ['h-2'], excludedIds: ['h-1'] });
    const afterIds = [...host.querySelectorAll('.tt-vc-row')].map(n => n.getAttribute('data-tt-entity-id'));
    assert.deepEqual(afterIds, ['h-2']);
  });
});

// 5. Mobile 5 priority hotels respected EXCEPT when in excludedIds
test('v6.7 [5] BenchmarkHub Mobile Voucher: 5 priority hotels stay pinned unless explicitly in excludedIds', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    win.innerWidth = 390;
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const hotels = [
      { id: 'h-bliss', gid: '1112921349', hotelName: 'Bliss Hội An Beach Resort & Wellness', area: 'Miền Trung', province: 'Quảng Nam', specialTypes: ['voucher'], minPrice: 2530000 },
      { id: 'h-rad-pq', gid: '959729455', hotelName: 'Radisson Blu Resort Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], minPrice: 2430000 },
      { id: 'h-sapa', hotelName: 'Silk Path Grand Sapa', area: 'Miền Bắc', province: 'Sa Pa', specialTypes: ['commit'], minPrice: 2100000 }
    ];

    const hub = createBenchmarkHub(host, {});
    hub.setData({
      hotels,
      siteContent: { design: { voucherCatalog: { includedIds: [], excludedIds: ['h-bliss'] } }, deals: [], inventory: [], landtours: [], tickets: [] }
    });
    hub.setTab('voucher');

    const ids = [...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')].map(n => n.getAttribute('data-tt-hotel-card'));
    assert.deepEqual(ids, ['h-rad-pq', 'h-sapa']);
  });
});

// 6. Deep-link navigation: openHotel / openTicket / openLandtour return boolean, ticketSelectedId & goBack
test('v6.7 [6] BenchmarkHub Deep-link API: openHotel/openTicket/openLandtour return boolean, emit ticketSelectedId & selectedTitle, goBack pops ticket first', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const events = [];
    const hub = createBenchmarkHub(host, {
      loadDetail: async (id) => ({ id, hotelName: 'Hotel One', programs: [] }),
      onStateChange: (ev) => events.push(ev)
    });

    // Before data loaded -> all open* return false
    assert.equal(hub.openHotel('h-1'), false);
    assert.equal(hub.openTicket('tk-1'), false);
    assert.equal(hub.openLandtour('lt-1'), false);

    hub.setData({
      hotels: [{ id: 'h-1', hotelName: 'Hotel One', province: 'Đà Nẵng' }],
      siteContent: {
        design: {}, deals: [], inventory: [],
        tickets: [{ id: 'tk-1', title: 'Vé Bà Nà Hills', destination: 'Đà Nẵng', active: true, prices: [{ label: 'NL', agencyPrice: 900000 }] }],
        landtours: [{ id: 'lt-1', title: 'Tour Hội An 1N', destination: 'Đà Nẵng', active: true, kind: 'landtour', prices: [] }]
      }
    });

    assert.equal(hub.openHotel('h-missing'), false);
    assert.equal(hub.openHotel('h-1'), true);
    assert.equal(hub.getState().selectedId, 'h-1');

    assert.equal(hub.openLandtour('lt-1'), true);
    assert.equal(hub.getState().selectedItemKind, 'landtour');

    assert.equal(hub.openTicket('tk-1'), true);
    assert.equal(hub.getState().tab, 'tickets');
    assert.equal(hub.getState().ticketSelectedId, 'tk-1');
    const tkState = events[events.length - 1];
    assert.equal(tkState.ticketSelectedId, 'tk-1');
    assert.equal(tkState.selectedTitle, 'Vé Bà Nà Hills');

    // goBack pops ticketSelectedId back to tickets list
    hub.goBack();
    assert.equal(hub.getState().tab, 'tickets');
    assert.equal(hub.getState().ticketSelectedId, null);
  });
});

// 7. Canonical product URLs & "Hỏi vé với Sales" payload with mirrorDoc
test('v6.7 [7] BenchmarkHub Share Links & "Hỏi vé với Sales": canonical ctv.timestravel.vn URLs for hotel/ticket/landtour and structured ticket inquiry payload', async () => {
  await withDomWindow('https://quycryparis-cyber.github.io/TimesTravelCTV/', async (win) => {
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const copied = [];
    const asked = [];
    const mockMirror = { blocks: [{ type: 'text_block', lines: ['Trẻ em dưới 1m miễn phí'] }] };
    const hub = createBenchmarkHub(host, {
      loadDetail: async (id) => ({ id, hotelName: 'Resort Test', programs: [] }),
      loadTicketMirror: async () => mockMirror,
      onCopy: (txt) => copied.push(txt),
      onAskSales: (payload) => asked.push(payload)
    });

    hub.setData({
      hotels: [{ id: 'h-test-1', hotelName: 'Resort Test', province: 'Đà Nẵng' }],
      siteContent: {
        design: {}, deals: [], inventory: [],
        tickets: [{ id: 'tk-bana', title: 'Vé Bà Nà Hills', destination: 'Đà Nẵng', mirrorDocId: 'm-bana', active: true, prices: [{ label: 'NL', agencyPrice: 900000 }] }],
        landtours: [{ id: 'lt-hoian', title: 'Tour Hội An', destination: 'Quảng Nam', active: true, kind: 'landtour', prices: [] }]
      }
    });

    // Hotel canonical link
    hub.openHotel('h-test-1');
    const hotelLinkBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Sao chép liên kết');
    assert.ok(hotelLinkBtn);
    hotelLinkBtn.click();
    assert.equal(copied[copied.length - 1], 'https://ctv.timestravel.vn/#hotel/h-test-1');

    // Landtour canonical link
    hub.openLandtour('lt-hoian');
    const ltLinkBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Sao chép liên kết');
    assert.ok(ltLinkBtn);
    ltLinkBtn.click();
    assert.equal(copied[copied.length - 1], 'https://ctv.timestravel.vn/#landtours/lt-hoian');

    // Ticket list card button label "Hỏi vé với Sales"
    hub.setTab('tickets');
    const cardAskBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Hỏi vé với Sales');
    assert.ok(cardAskBtn, 'Ticket card must label button "Hỏi vé với Sales"');
    assert.equal([...host.querySelectorAll('button')].some(b => b.textContent === 'Hỏi vé Sale'), false);

    // Ticket detail: canonical link + mirrorDoc attached to onAskSales
    hub.openTicket('tk-bana');
    await new Promise(r => setTimeout(r, 20));
    const tkLinkBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Sao chép liên kết');
    assert.ok(tkLinkBtn);
    tkLinkBtn.click();
    assert.equal(copied[copied.length - 1], 'https://ctv.timestravel.vn/#tickets/tk-bana');

    const detAskBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Hỏi vé với Sales');
    assert.ok(detAskBtn);
    detAskBtn.click();
    assert.equal(asked.length, 1);
    assert.equal(asked[0].kind, 'ticket');
    assert.equal(asked[0].id, 'tk-bana');
    assert.equal(asked[0].title, 'Vé Bà Nà Hills');
    assert.equal(asked[0].destination, 'Đà Nẵng');
    assert.deepEqual(asked[0].mirrorDoc, mockMirror);
  });
});

// 8. BenchmarkHub mediaCache passed to BOTH "Tra kỳ nghỉ & Tạo báo giá" buttons
test('v6.7 [8] BenchmarkHub mediaCache: caches loaded mediaDoc and passes mediaDoc in both desktop & mobile Quote CTAs', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const quoteCalls = [];
    const mockMedia = { sourceUrl: 'https://drive.google.com/drive/folders/1234567890abcd', drivePhotos: [{ id: 'p1', url: 'https://example.com/1.jpg' }] };
    const hub = createBenchmarkHub(host, {
      loadDetail: async (id) => ({ id, hotelName: 'Resort Media', programs: [] }),
      loadMedia: async () => mockMedia,
      onOpenClientQuote: (arg) => quoteCalls.push(arg)
    });
    hub.setData({
      hotels: [{ id: 'h-med', hotelName: 'Resort Media', province: 'Nha Trang' }],
      siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [] }
    });

    hub.openHotel('h-med');
    await new Promise(r => setTimeout(r, 20));

    const quoteBtns = [...host.querySelectorAll('button')].filter(b => b.textContent === 'Tra kỳ nghỉ & Tạo báo giá');
    assert.equal(quoteBtns.length, 2, 'Must have both desktop and mobile Quote CTA buttons');
    quoteBtns[0].click();
    quoteBtns[1].click();
    assert.equal(quoteCalls.length, 2);
    assert.deepEqual(quoteCalls[0].mediaDoc, mockMedia);
    assert.deepEqual(quoteCalls[1].mediaDoc, mockMedia);
  });
});

// 9. HotelPhotoStandards — 5 slot standards & canonical Drive File ID dedupe
test('v6.7 [9] HotelPhotoStandards: 5+ slot standards (#1 forbids text overlay) & Google Drive File ID canonical deduplication', async () => {
  const {
    HOTEL_PHOTO_SLOT_STANDARDS,
    canonicalPhotoDedupeKey,
    dedupePhotoUrls
  } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  assert.ok(HOTEL_PHOTO_SLOT_STANDARDS.length >= 6);
  assert.equal(HOTEL_PHOTO_SLOT_STANDARDS[0].slot, 1);
  assert.equal(HOTEL_PHOTO_SLOT_STANDARDS[0].forbidTextOverlay, true);
  assert.match(HOTEL_PHOTO_SLOT_STANDARDS[0].title, /Toàn cảnh|Flycam/i);
  assert.match(HOTEL_PHOTO_SLOT_STANDARDS[1].title, /Tiện ích nổi bật/i);
  assert.match(HOTEL_PHOTO_SLOT_STANDARDS[2].title, /phòng ngủ/i);
  assert.match(HOTEL_PHOTO_SLOT_STANDARDS[3].title, /Bồn tắm|thư giãn/i);
  assert.match(HOTEL_PHOTO_SLOT_STANDARDS[4].title, /ban công|cửa sổ/i);

  const fid = '1AbCdEfGhIjKlMnOpQrStUvWxYz';
  const u1 = `https://lh3.googleusercontent.com/d/${fid}=w1200`;
  const u2 = `https://drive.google.com/file/d/${fid}/view?usp=sharing`;
  const u3 = `https://drive.google.com/uc?export=view&id=${fid}`;
  const u4 = `https://drive.google.com/thumbnail?id=${fid}&sz=w800`;

  assert.equal(canonicalPhotoDedupeKey(u1), `gdrive:${fid}`);
  assert.equal(canonicalPhotoDedupeKey(u2), `gdrive:${fid}`);
  assert.equal(canonicalPhotoDedupeKey(u3), `gdrive:${fid}`);
  assert.equal(canonicalPhotoDedupeKey(u4), `gdrive:${fid}`);

  const deduped = dedupePhotoUrls([u1, u2, 'https://example.com/room.jpg', u3, u4, 'https://EXAMPLE.COM/room.jpg']);
  assert.equal(deduped.length, 2);
});

// 10. HotelPhotoStandards — hm.orderedUrls strictly wins over mediaDoc.pinnedOrder & mediaDoc.coverId (F5 fix!)
test('v6.7 [10] HotelPhotoStandards: resolveOrderedHotelPhotos guarantees hm.orderedUrls WINS over mediaDoc.pinnedOrder and mediaDoc.coverId', async () => {
  const { resolveOrderedHotelPhotos } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  const mediaDoc = {
    drivePhotos: [
      { id: 'f1', url: 'https://lh3.googleusercontent.com/d/1111111111111111=w1600' },
      { id: 'f2', url: 'https://lh3.googleusercontent.com/d/2222222222222222=w1600' },
      { id: 'f3', url: 'https://lh3.googleusercontent.com/d/3333333333333333=w1600' }
    ],
    pinnedOrder: ['f1', 'f2', 'f3'],
    coverId: 'f1'
  };

  // Staff reordered so f3 is cover #1, then f2, then f1
  const hm = {
    orderedUrls: [
      'https://drive.google.com/file/d/3333333333333333/view',
      'https://lh3.googleusercontent.com/d/2222222222222222=w1600',
      'https://lh3.googleusercontent.com/d/1111111111111111=w1600'
    ]
  };

  const ordered = resolveOrderedHotelPhotos({ hm, mediaDoc });
  assert.deepEqual(ordered.map(p => p.id), ['f3', 'f2', 'f1'], 'hm.orderedUrls MUST win over mediaDoc.pinnedOrder and coverId');

  // When hm.orderedUrls is absent, mediaDoc.pinnedOrder + coverId still works
  const fallbackOrdered = resolveOrderedHotelPhotos({ hm: {}, mediaDoc: { ...mediaDoc, coverId: 'f2' } });
  assert.equal(fallbackOrdered[0].id, 'f2');
});

// 11. HotelPhotoStandards — normalizeCoverFocal & getVerifiedRoomLabel gating
test('v6.7 [11] HotelPhotoStandards: normalizeCoverFocal sanitizes values & getVerifiedRoomLabel gates strictly on roomLabelVerified===true', async () => {
  const { normalizeCoverFocal, getVerifiedRoomLabel } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  assert.deepEqual(normalizeCoverFocal({ coverFit: 'contain', coverPosition: '50% 0%' }), { coverFit: 'contain', coverPosition: '50% 0%' });
  assert.deepEqual(normalizeCoverFocal({ coverFit: 'evil', coverPosition: '50% 50%; background:url(javascript:alert(1))' }), { coverFit: 'cover', coverPosition: '50% 50%' });

  const fid = '9999999999999999';
  const meta = {
    [`https://lh3.googleusercontent.com/d/${fid}=w1600`]: { roomLabel: 'Deluxe Ocean View', roomLabelVerified: true },
    'https://example.com/unverified.jpg': { roomLabel: 'Suite Unverified', roomLabelVerified: false }
  };
  assert.equal(getVerifiedRoomLabel(meta, `https://drive.google.com/uc?id=${fid}`), 'Deluxe Ocean View');
  assert.equal(getVerifiedRoomLabel(meta, 'https://example.com/unverified.jpg'), '');
  assert.equal(getVerifiedRoomLabel(meta, 'https://example.com/missing.jpg'), '');
});

// 12. BenchmarkHub CTV view — coverFit/coverPosition applied on card & Bento #1, verified room chip on #3-#5, Lightbox uncropped
test('v6.7 [12] BenchmarkHub CTV Photos: applies coverFit/coverPosition to left card & Bento #1, verified room chip only when verified, Lightbox uncropped', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    const lb = win.document.createElement('dialog');
    lb.id = 'tt-lightbox';
    const lbBody = win.document.createElement('div');
    lbBody.id = 'tt-lightbox-body';
    lb.appendChild(lbBody);
    win.document.body.append(host, lb);

    const urls = [
      'https://example.com/p1.jpg',
      'https://example.com/p2.jpg',
      'https://example.com/p3.jpg',
      'https://example.com/p4.jpg',
      'https://example.com/p5.jpg'
    ];
    const hub = createBenchmarkHub(host, {
      loadDetail: async (id) => ({ id, hotelName: 'Resort Focal', programs: [] }),
      loadMedia: async () => ({
        drivePhotos: urls.map((u, i) => ({ id: `id-${i}`, url: u })),
        pinnedOrder: ['id-4', 'id-3', 'id-2', 'id-1', 'id-0'],
        coverId: 'id-4'
      })
    });
    hub.setData({
      hotels: [{ id: 'h-foc', hotelName: 'Resort Focal', province: 'Đà Nẵng' }],
      siteContent: {
        design: {
          hotelMedia: {
            'h-foc': {
              orderedUrls: urls,
              coverFit: 'contain',
              coverPosition: '50% 0%',
              photoMeta: {
                'https://example.com/p3.jpg': { roomLabel: 'Ocean Suite', roomLabelVerified: true },
                'https://example.com/p4.jpg': { roomLabel: 'Unverified Bath', roomLabelVerified: false }
              }
            }
          }
        },
        deals: [], inventory: [], landtours: [], tickets: []
      }
    });

    // Left card applies focal coverFit + coverPosition
    const leftImg = host.querySelector('.tt-split-left .tt-lc-thumb img');
    assert.ok(leftImg);
    assert.equal(leftImg.style.objectFit, 'contain');
    assert.equal(leftImg.style.objectPosition, '50% 0%');

    // Open hotel detail -> hm.orderedUrls wins over pinnedOrder & coverId
    hub.openHotel('h-foc');
    await new Promise(r => setTimeout(r, 25));

    const bentoCover = host.querySelector('.tt-bento-tile.main img');
    assert.ok(bentoCover);
    assert.equal(bentoCover.src, 'https://example.com/p1.jpg');
    assert.equal(bentoCover.style.objectFit, 'contain');
    assert.equal(bentoCover.style.objectPosition, '50% 0%');

    // Verified room chip appears for p3 only, NEVER for unverified p4
    const chips = [...host.querySelectorAll('.tt-bento-gallery .tt-photo-room-chip')].map(n => n.textContent);
    assert.deepEqual(chips, ['Ocean Suite']);

    // Clicking cover opens Lightbox with raw image (no coverFit/coverPosition crop applied)
    host.querySelector('.tt-bento-tile.main').click();
    const lbImg = lbBody.querySelector('.tt-lb-img');
    assert.ok(lbImg);
    assert.equal(lbImg.style.objectFit, '');
    assert.equal(lbImg.style.objectPosition, '');
  });
});

// 13. BenchmarkHub Photo Manager Modal — Mobile Preview 2 frames, focal controls, room verification & entryPatch save
test('v6.7 [13] BenchmarkHub Photo Editor: Mobile Preview 2 frames live-update & Save sends full entryPatch via onSaveHotelPhotoOrder', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const saved = [];
    const urls = [
      'https://example.com/a1.jpg',
      'https://example.com/a2.jpg',
      'https://example.com/a3.jpg',
      'https://example.com/a4.jpg',
      'https://example.com/a5.jpg'
    ];
    const hub = createBenchmarkHub(host, {
      canManagePhotos: () => true,
      loadDetail: async (id) => ({ id, hotelName: 'Resort Editor', programs: [] }),
      loadMedia: async () => ({ drivePhotos: urls.map((u, i) => ({ id: `p-${i}`, url: u })) }),
      onSaveHotelPhotoOrder: async (hotelId, entryPatch) => {
        saved.push({ hotelId, entryPatch });
        return entryPatch;
      }
    });
    hub.setData({
      hotels: [{ id: 'h-ed', hotelName: 'Resort Editor', province: 'Phú Quốc' }],
      siteContent: { design: { hotelMedia: {} }, deals: [], inventory: [], landtours: [], tickets: [] }
    });

    hub.openHotel('h-ed');
    await new Promise(r => setTimeout(r, 25));

    const editBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Sửa ảnh khách sạn');
    assert.ok(editBtn);
    editBtn.click();

    const dlg = win.document.getElementById('tt-photo-mgr-dialog');
    assert.ok(dlg);
    assert.ok(dlg.querySelector('[data-tt-mobile-preview-card="1"]'), 'Frame 1 Mobile List Card preview must exist');
    assert.ok(dlg.querySelector('[data-tt-mobile-preview-bento="1"]'), 'Frame 2 Mobile Bento 5 preview must exist');

    // Change coverFit to contain & coverPosition to 50% 100% -> live updates preview
    dlg.querySelector('button[data-cover-fit="contain"]').click();
    dlg.querySelector('button[data-cover-pos="50% 100%"]').click();
    const prevImg = dlg.querySelector('[data-tt-mobile-preview-card="1"] img');
    assert.equal(prevImg.style.objectFit, 'contain');
    assert.equal(prevImg.style.objectPosition, '50% 100%');

    // Fill room label on slot #3 and verify it -> chip appears immediately in Mobile Bento preview
    const roomIn = dlg.querySelector('[data-photo-room-label="3"]');
    const roomCb = dlg.querySelector('[data-photo-room-verified="3"]');
    assert.ok(roomIn && roomCb);
    roomIn.value = 'Premier King';
    roomIn.oninput();
    assert.equal(dlg.querySelectorAll('[data-tt-mobile-preview-bento="1"] .tt-photo-room-chip').length, 0, 'Unverified label must not appear in preview');
    roomCb.checked = true;
    roomCb.onchange();
    assert.equal(dlg.querySelector('[data-tt-mobile-preview-bento="1"] .tt-photo-room-chip').textContent, 'Premier King');

    // Click Save -> onSaveHotelPhotoOrder receives entryPatch object
    const saveBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent === 'Lưu thứ tự ảnh');
    await saveBtn.click();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].hotelId, 'h-ed');
    assert.equal(saved[0].entryPatch.coverFit, 'contain');
    assert.equal(saved[0].entryPatch.coverPosition, '50% 100%');
    assert.deepEqual(saved[0].entryPatch.orderedUrls, urls);
    assert.equal(saved[0].entryPatch.photoMeta['https://example.com/a3.jpg'].roomLabel, 'Premier King');
    assert.equal(saved[0].entryPatch.photoMeta['https://example.com/a3.jpg'].roomLabelVerified, true);
  });
});

// 14. BenchmarkHub Photo Upload appends via working.push (never hijacks Cover #1; updated per The 20 #7 stagedUploads)
test('v6.7 [14] BenchmarkHub Photo Upload: appends newly uploaded photos via working.push (preserves Cover #1)', () => {
  const bh = fs.readFileSync(__pRepo('src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(bh, /working\.push\(/);
  assert.doesNotMatch(bh, /working\.unshift\(added\)/, 'Must never unshift newly uploaded photos ahead of Cover #1');
});

// 15. AiPhotoHelper — Keeps 4 anchor strings + adds 5-photo standards + Staging Preview & Cancel/Apply
test('v6.7 [15] AiPhotoHelper: keeps 4 v3.5 anchor strings, enforces 5-photo checklist & Staging Preview with Apply/Cancel', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { buildAiPhotoPrompt, openAiPhotoModal, buildAiPhotoStagingModel } = await import(__pUrl('src', 'views', 'AiPhotoHelper.js'));

    const prompt = buildAiPhotoPrompt({ hotelName: 'Furama Resort', province: 'Đà Nẵng', stars: 5, website: 'https://furamavietnam.com' });
    assert.match(prompt, /QUY TẮC CHO AI CHỌN ẢNH HIỂN THỊ TRÊN WEB CTV/);
    assert.match(prompt, /1\. Chọn đúng nguồn/);
    assert.match(prompt, /2\. Chọn ảnh bìa bằng cách so ở kích thước điện thoại/);
    assert.match(prompt, /3\. Chọn 4 ảnh phụ để kể tiếp câu chuyện/);
    assert.match(prompt, /#1 Toàn cảnh \/ Flycam/);
    assert.match(prompt, /#2 Tiện ích nổi bật/);
    assert.match(prompt, /#3 Toàn cảnh phòng ngủ/);
    assert.match(prompt, /#4 Bồn tắm/);
    assert.match(prompt, /#5 Tầm nhìn ban công/);

    const stModel = buildAiPhotoStagingModel(['https://example.com/old1.jpg'], ['https://example.com/new1.jpg', 'https://example.com/new2.jpg']);
    assert.equal(stModel.currentTop5.length, 1);
    assert.equal(stModel.proposedTop5.length, 2);

    // Mount modal DOM and test Staging Preview -> Cancel (no save) -> Preview -> Apply (saves)
    const dlg = win.document.createElement('dialog');
    dlg.id = 'tt-ai-photo-modal';
    dlg.showModal = () => { dlg.open = true; };
    dlg.close = () => { dlg.open = false; };
    const title = win.document.createElement('h2');
    title.id = 'tt-ai-photo-title';
    const body = win.document.createElement('div');
    body.id = 'tt-ai-photo-body';
    dlg.append(title, body);
    win.document.body.appendChild(dlg);

    const saved = [];
    await openAiPhotoModal({
      hotel: { id: 'h-ai', hotelName: 'Furama Resort', province: 'Đà Nẵng', stars: 5 },
      currentCount: 1,
      currentPhotos: [{ url: 'https://example.com/old1.jpg' }],
      onSavePhotos: async (p) => { saved.push(p); return { message: 'OK' }; }
    });

    const textareas = dlg.querySelectorAll('textarea');
    const linksTa = textareas[1];
    linksTa.value = 'https://example.com/n1.jpg\nhttps://example.com/n2.jpg\nhttps://example.com/n3.jpg\nhttps://example.com/n4.jpg\nhttps://example.com/n5.jpg';

    // Click preview -> staging panel appears, nothing saved yet
    dlg.querySelector('[data-ai-stage-action="preview"]').click();
    const stagePanel = dlg.querySelector('[data-tt-ai-staging="1"]');
    assert.equal(stagePanel.hidden, false);
    assert.equal(saved.length, 0);
    assert.equal(stagePanel.querySelectorAll('[data-ai-staging-col="proposed"] .tt-ai-staging-item').length, 5);

    // Click Cancel -> staging hidden, still 0 saves
    stagePanel.querySelector('[data-ai-stage-action="cancel"]').click();
    assert.equal(stagePanel.hidden, true);
    assert.equal(saved.length, 0);

    // Preview again and click "Áp dụng thứ tự này" -> saves!
    dlg.querySelector('[data-ai-stage-action="preview"]').click();
    await stagePanel.querySelector('[data-ai-stage-action="apply"]').click();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].photoUrls.length, 5);
  });
});

// 16. DesignStudio 11 permissions label & prompt4.css .tt-ve-fab bottom clearance + Zero-Emoji check
test('v6.7 [16] DesignStudio "11 quyền", prompt4.css .tt-ve-fab bottom 30px/28px & Zero-Emoji across all Branch C owned files', () => {
  const ds = fs.readFileSync(__pRepo('src', 'views', 'DesignStudio.js'), 'utf8');
  assert.match(ds, /5 vai trò & 11 quyền/);
  assert.match(ds, /Danh sách 11 quyền/);
  assert.doesNotMatch(ds, /5 vai trò & 10 quyền/);
  assert.doesNotMatch(ds, /Danh sách 10 quyền/);

  const css = fs.readFileSync(__pRepo('assets', 'prompt4.css'), 'utf8');
  assert.match(css, /\.tt-ve-fab\{[\s\S]*?bottom:30px;/);
  assert.match(css, /@media \(max-width:640px\)\{[\s\S]*?\.tt-ve-fab\{[\s\S]*?bottom:28px;/);
  assert.match(css, /\.tt-vc-mgr-dialog\{/);
  assert.match(css, /\.tt-pm-preview-section\{/);
  assert.match(css, /\.tt-photo-room-chip\{/);

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const ownedFiles = [
    __pRepo('src', 'views', 'BenchmarkHub.js'),
    __pRepo('src', 'views', 'AiPhotoHelper.js'),
    __pRepo('src', 'views', 'DesignStudio.js'),
    __pRepo('assets', 'prompt4.css'),
    __pRepo('src', 'utils', 'VoucherCatalogManager.js'),
    __pRepo('src', 'utils', 'HotelPhotoStandards.js')
  ];
  for (const f of ownedFiles) {
    const content = fs.readFileSync(f, 'utf8');
    assert.equal(emojiRe.test(content), false, `Disallowed emoji found in ${f}`);
  }
});
