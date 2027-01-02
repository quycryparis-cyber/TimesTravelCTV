'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let Window;
for (const candidate of [
  __pWork('tools', 'node_modules', 'happy-dom'),
  'happy-dom',
  __pWork("tools", "node_modules", "happy-dom")
]) {
  try {
    ({ Window } = require(candidate));
    if (Window) break;
  } catch (_) {}
}

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

function withDomWindow(url, fn) {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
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

test('v6.6 Mục 3: HomeBannerGrid renders 1-line heading, removes .tt-hb-sub, and preserves default 6-slot contract', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const {
      HOME_BANNER_HEADING,
      resolveHomeBanners,
      renderHomeBannerGrid
    } = await importEsm('src/views/HomeBannerGrid.js');

    assert.equal(HOME_BANNER_HEADING, 'Khách sạn và ưu đãi nổi bật hôm nay');

    const hotels = [
      { id: 'h1', hotelName: 'Radisson Blu Resort Cam Ranh', province: 'Nha Trang', stars: 5, minPrice: 2750000, updatedAt: '2026-12-18' },
      { id: 'h2', hotelName: 'Navada Beach Hotel', province: 'Nha Trang', stars: 4, minPrice: 1000000, updatedAt: '2026-12-17' },
      { id: 'h3', hotelName: 'KOI Resort & Residence Da Nang', province: 'Đà Nẵng', stars: 5, specialTypes: ['commit'], minPrice: 2090000 },
      { id: 'h4', hotelName: 'Melia Vinpearl Hải Phòng', province: 'Hải Phòng', stars: 5, specialTypes: ['commit'], minPrice: 1450000 },
      { id: 'h5', hotelName: 'Bliss Hội An Beach Resort & Wellness', province: 'Quảng Nam', stars: 5, specialTypes: ['voucher'], minPrice: 2530000 },
      { id: 'h6', hotelName: 'Sheraton Grand Đà Nẵng', province: 'Đà Nẵng', stars: 5, minPrice: 3300000 }
    ];

    const resolved = resolveHomeBanners({ hotels, siteContent: { design: {} }, todayIso: '2026-12-18' });
    assert.equal(resolved.length, 6);
    assert.deepEqual(resolved.map((b) => b.id), ['new_1', 'new_2', 'commit_1', 'commit_2', 'voucher_1', 'hot_1']);

    const sec = renderHomeBannerGrid({
      hotels,
      siteContent: { design: {} },
      doc: win.document
    });
    win.document.body.appendChild(sec);

    const h2 = sec.querySelector('.tt-hb-head h2');
    assert.ok(h2);
    assert.equal(h2.textContent, 'Khách sạn và ưu đãi nổi bật hôm nay');
    assert.equal(sec.querySelector('.tt-hb-sub'), null, '.tt-hb-sub counter must be completely removed');
    assert.equal(sec.querySelectorAll('.tt-hb-card').length, 6);
    assert.equal(sec.querySelectorAll('.tt-hb-badge').length, 6);
    assert.equal(sec.querySelector('[data-banner-ctrl]'), null, 'Regular CTV must not see edit controls');
  });
});

test('v6.6 Mục 4: renderMirrorTextBlock styles "Điều kiện áp dụng:" semi-bold 600 and forces condition items to normal 400 while preserving paras.length & textContent 1:1', async () => {
  const { renderMirrorTextBlock } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    // Case 1: Multi-row block where Google Sheet marked every row b: 1
    const multiRowLines = [
      { t: 'FAMILY PACKAGES 01 (Room (BB) & Vinwonder ticket):', b: 1 },
      { t: '01 đêm lưu trú cho 02 người lớn và 01 trẻ em dưới 06 tuổi' },
      { t: 'Điều kiện áp dụng:', b: 1 },
      { t: '- Áp dụng cho các đặt phòng lưu trú từ ngày 01/10/2026 - 31/12/2026', b: 1 },
      { t: '• Áp dụng cho đặt phòng lẻ từ 01 - 09 phòng', b: 1 },
      { t: '+ Không áp dụng đồng thời cùng chương trình khuyến mãi khác', b: 1 }
    ];
    const box1 = renderMirrorTextBlock(win.document, multiRowLines);
    const paras1 = [...box1.querySelectorAll('p')];
    assert.equal(paras1.length, 6);
    multiRowLines.forEach((ln, i) => {
      assert.equal(paras1[i].textContent, ln.t, `Paragraph ${i} textContent must match 1:1`);
    });

    // Heading before condition block stays bold
    assert.equal(paras1[0].classList.contains('tt-mt-bold'), true);

    // "Điều kiện áp dụng:" title row -> .tt-mt-cond-title, weight 600, NO .tt-mt-bold
    assert.equal(paras1[2].classList.contains('tt-mt-cond-title'), true);
    assert.equal(paras1[2].classList.contains('tt-mt-bold'), false);
    assert.equal(paras1[2].style.fontWeight, '600');

    // All condition content rows below -> NO .tt-mt-bold, forced weight 400 despite b: 1
    for (const idx of [3, 4, 5]) {
      assert.equal(paras1[idx].classList.contains('tt-mt-bold'), false);
      assert.equal(paras1[idx].style.fontWeight, '400');
    }

    // Case 2: Single-line inline "Điều kiện áp dụng: - Nội dung..." (case-insensitive)
    const inlineLines = [
      { t: 'điều kiện áp dụng: - Đặt tối thiểu 02 đêm liên tiếp - không hoàn hủy', b: 1 }
    ];
    const box2 = renderMirrorTextBlock(win.document, inlineLines);
    const paras2 = [...box2.querySelectorAll('p')];
    assert.equal(paras2.length, 1);
    assert.equal(paras2[0].textContent, inlineLines[0].t);
    assert.equal(paras2[0].classList.contains('tt-mt-bold'), false);
    assert.equal(paras2[0].style.fontWeight, '400');
    const prefixStrong = paras2[0].querySelector('strong.tt-mt-cond-prefix');
    assert.ok(prefixStrong);
    assert.equal(prefixStrong.textContent, 'điều kiện áp dụng:');
    assert.equal(prefixStrong.style.fontWeight, '600');

    // Case 3: Multi-line single merged cell from Sheet (img_01 pattern)
    const mergedCellLines = [
      { t: 'Điều kiện áp dụng:\n\n• Áp dụng từ 01/10/2026\n• Đặt từ 01 - 09 phòng', b: 1 }
    ];
    const box3 = renderMirrorTextBlock(win.document, mergedCellLines);
    const paras3 = [...box3.querySelectorAll('p')];
    assert.equal(paras3.length, 1);
    assert.equal(paras3[0].textContent, mergedCellLines[0].t);
    assert.equal(paras3[0].classList.contains('tt-mt-bold'), false);
    assert.equal(paras3[0].style.fontWeight, '400');
    assert.equal(paras3[0].querySelector('strong.tt-mt-cond-prefix').textContent, 'Điều kiện áp dụng:');
  } finally {
    win.close();
  }
});

test('v6.6 Mục 10 -> v6.11.98 Item #16: Mobile Commit/Voucher rotates 5 daily active-priced hotels across regions, skips invalid/expired, and leaves Desktop & Inventory untouched', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const {
      applyMobileVoucherPriority,
      selectDailyRotatedHomeHotels,
      createBenchmarkHub
    } = await importEsm('src/views/BenchmarkHub.js');

    const sampleHotels = [
      { id: 'h-sapa', hotelName: 'Silk Path Grand Sapa', area: 'Miền Bắc', province: 'Sa Pa', stars: 5, specialTypes: ['commit'], minPrice: 2100000 },
      { id: 'h-rad-cr', gid: '111000999', hotelName: 'Radisson Blu Resort Cam Ranh', area: 'Miền Trung', province: 'Khánh Hòa', stars: 5, specialTypes: ['commit'], minPrice: 2750000 },
      { id: 'h-sunset', hotelName: 'Sunset Sanato Resort & Villas, Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', stars: 5, specialTypes: ['voucher'], minPrice: 1650000 },
      { id: 'h-mvillage', hotelName: 'M Village Premier Beach Town Đà Nẵng', area: 'Miền Trung', province: 'Đà Nẵng', stars: 5, specialTypes: ['voucher'], minPrice: 1950000 },
      { id: 'h-wyndham', hotelName: 'Wyndham Grand Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', stars: 5, specialTypes: ['commit'], minPrice: 1850000 },
      { id: 'h-rad-pq', gid: '959729455', hotelName: 'Radisson Blu Resort Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', stars: 5, specialTypes: ['commit'], minPrice: 2430000 },
      { id: 'h-bliss', gid: '1112921349', hotelName: 'Bliss Hội An Beach Resort & Wellness', area: 'Miền Trung', province: 'Quảng Nam', stars: 5, specialTypes: ['voucher'], minPrice: 2530000 },
      { id: 'h-furama', hotelName: 'Furama Resort Đà Nẵng', area: 'Miền Trung', province: 'Đà Nẵng', stars: 5, specialTypes: ['commit'], minPrice: 3400000 }
    ];

    // 1. Mobile viewport (390px) -> exact daily rotated 5 hotels matching selectDailyRotatedHomeHotels
    win.innerWidth = 390;
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);
    const hub = createBenchmarkHub(host, {});
    hub.setData({
      hotels: sampleHotels,
      siteContent: { design: {}, deals: [], inventory: [{ id: 'inv-1', title: 'Quỹ Sa Pa', province: 'Sa Pa', rowsText: '01/01|Deluxe|1500000' }] }
    });
    hub.setTab('voucher');

    const expectedTodayTop5 = selectDailyRotatedHomeHotels(sampleHotels, { voucherCatalogHotels: sampleHotels, limit: 5 }).map((h) => h.id);
    const mobCardIds = [...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')].map((n) => n.getAttribute('data-tt-hotel-card'));
    assert.deepEqual(mobCardIds.slice(0, 5), expectedTodayTop5);
    assert.equal(new Set(mobCardIds).size, sampleHotels.length);

    // Right summary pane on Mobile also leads with the same daily rotated top 5 hotels
    const mobRightIds = [...host.querySelectorAll('.tt-split-right .tt-vc-row')].map((n) => n.getAttribute('data-tt-entity-id'));
    assert.deepEqual(mobRightIds.slice(0, 5), expectedTodayTop5);

    // 2. Desktop viewport (1280px) -> preserves 100% regional order (North first: Silk Path Grand Sapa)
    win.innerWidth = 1280;
    hub.redraw();
    const deskCardIds = [...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')].map((n) => n.getAttribute('data-tt-hotel-card'));
    assert.equal(deskCardIds[0], 'h-sapa', 'Desktop Commit/Voucher must start with Miền Bắc regional order');

    // 3. Expired or non-CTV-visible hotel is strictly excluded from daily rotated top 5
    const withExpiredWyndham = sampleHotels.map((h) => (
      h.id === 'h-wyndham'
        ? { ...h, pw: [{ p: 1850000, f: '2025-01-01', t: '2025-12-31' }] }
        : h
    ));
    const filteredTop5 = selectDailyRotatedHomeHotels(withExpiredWyndham, { voucherCatalogHotels: withExpiredWyndham, todayIso: '2026-12-18', limit: 5 });
    assert.equal(filteredTop5.length, 5);
    assert.equal(filteredTop5.some((h) => h.id === 'h-wyndham'), false, 'Expired hotel must never appear in daily top 5');
    const appliedMobile = applyMobileVoucherPriority(withExpiredWyndham, { isMobile: true, todayIso: '2026-12-18' });
    assert.deepEqual(appliedMobile.slice(0, 5).map((h) => h.id), filteredTop5.map((h) => h.id));

    // 4. Tab Quỹ phòng (inventory) is unaffected on Mobile
    win.innerWidth = 390;
    hub.setTab('inventory');
    const invCards = [...host.querySelectorAll('.tt-split-left .tt-left-card')].map((n) => n.dataset.itemId);
    assert.deepEqual(invCards, ['inv-1']);
  });
});

test('v6.6 Mục 12 & 13: Inline editing of Cluster 1 (6 Home Banners) and Cluster 2 (Deals) with RBAC, SortableJS, HotelSearchPicker, smart delete & STOP_SALES preservation', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { setVendorLoadersForTest } = await importEsm('src/utils/lazyVendor.js');
    const { createBenchmarkHub } = await importEsm('src/views/BenchmarkHub.js');

    const sortableConfigs = [];
    setVendorLoadersForTest({
      loadSortable: async () => ({
        create(gridNode, cfg) {
          sortableConfigs.push({ gridNode, cfg });
          return { destroy() {} };
        }
      })
    });

    try {
      const hotels = [
        { id: 'h-1', hotelName: 'Radisson Blu Resort Cam Ranh', province: 'Khánh Hòa', city: 'Cam Ranh', stars: 5, minPrice: 2750000, updatedAt: '2026-12-18' },
        { id: 'h-2', hotelName: 'Radisson Blu Resort Phú Quốc', province: 'Phú Quốc', stars: 5, minPrice: 2430000, updatedAt: '2026-12-17' },
        { id: 'h-3', hotelName: 'KOI Resort & Residence Da Nang', province: 'Đà Nẵng', stars: 5, specialTypes: ['commit'], minPrice: 2090000 },
        { id: 'h-4', hotelName: 'Melia Vinpearl Hải Phòng', province: 'Hải Phòng', stars: 5, specialTypes: ['commit'], minPrice: 1450000 },
        { id: 'h-5', hotelName: 'Bliss Hội An Beach Resort & Wellness', province: 'Quảng Nam', city: 'Hội An', stars: 5, specialTypes: ['voucher'], minPrice: 2530000 },
        { id: 'h-6', hotelName: 'Sheraton Grand Đà Nẵng', province: 'Đà Nẵng', stars: 5, minPrice: 3300000 },
        { id: 'h-7', hotelName: 'Angsana & Dhawa Hồ Tràm', province: 'Bà Rịa - Vũng Tàu', stars: 5, minPrice: 2800000 },
        { id: 'h-8', hotelName: 'Legacy Hội An Resort', province: 'Quảng Nam', city: 'Hội An', stars: 4, minPrice: 1750000 }
      ];

      const initialDeals = [
        { id: 'deal-hot-1', kind: 'HOT_DEAL', active: true, badge: 'FLASH SALE', title: 'Ưu đãi Đà Nẵng Cuối Năm', summary: 'Giảm 20% gói phòng', hotelId: 'h-6' },
        { id: 'deal-hot-2', kind: 'HOT_DEAL', active: true, badge: 'GIÁ TỐT', title: 'Combo Hồ Tràm 2N1Đ', summary: 'Tặng trà chiều', hotelId: 'h-7' },
        { id: 'stop-1', kind: 'STOP_SALES', active: true, title: 'Stop Sales Tết Âm Lịch', stopDates: '28/01 - 03/02/2027', hotelId: 'h-3' },
        { id: 'deal-hidden-1', kind: 'HOT_DEAL', active: false, title: 'Deal Ẩn Nội Bộ', hotelId: 'h-8' }
      ];

      let designPatches = [];
      let savedDealsPayloads = [];
      let navigatedHotelId = null;

      const mockCatalog = {
        async patchDesignSection(sectionPatch, _val, tok) {
          designPatches.push({ sectionPatch: structuredClone(sectionPatch), tok });
          return sectionPatch;
        },
        async saveDeals(nextDeals, tok) {
          savedDealsPayloads.push({ deals: structuredClone(nextDeals), tok });
          return nextDeals;
        }
      };

      const host = win.document.createElement('section');
      win.document.body.appendChild(host);

      // Step 1: Mount as regular CTV -> 0 edit buttons on both clusters
      let currentUser = { logged: true, isSuperAdmin: false, isAdmin: false, staffRole: 'ctv', permissions: {} };
      const hub = createBenchmarkHub(host, {
        catalog: mockCatalog,
        user: null,
        canEditHomeBanners: () => Boolean(currentUser.isSuperAdmin || currentUser.permissions?.design_media),
        canEditDeals: () => Boolean(currentUser.isSuperAdmin || currentUser.permissions?.deals_stopsales),
        getAdminToken: async () => 'admin-jwt-token',
        loadDetail: async (id) => ({ id, hotelName: 'Detail ' + id, programs: [] })
      });

      hub.setData({
        hotels,
        siteContent: {
          design: { homeBanners: [] },
          deals: structuredClone(initialDeals)
        }
      });

      const cluster1 = host.querySelector('[data-tt-banner-grid="6"]');
      const cluster2 = host.querySelector('[data-tt-deals-cluster="2"]');
      assert.ok(cluster1 && cluster2);
      assert.equal(cluster1.querySelector('[data-banner-action="enter-edit"]'), null, 'CTV must not see Edit button on Cluster 1');
      assert.equal(cluster2.querySelector('[data-banner-action="enter-edit"]'), null, 'CTV must not see Edit button on Cluster 2');

      // Step 2: Elevate to Admin with design_media & deals_stopsales -> Edit buttons appear on both clusters
      currentUser = {
        logged: true,
        isAdmin: true,
        staffRole: 'product_staff',
        permissions: { design_media: true, deals_stopsales: true }
      };
      hub.redraw();

      const c1 = host.querySelector('[data-tt-banner-grid="6"]');
      const c1EditBtn = c1.querySelector('[data-banner-action="enter-edit"]');
      assert.ok(c1EditBtn, 'Admin with design_media must see Chỉnh sửa button on Cluster 1');

      // Enter edit mode on Cluster 1
      c1EditBtn.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(c1.querySelector('[data-banner-action="save-draft"]'));
      assert.ok(c1.querySelector('[data-banner-action="cancel-draft"]'));

      // Clicking card while editing must NOT navigate to hotel detail
      c1.querySelector('.tt-hb-card').click();
      assert.equal(hub.getState().selectedId, null, 'Clicking card in edit mode must not open hotel detail');

      // Reorder via Sortable onEnd (move slot index 2 'commit_1' to index 0) then Cancel -> restores original order & 0 Firestore writes
      const c1Sortable = sortableConfigs.find((s) => c1.contains(s.gridNode));
      assert.ok(c1Sortable, 'Cluster 1 must mount SortableJS on .tt-hb-grid');
      c1Sortable.cfg.onEnd({ oldIndex: 2, newIndex: 0 });
      assert.equal(c1.querySelectorAll('[data-tt-banner-slot]')[0].getAttribute('data-tt-banner-slot'), 'commit_1');
      assert.equal(designPatches.length, 0, 'Draft reorder must not write Firestore before Save');

      c1.querySelector('[data-banner-action="cancel-draft"]').click();
      assert.equal(c1.querySelectorAll('[data-tt-banner-slot]')[0].getAttribute('data-tt-banner-slot'), 'new_1', 'Cancel must restore original slot order');
      assert.equal(designPatches.length, 0);

      // Re-enter Cluster 1 edit -> Smart Delete auto slot 'new_1' (currently showing 'h-1')
      c1.querySelector('[data-banner-action="enter-edit"]').click();
      const firstAutoHotelBefore = c1.querySelector('[data-tt-banner-slot="new_1"]').getAttribute('data-tt-banner-hotel');
      assert.equal(firstAutoHotelBefore, 'h-1');

      // Test delete confirmation cancellation first
      let confirmCount = 0;
      win.confirm = () => { confirmCount += 1; return false; };
      c1.querySelector('[data-tt-banner-slot="new_1"] [data-banner-action="delete-card"]').click();
      assert.equal(confirmCount, 1);
      assert.equal(c1.querySelector('[data-tt-banner-slot="new_1"]').getAttribute('data-tt-banner-hotel'), 'h-1', 'Cancelled confirm must not delete');

      // Confirm deletion -> excludes 'h-1', auto-fills next eligible hotel, keeps all 6 cards!
      win.confirm = () => { confirmCount += 1; return true; };
      c1.querySelector('[data-tt-banner-slot="new_1"] [data-banner-action="delete-card"]').click();
      assert.equal(confirmCount, 2);
      assert.equal(c1.querySelectorAll('.tt-hb-card').length, 6, 'Cluster 1 must always keep 6 cards after auto-slot deletion');
      const allAutoHotelsAfterDelete = [...c1.querySelectorAll('.tt-hb-card')].map((el) => el.getAttribute('data-tt-banner-hotel'));
      assert.equal(allAutoHotelsAfterDelete.includes('h-1'), false, 'Deleted auto hotel h-1 must be excluded and not reappear');

      // Edit slot 'new_2' using inline form + HotelSearchPicker (diacritic-insensitive search + "Không gắn khách sạn")
      c1.querySelector('[data-tt-banner-slot="new_2"] [data-banner-action="edit-card"]').click();
      const inlineForm1 = c1.querySelector('.tt-banner-inline-editor');
      assert.ok(inlineForm1, 'Clicking Sửa must open inline editor');
      const titleInp = inlineForm1.querySelector('[data-banner-field="title"]');
      titleInp.value = 'Ưu đãi Bliss Hội An Đặc Biệt';
      titleInp.dispatchEvent(new win.Event('input'));

      const pickerTrigger = inlineForm1.querySelector('.tt-hsp-trigger');
      assert.ok(pickerTrigger, 'Inline editor must mount HotelSearchPicker');
      pickerTrigger.click();
      const pickerSearch = inlineForm1.querySelector('.tt-hsp-search');
      const allOptsInitial = [...inlineForm1.querySelectorAll('.tt-hsp-item')];
      assert.match(allOptsInitial[0].textContent, /Không gắn khách sạn/);

      pickerSearch.value = 'bliss hoi an';
      pickerSearch.dispatchEvent(new win.Event('input'));
      const filteredOpts = [...inlineForm1.querySelectorAll('.tt-hsp-item')];
      assert.equal(filteredOpts.length, 2); // "Không gắn khách sạn" + Bliss Hội An
      filteredOpts[1].click(); // 1-tap select

      inlineForm1.querySelector('[data-banner-action="apply-card-edit"]').click();
      assert.equal(c1.querySelector('[data-tt-banner-slot="new_2"] .tt-hb-title').textContent, 'Ưu đãi Bliss Hội An Đặc Biệt');

      // Move 'new_2' up one position using 'Trước' button, then Save Cluster 1
      c1.querySelector('[data-tt-banner-slot="new_2"] [data-banner-action="move-prev"]').click();
      assert.equal(c1.querySelectorAll('[data-tt-banner-slot]')[0].getAttribute('data-tt-banner-slot'), 'new_2');

      c1.querySelector('[data-banner-action="save-draft"]').click();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(designPatches.length, 1, 'Save must call catalog.patchDesignSection once');
      assert.equal(designPatches[0].tok, 'admin-jwt-token');
      assert.deepEqual(designPatches[0].sectionPatch.homeBannerOrder.slice(0, 2), ['new_2', 'new_1']);
      assert.ok(designPatches[0].sectionPatch.homeBannerExcludedIds.includes('h-1'));
      const savedNew2 = designPatches[0].sectionPatch.homeBanners.find((s) => s.id === 'new_2');
      assert.equal(savedNew2.mode, 'manual');
      assert.equal(savedNew2.hotelId, 'h-5');
      assert.equal(savedNew2.title, 'Ưu đãi Bliss Hội An Đặc Biệt');

      // Step 3: Edit Cluster 2 (Deals) -> edit + delete 1 hot deal + Save -> preserves STOP_SALES and inactive deals!
      const c2 = host.querySelector('[data-tt-deals-cluster="2"]');
      c2.querySelector('[data-banner-action="enter-edit"]').click();
      await new Promise((r) => setTimeout(r, 15));

      // Edit second hot deal ('deal-hot-2') via HotelSearchPicker
      c2.querySelector('[data-deal-draft-id="deal-hot-2"] [data-banner-action="edit-card"]').click();
      const form2 = c2.querySelector('.tt-banner-inline-editor');
      const dTitle = form2.querySelector('[data-banner-field="title"]');
      dTitle.value = 'Voucher Legacy Hội An Giá Sốc';
      dTitle.dispatchEvent(new win.Event('input'));
      form2.querySelector('.tt-hsp-trigger').click();
      const dSearch = form2.querySelector('.tt-hsp-search');
      dSearch.value = 'legacy hoi an';
      dSearch.dispatchEvent(new win.Event('input'));
      form2.querySelectorAll('.tt-hsp-item')[1].click();
      form2.querySelector('[data-banner-action="apply-card-edit"]').click();

      // Delete first hot deal ('deal-hot-1') using inline confirmation fallback when window.confirm is undefined
      delete win.confirm;
      c2.querySelector('[data-deal-draft-id="deal-hot-1"] [data-banner-action="delete-card"]').click();
      assert.equal(c2.querySelectorAll('.tt-deal-card').length, 2, 'Must require confirmation before deleting in Cluster 2');
      const inlineConfirm2 = c2.querySelector('[data-banner-confirm="deal-hot-1"]');
      assert.ok(inlineConfirm2, 'Inline confirmation box must appear when window.confirm is unavailable');
      inlineConfirm2.querySelector('[data-banner-action="confirm-delete"]').click();
      assert.equal(c2.querySelectorAll('.tt-deal-card').length, 1);

      // Save Cluster 2
      c2.querySelector('[data-banner-action="save-draft"]').click();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(savedDealsPayloads.length, 1, 'Cluster 2 Save must call catalog.saveDeals once');
      const savedDeals = savedDealsPayloads[0].deals;
      assert.equal(savedDeals.length, 3, 'Must contain 1 remaining edited hot deal + 1 STOP_SALES + 1 hidden deal');
      assert.equal(savedDeals[0].id, 'deal-hot-2');
      assert.equal(savedDeals[0].title, 'Voucher Legacy Hội An Giá Sốc');
      assert.equal(savedDeals[0].hotelId, 'h-8');
      assert.ok(savedDeals.some((d) => d.id === 'stop-1' && d.kind === 'STOP_SALES'), 'STOP_SALES record must be preserved intact');
      assert.ok(savedDeals.some((d) => d.id === 'deal-hidden-1' && d.active === false), 'Hidden/inactive deal must be preserved intact');
      assert.equal(navigatedHotelId, null);
    } finally {
      setVendorLoadersForTest(null);
    }
  });
});

test('v6.6 Mục 16: renderHeroSlider tags "Tri ân cuối năm" slide with tt-slide-tri-an, data-slide-slug, tt-tri-an-heading & tt-tri-an-gold-line without touching other slides', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub } = await importEsm('src/views/BenchmarkHub.js');
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const hub = createBenchmarkHub(host, {});
    hub.setData({
      hotels: [{ id: 'h1', hotelName: 'Hyatt Regency Hạ Long', province: 'Quảng Ninh', minPrice: 2900000 }],
      siteContent: {
        design: {
          heroEnabled: true,
          heroAutoplayMs: 0,
          heroSlides: [
            {
              id: 's-trian',
              badge: 'CHƯƠNG TRÌNH ĐẶC BIỆT',
              title: 'Tri ân cuối năm',
              subtitle: 'Tặng 500K voucher nghỉ dưỡng cho mỗi đối tác CTV xuất sắc'
            },
            {
              id: 's-hyatt',
              badge: 'ƯU ĐÃI KHAI TRƯƠNG',
              title: 'Hyatt Regency Hạ Long Bay',
              subtitle: 'Tặng 500.000đ tín dụng ẩm thực/phòng/kỳ lưu trú.'
            }
          ]
        }
      }
    });

    // Slide 1: "Tri ân cuối năm"
    const slide1 = host.querySelector('.tt-slide');
    assert.ok(slide1);
    assert.equal(slide1.classList.contains('tt-slide-tri-an'), true);
    assert.equal(slide1.getAttribute('data-slide-slug'), 'tri-an-cuoi-nam');
    const h2Slide1 = slide1.querySelector('h2');
    const pSlide1 = slide1.querySelector('p');
    assert.equal(h2Slide1.classList.contains('tt-tri-an-heading'), true);
    assert.equal(pSlide1.classList.contains('tt-tri-an-gold-line'), true);

    // Advance to Slide 2: "Hyatt Regency Hạ Long Bay" -> MUST NOT carry Tri ân classes/slug
    host.querySelector('.tt-slide-arrow.next').click();
    const slide2 = host.querySelector('.tt-slide');
    assert.equal(slide2.classList.contains('tt-slide-tri-an'), false);
    assert.equal(slide2.getAttribute('data-slide-slug'), null);
    assert.equal(slide2.querySelector('.tt-tri-an-heading'), null);
    assert.equal(slide2.querySelector('.tt-tri-an-gold-line'), null);
  });
});

test('v6.6 Guard: Zero Emoji & Zero Visual-Editor static reference across all owned files', () => {
  const ownedFiles = [
    'src/views/HomeBannerGrid.js',
    'src/views/BenchmarkHub.js',
    'src/utils/sheetMirrorRenderer.js',
    'tests/v66_ui_banners_mirror.test.cjs'
  ];
  const emojiRx = /\p{Extended_Pictographic}/u;
  const forbiddenVeRx = new RegExp(['Visual' + 'Editor', 'views/' + 've/'].join('|'));

  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Forbidden emoji found in ${rel}`);
    assert.equal(forbiddenVeRx.test(src), false, `Forbidden Visual-Editor reference found in ${rel}`);
  }
});
