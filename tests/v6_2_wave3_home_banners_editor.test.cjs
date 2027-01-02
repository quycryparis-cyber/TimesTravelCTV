const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('v6.2 Wave 3: Mobile 5-hotel cap lifts immediately on search/province/showAll and never caps Desktop', async () => {
  const { computeVisibleHotels, MOBILE_HOME_HOTEL_LIMIT } = await import('../src/views/BenchmarkHub.js');
  assert.equal(MOBILE_HOME_HOTEL_LIMIT, 5);
  const hotels = Array.from({ length: 321 }, (_, i) => ({ id: 'h' + i, hotelName: 'Hotel ' + i, area: i % 2 ? 'Miền Trung' : 'Miền Nam', province: i % 2 ? 'Đà Nẵng' : 'Phú Quốc', minPrice: 2000000 + i * 1000 }));

  const mobDefault = computeVisibleHotels(hotels, { isMobile: true, showAll: false, tab: 'hotels', q: '', province: '' });
  assert.equal(mobDefault.capped, true);
  assert.equal(mobDefault.visible.length, 5);
  assert.equal(mobDefault.total, 321);

  const mobSearched = computeVisibleHotels(hotels, { isMobile: true, showAll: false, tab: 'hotels', q: 'Phú Quốc', province: '' });
  assert.equal(mobSearched.capped, false);
  assert.equal(mobSearched.visible.length, 321);

  const mobProv = computeVisibleHotels(hotels, { isMobile: true, showAll: false, tab: 'hotels', q: '', province: 'Đà Nẵng' });
  assert.equal(mobProv.capped, false);

  const mobShowAll = computeVisibleHotels(hotels, { isMobile: true, showAll: true, tab: 'hotels', q: '', province: '' });
  assert.equal(mobShowAll.capped, false);
  assert.equal(mobShowAll.visible.length, 321);

  const desk = computeVisibleHotels(hotels, { isMobile: false, showAll: false, tab: 'hotels', q: '', province: '' });
  assert.equal(desk.capped, false);
  assert.equal(desk.visible.length, 321);
});

test('v6.2 Wave 3: 6 Hybrid Home Banners (auto/manual + expiresAt auto-revert + 4-Tier Image Fallback, 0% empty boxes)', async () => {
  const { resolveHomeBanners, resolveBannerImage4Tier, FALLBACK_BANNER_IMAGES } = await import('../src/views/HomeBannerGrid.js');

  // Verify all 6 bundled WebP fallback banners exist and total < 180 KB
  let totalBytes = 0;
  for (const rel of Object.values(FALLBACK_BANNER_IMAGES)) {
    const abs = path.join(ROOT, rel.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(abs), `Missing fallback banner: ${rel}`);
    totalBytes += fs.statSync(abs).size;
  }
  assert.ok(totalBytes > 20_000 && totalBytes < 180 * 1024, `Fallback WebP bundle must be < 180 KB, got ${totalBytes}`);

  const hotels = [
    { id: 'h-new-1', hotelName: 'Shilla Monogram Đà Nẵng', province: 'Đà Nẵng', stars: 5, minPrice: 3200000, updatedAt: '2026-12-16' },
    { id: 'h-new-2', hotelName: 'InterContinental Phú Quốc', province: 'Phú Quốc', stars: 5, minPrice: 4100000, updatedAt: '2026-12-15' },
    { id: 'h-com-1', hotelName: 'Wyndham Grand Phú Quốc', province: 'Phú Quốc', stars: 5, specialTypes: ['commit'], minPrice: 1850000 },
    { id: 'h-com-2', hotelName: 'Silk Path Grand Sapa', province: 'Sa Pa', stars: 5, specialTypes: ['commit'], minPrice: 2100000 },
    { id: 'h-vou-1', hotelName: 'Emeralda Ninh Bình', province: 'Ninh Bình', stars: 4, specialTypes: ['voucher'], minPrice: 1550000 }
  ];

  const resolved = resolveHomeBanners({
    hotels,
    todayIso: '2026-12-17',
    siteContent: {
      deals: [{ id: 'd1', kind: 'HOT_DEAL', badge: 'FLASH SALE', title: 'Ưu đãi Giáng Sinh Đà Nẵng', hotelId: 'h-new-1', active: true }],
      design: {
        hotelMedia: { 'h-new-1': { isNew: true, thumbnail: 'https://lh3.googleusercontent.com/d/abc123=w1200' } },
        homeBanners: [
          // Active manual pin
          { id: 'new_1', mode: 'manual', expiresAt: '2026-12-31', title: 'Banner Ghim Noel', badge: 'NOEL HOT', hotelId: 'h-new-1', imageUrl: 'https://media.timestravel.vn/banners/noel.webp' },
          // Expired manual pin -> MUST auto-revert to auto!
          { id: 'commit_1', mode: 'manual', expiresAt: '2026-12-10', title: 'Banner Hết Hạn Cũ', badge: 'CŨ' }
        ]
      }
    }
  });

  assert.equal(resolved.length, 6);
  assert.deepEqual(resolved.map((b) => b.id), ['new_1', 'new_2', 'commit_1', 'commit_2', 'voucher_1', 'hot_1']);
  assert.equal(resolved[0].effectiveMode, 'manual');
  assert.equal(resolved[0].title, 'Banner Ghim Noel');
  assert.equal(resolved[0].imageTier, 1);

  assert.equal(resolved[2].effectiveMode, 'auto', 'Expired manual banner must auto-revert to auto');
  assert.equal(resolved[2].expiredManual, true);
  assert.notEqual(resolved[2].title, 'Banner Hết Hạn Cũ');

  // 0% empty boxes: EVERY slot has a non-empty imageUrl (real or regional WebP fallback)
  for (const b of resolved) {
    assert.ok(b.imageUrl && b.imageUrl.length > 5, `Slot ${b.id} must always have an image`);
  }

  // Tier-4 regional mapping verification
  const sapaFallback = resolveBannerImage4Tier({ hotel: { id: 'no-img', province: 'Sa Pa' }, hotels: [], hotelMedia: {} });
  assert.equal(sapaFallback.tier, 4);
  assert.equal(sapaFallback.url, FALLBACK_BANNER_IMAGES.mountain);
});

test('v6.2 Wave 3: 7 Anchor Zones, 7 Responsive Templates & XSS Sanitizer block script/onerror/javascript', async () => {
  const { VISUAL_ZONES, BLOCK_TEMPLATES, createDefaultBlock, sanitizeZoneHtml } = await import('../src/utils/ZoneRenderer.js');
  assert.equal(VISUAL_ZONES.length, 7);
  assert.equal(BLOCK_TEMPLATES.length, 7);

  for (const tpl of BLOCK_TEMPLATES) {
    const blk = createDefaultBlock(tpl.type);
    assert.equal(blk.type, tpl.type);
    assert.ok(blk.id.startsWith('blk_'));
  }

  const dirty = '<h3>Xin chào</h3><script>alert(1)</script><img src=x onerror="alert(2)"><a href="javascript:alert(3)">Bấm</a><p onclick="evil()">OK</p>';
  const clean = sanitizeZoneHtml(dirty);
  assert.ok(!/<script/i.test(clean));
  assert.ok(!/onerror/i.test(clean));
  assert.ok(!/onclick/i.test(clean));
  assert.ok(!/javascript:/i.test(clean));
  assert.ok(clean.includes('Xin chào'));
  assert.ok(clean.includes('OK'));
});

test('v6.2 Wave 3: VisualEditor WCAG contrast, 50-step Undo/Redo, draftRev conflict guard & 15-version History Restore', async () => {
  const {
    computeWcagContrast,
    createEditorHistory,
    buildPublishedDesignPayload,
    restoreFromHistorySnapshot
  } = await import('../src/views/VisualEditor.js');

  // 1. WCAG contrast check
  const emeraldOnLight = computeWcagContrast('#133C31', '#F8F7F3');
  assert.equal(emeraldOnLight.passAA, true);
  assert.ok(emeraldOnLight.ratio >= 7);
  const badLowContrast = computeWcagContrast('#EEEEEE', '#FFFFFF');
  assert.equal(badLowContrast.passAA, false);

  // 2. Undo/Redo 50 steps
  const hist = createEditorHistory({ step: 0 }, 50);
  for (let i = 1; i <= 55; i++) hist.push({ step: i });
  assert.equal(hist.status().length, 50);
  assert.equal(hist.current().step, 55);
  assert.equal(hist.undo().step, 54);
  assert.equal(hist.redo().step, 55);

  // 3. draftRev conflict guard & 15-version cap
  const conflictRes = buildPublishedDesignPayload({
    draftDesign: { zones: { home_top: [{ id: 'a' }] } },
    baseRev: 2,
    serverDesign: { designRev: 3, publishedBy: 'other@timestravel.vn', updatedAt: '2026-12-17T01:00:00Z' }
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);

  const okPub = buildPublishedDesignPayload({
    draftDesign: { zones: { home_top: [{ id: 'new' }] } },
    baseRev: 3,
    serverDesign: { designRev: 3, zones: { home_top: [{ id: 'old' }] }, history: Array.from({ length: 16 }, (_, i) => ({ rev: i + 1, snapshot: {} })) },
    actorEmail: 'book.timestravel@gmail.com'
  });
  assert.equal(okPub.ok, true);
  assert.equal(okPub.nextRev, 4);
  assert.equal(okPub.payload.history.length, 15, 'History must cap at 15 snapshots');

  // 4. 1-click History Restore
  const restored = restoreFromHistorySnapshot(okPub.payload, okPub.payload.history[0], 'book.timestravel@gmail.com');
  assert.equal(restored.designRev, 5);
  assert.equal(restored.zones.home_top[0].id, 'old');
});

test('v6.2 Wave 3: Zero-KB CTV isolation, Self-hosted SortableJS, CropRect & Unified MediaUploader', async () => {
  const prompt4Src = fs.readFileSync(path.join(ROOT, 'assets/prompt4.js'), 'utf8');
  assert.ok(!prompt4Src.includes("from '../src/views/VisualEditor.js'"), 'VisualEditor MUST NOT be statically imported in CTV boot bundle');
  assert.ok(prompt4Src.includes('loadVisualEditor'), 'VisualEditor must load dynamically via lazyVendor');
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/editor/sortable.esm.js')), 'SortableJS must be self-hosted zero-CDN');
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/visual-editor.css')), 'Visual Editor CSS must be split for lazy-load');

  const designSrc = fs.readFileSync(path.join(ROOT, 'src/views/DesignStudio.js'), 'utf8');
  assert.ok(designSrc.includes('compressAndUploadMedia'), 'DesignStudio must use unified WebP MediaUploader');
  const ltSrc = fs.readFileSync(path.join(ROOT, 'src/views/LandtourEditor.js'), 'utf8');
  assert.ok(ltSrc.includes('compressAndUploadMedia'), 'LandtourEditor must use unified WebP MediaUploader');

  const { computeCropRect } = await import('../src/utils/ImageCompressor.js');
  const crop1610 = computeCropRect(1920, 1080, { aspectRatio: 16 / 10 });
  assert.equal(crop1610.sh, 1080);
  assert.equal(crop1610.sw, 1728);
  assert.equal(crop1610.sx, 96);
});
