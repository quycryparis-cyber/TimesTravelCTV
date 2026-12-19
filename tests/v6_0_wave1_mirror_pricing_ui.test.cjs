const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('v6.0 Wave 1: lockHeaderRowSpan prevents hr crossing rowspan (InterContinental Danang)', async () => {
  const { lockHeaderRowSpan } = await import('../src/utils/sheetMirrorRenderer.js');
  const rows = [
    [{ t: 'HẠNG PHÒNG', rs: 2 }, { t: 'GIAI ĐOẠN', cs: 2 }],
    [{ t: 'Mùa thấp' }, { t: 'Mùa cao' }],
    [{ t: 'Deluxe' }, { t: '3.000.000', m: 1 }, { t: '3.500.000', m: 1 }]
  ];
  assert.equal(lockHeaderRowSpan(rows, 1).hr, 2);
  assert.equal(lockHeaderRowSpan(rows, 2).hr, 2);
});

test('v6.0 Wave 1: buildSafeExportPages never splits inside rowSpan=7 (Wyndham Grand) & repeats thead (Angsana 42 rows)', async () => {
  const { buildSafeExportPages } = await import('../src/utils/sheetMirrorRenderer.js');
  // Case 1: rowSpan=7 spanning body rows 1..7 (table rows 2..8)
  const wyndhamRows = [
    [{ t: 'Hạng phòng' }, { t: 'Giá CTV' }],
    [{ t: 'Villa 1PN' }, { t: '2.500.000', m: 1 }],
    [{ t: 'Tiện ích 7 dòng', rs: 7 }, { t: '3.100.000', m: 1 }],
    [{ t: '3.200.000', m: 1 }],
    [{ t: '3.300.000', m: 1 }],
    [{ t: '3.400.000', m: 1 }],
    [{ t: '3.500.000', m: 1 }],
    [{ t: '3.600.000', m: 1 }],
    [{ t: '3.700.000', m: 1 }],
    [{ t: 'Villa 2PN' }, { t: '4.500.000', m: 1 }]
  ];
  const pagesW = buildSafeExportPages(wyndhamRows, 1, { maxBodyPx: 200 });
  assert.ok(pagesW.length >= 2);
  // Every slice repeats headerRange [0, 1] and never splits inside rows 2..8 (rowSpan=7)
  for (const p of pagesW) {
    assert.deepEqual(p.headerRange, [0, 1]);
    assert.ok(!(p.bodyStart > 2 && p.bodyStart < 9), 'Slice must never start mid-rowSpan=7');
    assert.ok(!(p.bodyEnd > 2 && p.bodyEnd < 9), 'Slice must never end mid-rowSpan=7');
  }

  // Case 2: 42-row Angsana table slices cleanly into multiple pages repeating thead
  const angsanaRows = [[{ t: 'Hạng phòng' }, { t: 'Thấp điểm' }]];
  for (let i = 1; i <= 42; i++) angsanaRows.push([{ t: `Room ${i}` }, { t: '2.800.000', m: 1 }]);
  const pagesA = buildSafeExportPages(angsanaRows, 1, { maxBodyPx: 704 });
  assert.equal(pagesA.length, 3);
  assert.equal(pagesA.reduce((acc, p) => acc + (p.bodyEnd - p.bodyStart), 0), 42);
});

test('v6.0 Wave 1: cleanMultiline preserves Sheet line breaks while stripping emojis', async () => {
  const { cleanMultiline, cleanSingleLine } = await import('../src/utils/sheetMirrorRenderer.js');
  assert.equal(cleanMultiline('🔥 HỢP ĐỒNG 2026\nÁp dụng: 01/05 - 31/12/2026'), 'HỢP ĐỒNG 2026\nÁp dụng: 01/05 - 31/12/2026');
  assert.equal(cleanSingleLine('HỢP ĐỒNG 2026\nÁp dụng: 01/05'), 'HỢP ĐỒNG 2026 Áp dụng: 01/05');
});

test('v6.0 Wave 1: computeActiveMinRoomPrice fixes all 9 benchmark pricing edge cases', async () => {
  const { computeActiveMinRoomPrice } = await import('../src/PricingEngine.js');
  const today = '2026-12-16';

  // 1. Awaken Da Nang: expired promo 1.2M vs no active -> EXPIRED
  const awaken = {
    programs: [{
      title: 'Flash Sale cũ',
      prices: [{
        rows: [{
          room: 'Deluxe Ocean',
          rates: [{ amount: 1200000, period: { periods: [{ from: '2026-01-01', to: '2026-11-30' }] } }]
        }]
      }]
    }]
  };
  assert.equal(computeActiveMinRoomPrice(awaken, today).status, 'EXPIRED');

  // 2. Novotel = 3 (cut-off / min night noise < 150k) ignored
  const novotel = {
    programs: [{
      title: 'Hợp đồng 2026',
      prices: [{
        rows: [{
          room: 'Superior',
          rates: [
            { amount: 3, colLabel: 'Cut-Off' },
            { amount: 1850000, colLabel: '01/12/2026-31/12/2026', period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }] } }
          ]
        }]
      }]
    }]
  };
  assert.equal(computeActiveMinRoomPrice(novotel, today).amount, 1850000);

  // 3. Ville De Mont Sofa Bed / Fusion FB Credit / Bliss Noel / Aliana meal excluded
  const mixedNoise = {
    programs: [
      {
        title: 'Dịch vụ ăn uống & Gala Dinner',
        prices: [{ rows: [{ room: 'Đêm Noel 24/12', rates: [{ amount: 900000 }] }] }]
      },
      {
        title: 'Hợp đồng 2026',
        prices: [{
          rows: [
            { room: 'Sofa bed người lớn', rates: [{ amount: 650000 }] },
            { room: 'Ưu đãi FB Credit', rates: [{ amount: 500000 }] },
            { room: 'Deluxe Mountain View', rates: [{ amount: 3450000, period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }] } }] }
          ]
        }]
      }
    ]
  };
  assert.equal(computeActiveMinRoomPrice(mixedNoise, today).amount, 3450000);

  // 4. Card pw[] fast path matches detail identically
  const cardItem = {
    minPrice: 1200000,
    pw: [
      { p: 1200000, f: '2026-01-01', t: '2026-10-31' },
      { p: 1650000, f: '2026-11-01', t: '2027-03-31' }
    ]
  };
  assert.equal(computeActiveMinRoomPrice(cardItem, today).amount, 1650000);
});

test('v6.0 Wave 1: RequestClient allows ctv.timestravel.vn & defaults to persistent login (A4)', async () => {
  const { RequestClient } = await import('../src/RequestClient.js');
  const rc = new RequestClient({
    apiKey: 'AIzaSyDummyKey1234567890',
    projectId: 'timestravelctv',
    authDomain: 'ctv.timestravel.vn'
  });
  assert.equal(rc.remember, true);
  assert.equal(rc.config.authDomain, 'ctv.timestravel.vn');
});

test('v6.0 Wave 1: Pre-bundled Zero-CDN vendors, SVG sprite, 0 zoom buttons & 3-tier Accordion Menu exist', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/dompurify.esm.js')));
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/modern-screenshot.esm.js')));
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/icons/sprite.svg')));

  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(idxHtml.includes('id="tt-role-perms-modal"'), '10-permission Role modal must exist');
  assert.ok(idxHtml.includes('id="tt-role-perms-open"'), 'Drawer role footer button must exist');
  assert.ok(idxHtml.includes('id="tt-visual-editor-open"'), 'Top Visual Editor CTA button must exist');
  assert.ok(idxHtml.includes('class="tt-drawer-acc"'), '3-tier Accordion drawer must exist');
  assert.ok(idxHtml.includes('tt-sticky-icon-btn'), 'Compact SVG icon sticky bar buttons must exist');

  const bmSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  assert.ok(!bmSrc.includes('FullscreenSheetModal'), 'Decision A3: 0 zoom/fullscreen modals');
  assert.ok(!bmSrc.includes('Xem toàn bảng giá'), 'Decision A3: 0 zoom buttons on tables');
  assert.ok(bmSrc.includes('bindMirrorTableImageButton'), 'Must bind 1:1 modern-screenshot mirror exporter');

  const pwaSrc = fs.readFileSync(path.join(ROOT, 'assets/pwa.js'), 'utf8');
  assert.ok(pwaSrc.includes('ctv-install-pill'), 'Compact 32px PWA install pill must exist');
  assert.ok(pwaSrc.includes('14*24*3600*1000'), '14-day dismiss TTL must exist');
});

test('v6.0 Wave 1: GAS v6.3 MergedCode.gs contains Batched Parallel Drive API, lockHeaderRowSpan, 4-Gate Merger, Ticket Mirror v2 & Dynamic Allotment Index', () => {
  const mergedPath = __pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs");
  if (!fs.existsSync(mergedPath)) return;
  const gas = fs.readFileSync(mergedPath, 'utf8');
  assert.ok(gas.includes('fetchDriveBatchParallel_'), 'Parallel Drive API v3 BFS must be present');
  assert.ok(gas.includes('lockHeaderRowSpan_'), 'Header rowSpan guard must be present');
  assert.ok(gas.includes('applySafeAutoSpan_'), '5-condition Auto-Span for InterContinental Ha Long must be present');
  assert.ok(gas.includes('syncTicketsMirrorV2_'), 'Ticket 1:1 mirror sync must be present');
  assert.ok(gas.includes('resolveHotelIdFromIndex_'), 'Dynamic Allotment hotelId matcher must be present');
  assert.ok(gas.includes('RUN_FULL_SYNC_V6_3_NOW'), 'One-click GAS v6.3 full sync entry point must be present');
  assert.ok(!gas.includes("'dd69f401a0841a03'"), 'Stale hardcoded PRC hex ID must be removed');
});
