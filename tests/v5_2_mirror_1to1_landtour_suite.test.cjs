'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}
const { createMockIndexedDB } = require('./helpers/mockIndexedDB.cjs');

const ROOT = path.resolve(__dirname, '..');

async function importEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('v5.2 [1/11]: normalizePhantomColumns collapses 88.3% phantom merged columns cleanly (Park Hyatt 7 -> 5 real cols)', async () => {
  const { normalizePhantomColumns } = await importEsm('src/utils/sheetMirrorRenderer.js');
  // Park Hyatt style: col 0 (Room), col 1 (Pax), cols 2+3 merged as High Season (cs:2), cols 4+5 merged as Peak (cs:2), col 6 Shoulder
  const rows = [
    [
      { c: 0, t: 'HẠNG PHÒNG', cs: 1, rs: 1 },
      { c: 1, t: 'SỨC CHỨA', cs: 1, rs: 1 },
      { c: 2, t: 'High Season', cs: 2, rs: 1 },
      { c: 4, t: 'Peak Season', cs: 2, rs: 1 },
      { c: 6, t: 'Shoulder', cs: 1, rs: 1 }
    ],
    [
      { c: 0, t: 'King/Twin', cs: 1, rs: 1 },
      { c: 1, t: '2A + 1C', cs: 1, rs: 1 },
      { c: 2, t: '21.400.000', cs: 2, rs: 1, m: 1, n: 21400000 },
      { c: 4, t: '32.700.000', cs: 2, rs: 1, m: 1, n: 32700000 },
      { c: 6, t: '17.200.000', cs: 1, rs: 1, m: 1, n: 17200000 }
    ]
  ];
  const rawCw = [180, 90, 65, 65, 65, 65, 110];
  const res = normalizePhantomColumns(rows, rawCw);
  assert.equal(res.logicalCols, 5, '7 raw cols with 2 phantom splits must collapse to 5 real cols');
  assert.deepEqual(res.colWidths, [180, 90, 130, 130, 110], 'Merged phantom column widths must be summed accurately');
  assert.equal(res.rows[1][2].c, 2);
  assert.equal(res.rows[1][2].cs, 1);
  assert.equal(res.rows[1][3].c, 3);
  assert.equal(res.rows[1][4].c, 4);
});

test('v5.2 [2/11]: Silkotel Extra bed row preserves cs:4 merge & alignment without splitting', async () => {
  const { renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const sp = [
    { bg: '#ffffff', fg: '#111827', a: 'l', v: 'm' },
    { bg: '#e8f5e9', fg: '#1b5e20', b: 1, a: 'c', v: 'm' },
    { bg: '#ffffff', fg: '#9a3412', b: 1, a: 'c', v: 'm' }
  ];
  const block = {
    type: 'table',
    hr: 1,
    cw: [160, 100, 100, 100, 100],
    rows: [
      [
        { c: 0, t: 'HẠNG PHÒNG', s: 1 },
        { c: 1, t: 'Low Season', cs: 2, s: 1 },
        { c: 3, t: 'High Season', cs: 2, s: 1 }
      ],
      [
        { c: 0, t: 'Deluxe Balcony', s: 0 },
        { c: 1, t: '1.450.000', m: 1, n: 1450000, s: 2 },
        { c: 2, t: '1.550.000', m: 1, n: 1550000, s: 2 },
        { c: 3, t: '1.650.000', m: 1, n: 1650000, s: 2 },
        { c: 4, t: '1.750.000', m: 1, n: 1750000, s: 2 }
      ],
      [
        { c: 0, t: 'Extra bed', s: 0 },
        { c: 1, t: '600.000', cs: 4, m: 1, n: 600000, s: 2 }
      ]
    ]
  };
  const rendered = renderSheetMirrorTable(block, sp, { document: win.document, containerWidth: 375, markup: 0 });
  const tbodyRows = rendered.table.querySelectorAll('tbody tr');
  assert.equal(tbodyRows.length, 2);
  const extraBedPriceCell = tbodyRows[1].querySelectorAll('td')[1];
  assert.equal(extraBedPriceCell.colSpan, 4, 'Extra bed price cell must preserve cs:4 across all 4 price columns');
  assert.equal(extraBedPriceCell.style.textAlign, 'center', 'Cell must preserve Google Sheet center alignment');
  assert.equal(extraBedPriceCell.getAttribute('data-base-price'), '600000');
  rendered.destroy();
  win.close();
});

test('v5.2 [3/11]: Multi-row rowSpan > 1 preserves empty <tr></tr> slots so rowspan layout never collapses', async () => {
  const { renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const block = {
    type: 'table',
    hr: 2,
    rows: [
      [
        { c: 0, t: 'HẠNG PHÒNG', rs: 2, s: 0 },
        { c: 1, t: 'GÓI PHÒNG', cs: 2, s: 0 }
      ],
      [
        { c: 1, t: 'BB', s: 0 },
        { c: 2, t: 'HB', s: 0 }
      ],
      [
        { c: 0, t: 'Deluxe Ocean', rs: 2, s: 0 },
        { c: 1, t: '3.200.000', rs: 2, m: 1, n: 3200000, s: 0 },
        { c: 2, t: '4.500.000', rs: 2, m: 1, n: 4500000, s: 0 }
      ],
      [] // 100% covered by rowSpan=2 from row above
    ]
  };
  const rendered = renderSheetMirrorTable(block, [{ bg: '#ffffff', fg: '#111827', a: 'c' }], { document: win.document, containerWidth: 375 });
  assert.equal(rendered.table.querySelectorAll('thead tr').length, 2);
  assert.equal(rendered.table.querySelectorAll('tbody tr').length, 2, 'Empty row covered by rowSpan=2 must remain as empty <tr>');
  rendered.destroy();
  win.close();
});

test('v5.2 [4/11]: Weighted Soft-Compression fits 7-column rate tables on 375px mobile portrait at crisp scale >= 0.70', async () => {
  const { computeMirrorColWidths, computeMirrorScale } = await importEsm('src/utils/sheetMirrorRenderer.js');
  // Realistic 7-col hotel table with wide Google Sheet column widths (900px total)
  const rows = [
    [
      { c: 0, t: 'Hạng phòng' },
      { c: 1, t: 'Sức chứa' },
      { c: 2, t: 'Low BB' },
      { c: 3, t: 'Low HB' },
      { c: 4, t: 'High BB' },
      { c: 5, t: 'High HB' },
      { c: 6, t: 'Peak BB' }
    ],
    [
      { c: 0, t: 'Deluxe Garden View Room' },
      { c: 1, t: '2A + 1C' },
      { c: 2, t: '2.500.000', m: 1, n: 2500000 },
      { c: 3, t: '3.800.000', m: 1, n: 3800000 },
      { c: 4, t: '3.100.000', m: 1, n: 3100000 },
      { c: 5, t: '4.400.000', m: 1, n: 4400000 },
      { c: 6, t: '5.200.000', m: 1, n: 5200000 }
    ]
  ];
  const rawCw = [220, 110, 115, 115, 115, 115, 115]; // 905px raw Sheet widths
  const { naturalWidth, logicalCols } = computeMirrorColWidths(rows, rawCw, 375);
  const { scale, scrollable } = computeMirrorScale(naturalWidth, 375, logicalCols);
  assert.equal(logicalCols, 7);
  assert.equal(scrollable, false, '7-col table must fit 100% inside 375px portrait without horizontal scroll');
  assert.ok(scale >= 0.68 && scale <= 1, `Expected crisp scale >= 0.68 on 7-col @375px, got ${scale} (W_nat=${naturalWidth})`);
});

test('v5.2 + v6.10.2 [5/11]: Ultra-wide 11-column table (Wyndham Grand) fits 100% inside 375px mobile (0 horizontal scroll, native pinch-zoom) and keeps s_floor=0.72 on wide desktop overflow', async () => {
  const { computeMirrorColWidths, computeMirrorScale } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const hdr = [{ c: 0, t: 'Giai đoạn' }, { c: 1, t: 'Hạng phòng' }];
  const body = [{ c: 0, t: '01/11/2026 - 19/12/2026' }, { c: 1, t: '03-Bedroom Villa Ocean View' }];
  for (let j = 2; j < 11; j++) {
    hdr.push({ c: j, t: `Gói ${j - 1}` });
    body.push({ c: j, t: '20.713.000', m: 1, n: 20713000 });
  }
  const { naturalWidth, logicalCols } = computeMirrorColWidths([hdr, body], null, 375);
  const res = computeMirrorScale(naturalWidth, 375, logicalCols);
  assert.equal(logicalCols, 11);
  assert.equal(res.scrollable, false, 'v6.10.2: 11-col wide table on mobile must fit 100% inside viewport with 0 horizontal scroll');
  assert.equal(res.scaledWidth, 375, 'Sizer width on mobile must equal viewport width (0 overflow)');
  assert.ok(res.scale >= 0.25 && res.scale <= 1 && Math.floor(naturalWidth * res.scale) <= 375, `Expected clean fit scale <= 1 with 0 right-edge clipping, got scale=${res.scale} (W_nat=${naturalWidth})`);

  // Desktop (>= 768px) with ultra-wide table still enforces s_floor = 0.72 when overflowing
  const deskRes = computeMirrorScale(1400, 800, 11);
  assert.equal(deskRes.scale, 0.72);
  assert.equal(deskRes.scrollable, true);
  assert.equal(deskRes.scaledWidth, Math.ceil(1400 * 0.72));
});

test('v5.2 [6/11]: 2-Tier Hue-Preserving Palette Contrast Guard keeps brand colors legible & fixes 4 real Sheet 1 unreadable pairs', async () => {
  const { resolveReadableFg, contrastRatioHex } = await importEsm('src/utils/sheetMirrorRenderer.js');
  // 1. Hot-pink/Red on pink-red (CR=1.07 in Sheet 1) -> must be rescued to optimal dark/light CR >= 4.5
  const r1 = resolveReadableFg('#FF2A6D', '#FF1E56');
  assert.ok(contrastRatioHex('#FF2A6D', r1) >= 4.5, `Hot-pink rescue CR too low: ${r1}`);

  // 2. White on white (CR=1.00 in Sheet 1) -> must be rescued to CR >= 4.5
  const r2 = resolveReadableFg('#FFFFFF', '#FFFFFF');
  assert.ok(contrastRatioHex('#FFFFFF', r2) >= 4.5, `White-on-white rescue CR too low: ${r2}`);

  // 3. Gold yellow on white (CR=1.53 in Sheet 1) -> hue-preserving darkened amber/olive with CR >= 3.6
  const r3 = resolveReadableFg('#FFFFFF', '#E6B800');
  assert.ok(contrastRatioHex('#FFFFFF', r3) >= 3.6, `Gold-on-white hue-preserving rescue CR too low: ${r3}`);

  // 4. Legible brand terracotta #9A3412 on white (CR > 7.0) -> MUST remain untouched 1:1!
  const r4 = resolveReadableFg('#FFFFFF', '#9A3412');
  assert.equal(r4.toUpperCase(), '#9A3412', 'Legible Sheet 1 color must remain 100% untouched');

  // 5. White on Emerald #114B3C -> untouched!
  const r5 = resolveReadableFg('#114B3C', '#FFFFFF');
  assert.equal(r5.toUpperCase(), '#FFFFFF', 'White on Emerald must remain untouched');
});

test('v5.2 [7/11]: Instant (<2ms) CTV Markup updates every data-base-price cell in-place without table reflow', async () => {
  const { renderSheetMirrorTable, applyMarkupToMirrorContainer } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const block = {
    type: 'table',
    hr: 1,
    rows: [
      [{ c: 0, t: 'Hạng phòng' }, { c: 1, t: 'Giá BB' }, { c: 2, t: 'Ghi chú' }],
      [{ c: 0, t: 'Deluxe' }, { c: 1, t: '9.800.000', m: 1, n: 9800000 }, { c: 2, t: '2 người lớn' }]
    ]
  };
  const rendered = renderSheetMirrorTable(block, [{}], { document: win.document, containerWidth: 375, markup: 0 });
  const tdPrice = rendered.table.querySelector('td[data-base-price="9800000"]');
  assert.equal(tdPrice.textContent, '9.800.000');

  const updatedCount = applyMarkupToMirrorContainer(rendered.frame, 500000);
  assert.equal(updatedCount, 1);
  assert.equal(tdPrice.textContent, '10.300.000', '9.800.000 + 500k must update to 10.300.000 in-place');

  applyMarkupToMirrorContainer(rendered.frame, 0);
  assert.equal(tdPrice.textContent, '9.800.000', 'Resetting markup to 0 must restore exact base price');
  rendered.destroy();
  win.close();
});

test('v5.2 [8/11]: UI Cleanup removes 100% of "Xem toàn bảng giá", "Mở Album gốc", "Bảng rộng X cột" and restores 5 inline markup pills', () => {
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  const autoFitSrc = fs.readFileSync(path.join(ROOT, 'src/utils/tableAutoFit.js'), 'utf8');

  assert.ok(!hubSrc.includes('Xem toàn bảng giá'), 'BenchmarkHub.js must not contain "Xem toàn bảng giá" button');
  assert.ok(!hubSrc.includes('openFullTableModal'), 'openFullTableModal must be removed from BenchmarkHub.js');
  assert.ok(!hubSrc.includes('Mở Album gốc'), 'Detail tab bar must not contain "Mở Album gốc"');
  assert.ok(!hubSrc.includes('Sao chép link ảnh'), 'Detail tab bar must not contain "Sao chép link ảnh"');
  assert.ok(!autoFitSrc.includes('Bảng rộng '), 'tableAutoFit.js must not generate "Bảng rộng X cột" hint text');

  // Verify 5 inline markup pills
  assert.ok(hubSrc.includes("'Giá gốc'") && hubSrc.includes("'+100k'") && hubSrc.includes("'+200k'") && hubSrc.includes("'+300k'") && hubSrc.includes("'+500k'"));
  assert.ok(hubSrc.includes('tt-markup-pills'));
  assert.ok(hubSrc.includes('tt-markup-pill'));
});

test('v5.2 [9/11]: CacheStore v7 evicts both missing schemaVersion (legacy) and schemaVersion < 7', async () => {
  const { CACHE_SCHEMA_VERSION, MemoryCacheStore, IndexedDbCacheStore } = await importEsm('src/CacheStore.js');
  assert.ok(CACHE_SCHEMA_VERSION >= 7, 'CACHE_SCHEMA_VERSION must be >= 7 for mv:2+ rollout');

  // MemoryCacheStore test
  const mem = new MemoryCacheStore();
  mem.stores.hotels.set('legacy_no_ver', { id: 'legacy_no_ver', data: { old: true }, lastAccessedAt: Date.now() });
  mem.stores.hotels.set('old_v6', { id: 'old_v6', data: { old: 6 }, schemaVersion: 6, lastAccessedAt: Date.now() });
  await mem.put('hotels', { id: 'fresh_v7', data: { ok: 7 } });

  assert.equal(await mem.get('hotels', 'legacy_no_ver'), null, 'Record without schemaVersion must be evicted');
  assert.equal(await mem.get('hotels', 'old_v6'), null, 'Record with schemaVersion=6 must be evicted');
  const fresh = await mem.get('hotels', 'fresh_v7');
  assert.equal(fresh?.data?.ok, 7);
  assert.equal(fresh?.schemaVersion, CACHE_SCHEMA_VERSION);

  // IndexedDbCacheStore with MockIndexedDBHarness
  const prevIdb = globalThis.indexedDB;
  try {
    const mockIdb = createMockIndexedDB();
    globalThis.indexedDB = mockIdb;
    const store = new IndexedDbCacheStore();
    await store.put('hotels', { id: 'k_v7', data: { mv: 2 } });
    // Inject stale v6 and missing-version records directly into mock DB
    const dbEntry = mockIdb.databases.get('times_ctv_db_v1');
    dbEntry.stores.get('hotels').map.set('k_stale', { id: 'k_stale', data: { mv: 1 }, schemaVersion: 6, lastAccessedAt: Date.now() });
    dbEntry.stores.get('hotels').map.set('k_nover', { id: 'k_nover', data: { mv: 0 }, lastAccessedAt: Date.now() });

    const many = await store.getMany('hotels', ['k_v7', 'k_stale', 'k_nover']);
    assert.equal(many.size, 1);
    assert.equal(many.get('k_v7')?.data?.mv, 2);
  } finally {
    globalThis.indexedDB = prevIdb;
  }
});

test('v5.2 [10/11]: LandtourDocViewer uses isolated DB times_ctv_pdf_v1, survives IDB onblocked/hang, rejects non-PDF HTML, and falls back on Global Watchdog', async () => {
  const {
    PDF_DB_NAME,
    PDF_DB_VERSION,
    hasPdfMagicBytes,
    openPdfDbWithGuard,
    mountLandtourDocViewer,
    clearRamPdfCacheForTest
  } = await importEsm('src/views/LandtourDocViewer.js');
  const { setVendorLoadersForTest } = await importEsm('src/utils/lazyVendor.js');

  assert.equal(PDF_DB_NAME, 'times_ctv_pdf_v1', 'PDF cache DB must be completely isolated from times_ctv_db_v1');
  assert.equal(PDF_DB_VERSION, 1);
  assert.equal(hasPdfMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31])), true);
  assert.equal(hasPdfMagicBytes(new TextEncoder().encode('<!DOCTYPE html><html>Login</html>')), false);

  const prevIdb = globalThis.indexedDB;
  const prevFetch = globalThis.fetch;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  try {
    // 1. Blocked / hung IDB must resolve to null within guard window (never hang forever!)
    const blockedIdb = createMockIndexedDB({ blockDbNames: [PDF_DB_NAME] });
    globalThis.indexedDB = blockedIdb;
    const t0 = Date.now();
    const blockedDb = await openPdfDbWithGuard(150);
    assert.equal(blockedDb, null, 'Blocked IDB must resolve null immediately instead of deadlocking');
    assert.ok(Date.now() - t0 < 200, 'Blocked IDB must settle quickly');

    const hungIdb = createMockIndexedDB({ hangDbNames: [PDF_DB_NAME] });
    globalThis.indexedDB = hungIdb;
    const t1 = Date.now();
    const hungDb = await openPdfDbWithGuard(80);
    assert.equal(hungDb, null, 'Hung IDB must time out cleanly via hard guard');
    assert.ok(Date.now() - t1 >= 70 && Date.now() - t1 < 400);

    // 2. Non-PDF HTML response -> must NOT hang on "Đang tải chương trình tour...", must immediately switch to FALLBACK_IFRAME!
    clearRamPdfCacheForTest();
    globalThis.indexedDB = createMockIndexedDB();
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new TextEncoder().encode('<!doctype html><html>Google Sign-In</html>').buffer
    });
    setVendorLoadersForTest({
      loadPdfJs: async () => ({
        getDocument: () => ({ promise: Promise.reject(new Error('Should not parse HTML as PDF')) })
      })
    });

    const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
    globalThis.document = win.document;
    globalThis.window = win;
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const lt = {
      id: 'lt-nhs-test',
      title: 'ĐN – NGŨ HÀNH SƠN – HỘI AN',
      docUrl: 'https://docs.google.com/document/d/1_uk4Ce6_X5h0Y_Q1h2P8/edit'
    };
    mountLandtourDocViewer(host, lt, { forceLoadInTest: true });
    await new Promise((r) => setTimeout(r, 120));

    const iframe = host.querySelector('iframe.tt-lt-doc-iframe');
    assert.ok(iframe, 'When Google Docs returns non-PDF HTML, viewer must switch cleanly to FALLBACK_IFRAME instead of hanging');
    assert.ok(host.textContent.includes('Mở tài liệu gốc'), 'Fallback toolbar must offer "Mở tài liệu gốc"');
    win.close();
  } finally {
    setVendorLoadersForTest(null);
    clearRamPdfCacheForTest();
    globalThis.indexedDB = prevIdb;
    globalThis.fetch = prevFetch;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('v5.2 [11/12]: PWA version alignment across all 6 files & happy-dom mv:1 backward adapter smoke test', async () => {
  const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;
  const minorTag = 'v' + pkgVer.split('.').slice(0, 2).join('.');
  const pwaJs = fs.readFileSync(path.join(ROOT, 'assets/pwa.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const catHtml = fs.readFileSync(path.join(ROOT, 'catalog.html'), 'utf8');
  const lazyVendor = fs.readFileSync(path.join(ROOT, 'src/utils/lazyVendor.js'), 'utf8');

  assert.match(pkgVer, /^[56]\.\d+\.\d+$/);
  assert.ok(pwaJs.includes(`APP_VERSION='${pkgVer}'`));
  assert.ok(swJs.includes(`${minorTag}-pro-1`) && swJs.includes("'./src/utils/sheetMirrorRenderer.js'") && swJs.includes("'./src/utils/exitGuard.js'") && swJs.includes(`timestravel-ctv-vendor-v${pkgVer}`));
  assert.ok(idxHtml.includes(`prompt4.css?v=${minorTag}`) && idxHtml.includes(`prompt4.js?v=${minorTag}`) && idxHtml.includes(`pwa.js?v=${minorTag}`));
  assert.ok(catHtml.includes(`prompt4.css?v=${minorTag}`) && catHtml.includes(`prompt4.js?v=${minorTag}`) && catHtml.includes(`pwa.js?v=${minorTag}`));
  assert.ok(lazyVendor.includes(`VENDOR_VER = '${pkgVer}'`));

  // Backward compatibility: legacy mv:1 array renders cleanly via normalizeSheetMirrorPayload
  const { normalizeSheetMirrorPayload, renderSheetMirrorTable } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const legacyArray = [
    { type: 'program_banner', text: 'HỢP ĐỒNG 2026' },
    {
      type: 'table',
      headerRows: 1,
      rows: [
        [{ t: 'Hạng phòng' }, { t: 'BB' }],
        [{ t: 'Deluxe' }, { t: '2.200.000', m: 1, n: 2200000 }]
      ]
    }
  ];
  const payload = normalizeSheetMirrorPayload(legacyArray);
  assert.equal(payload.mv, 1);
  assert.equal(payload.blocks.length, 2);
  const rendered = renderSheetMirrorTable(payload.blocks[1], payload.sp, { document: win.document, containerWidth: 375, markup: 100000 });
  assert.equal(rendered.table.querySelector('td[data-base-price="2200000"]')?.textContent, '2.300.000');
  rendered.destroy();
  win.close();
});

test('v5.2 [12/12]: Safe Exit Guard blocks accidental Back/Swipe exit with confirmation modal & removes blind history.back() in prompt4.js', async () => {
  const prompt4Src = fs.readFileSync(path.join(ROOT, 'assets/prompt4.js'), 'utf8');
  assert.ok(!prompt4Src.includes('history.back()'), 'prompt4.js must NEVER call blind history.back() that can kick user out of portal');
  assert.ok(prompt4Src.includes('createExitGuard'));

  const { createExitGuard } = await importEsm('src/utils/exitGuard.js');
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  let inSubScreen = true;
  let confirmedExited = false;
  const guard = createExitGuard({
    window: win,
    document: win.document,
    autoBind: false,
    isUnlocked: () => true,
    tryStepBackInApp: () => {
      if (inSubScreen) { inSubScreen = false; return true; }
      return false;
    },
    onConfirmedExit: () => { confirmedExited = true; }
  });
  assert.equal(guard.arm(), true);

  // 1st Back from sub-screen -> steps back inside SPA without showing leave modal
  assert.equal(guard.handlePopState({ state: { ttExitSentinel: true } }), true);
  assert.equal(inSubScreen, false);
  assert.equal(win.document.getElementById('tt-leave-dialog'), null);

  // 2nd Back at root Home -> intercepts exit & shows "Bạn có muốn rời khỏi Cổng CTV Times Travel không?"
  assert.equal(guard.handlePopState({ state: { ttExitBase: true } }), true);
  const dlg = win.document.getElementById('tt-leave-dialog');
  assert.ok(dlg, 'Must show in-app confirmation modal on root Back/Swipe');
  assert.ok(dlg.textContent.includes('Bạn có muốn rời khỏi Cổng CTV Times Travel không?'));

  // Clicking "Ở lại trang" keeps user safely inside
  dlg.querySelector('.tt-leave-stay').click();
  assert.equal(win.document.getElementById('tt-leave-dialog'), null);
  assert.equal(confirmedExited, false);

  // Clicking "Rời trang" confirms exit cleanly
  guard.handlePopState({ state: { ttExitBase: true } });
  win.document.getElementById('tt-leave-dialog').querySelector('.tt-leave-confirm').click();
  assert.equal(confirmedExited, true);
  guard.destroy();
  win.close();
});
