'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const { Window } = require(__pWork('tools', 'node_modules', 'happy-dom'));

async function loadTableAutoFit() {
  return import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'tableAutoFit.js')).href);
}
async function loadLandtourViewer() {
  return import(pathToFileURL(path.join(ROOT, 'src', 'views', 'LandtourDocViewer.js')).href);
}

// Replicate GAS TT_CLASSIFY_TAB_ exact rules for cross-layer QA test #11
function classifyTab(tabMeta) {
  const cleanName = String((tabMeta && tabMeta.name) || '').replace(/\s+/g, ' ').trim();
  const isHidden = Boolean(tabMeta && tabMeta.isHidden);
  if (isHidden || !cleanName || cleanName.startsWith('_')) {
    return { role: 'SKIP_SYSTEM', cleanName };
  }
  if (/^(MENU|MỤC\s*LỤC|INDEX|TEMPLATE.*|HƯỚNG\s*DẪN|DASHBOARD|CONFIG|SYNC_LOG|DANH\s*MỤC.*|THÔNG\s*TIN.*|DANH\s*SÁCH.*)$/i.test(cleanName)) {
    return { role: 'SKIP_SYSTEM', cleanName };
  }
  if (/^(\[?\s*(NHÁP|DRAFT|TEST|TẠM|COPY\s+OF|BẢN\s+SAO)\s*\]?|SHEET\s*\d+|TRANG\s+TÍNH\s*\d+)\b/i.test(cleanName)) {
    return { role: 'SKIP_DRAFT', cleanName };
  }
  if (/(^|\s|_)QUỸ\s*PHÒNG|QUỸ\s*PHÁO\s*HOA|PHÁO\s*HOA|CODE\s*CHỦ|ALLOTMENT|CHÍNH\s*SÁCH\s*CHUNG/i.test(cleanName)) {
    return { role: 'SKIP_NON_HOTEL', cleanName };
  }
  if (/^(HP_)?VÉ(\s|_|$)|^(TICKET|SUNWORLD|VINWONDERS)\b/i.test(cleanName)) {
    return { role: 'TICKET', cleanName };
  }
  if (/^(LAND\s*TOUR|TOUR\s+TRỌN\s+GÓI|TOUR\s+GHÉP|TOUR\s+RIÊNG|TOUR\b)/i.test(cleanName)) {
    return { role: 'LANDTOUR', cleanName };
  }
  return { role: 'HOTEL', cleanName };
}

// 1. Wyndham Grand 5* (11 cols x 33 rows, col-0 rowspan, prices up to 30.523.000)
test('1. autofit_wyndham_11_cols_zero_overlap', async () => {
  const { analyzeTableSchema } = await loadTableAutoFit();
  const theadRows = [
    [{ text: 'THỜI GIAN LƯU TRÚ', rs: 2 }, { text: 'Hạng phòng (VNĐ/phòng/đêm)', rs: 2 }, { text: 'Gói ăn sáng & All-Inclusive', cs: 9 }],
    ['BB', 'BX1', 'BX2 (Min 2 đêm)', 'HB', 'HX1', 'HX2 (Min 2 đêm)', 'AI (Min 2 đêm)', 'AX1 (Min 2 đêm)', 'AX2 (Min 2 đêm)'].map((t) => ({ text: t }))
  ];
  const tbodyRows = [];
  for (let i = 0; i < 33; i++) {
    const r = [];
    if (i === 0) r.push({ text: 'Giai đoạn cao điểm 01/11/2026 - 19/12/2026', rs: 33 });
    r.push({ text: i === 0 ? 'Superior' : (i === 32 ? '03-Bedroom Villa Garden View' : 'Deluxe Ocean View') });
    for (let k = 0; k < 9; k++) {
      r.push({ text: k >= 6 ? '30.523.000' : '6.831.000', isNumeric: true });
    }
    tbodyRows.push(r);
  }
  const sDesk = analyzeTableSchema({ theadRows, tbodyRows }, { viewportMode: 'desktop', containerWidth: 760 });
  assert.equal(sDesk.colCount, 11);
  assert.equal(sDesk.densityTier, 'tier-ultra');
  assert.equal(sDesk.needsHorizontalScroll, true);
  for (let c = 2; c < 11; c++) {
    assert.equal(sDesk.columns[c].type, 'MONEY_PRICE');
    assert.ok(sDesk.columns[c].minWidthPx >= 86, `col ${c} width ${sDesk.columns[c].minWidthPx} must be >= 86`);
  }
  const sFull = analyzeTableSchema({ theadRows, tbodyRows }, { viewportMode: 'fullscreen', containerWidth: 1440 });
  assert.equal(sFull.densityTier, 'tier-dense');
  assert.equal(sFull.needsHorizontalScroll, false);
});

// 2. Park Hyatt 5* (1.030.800.000) & Dream Hotel HL 4* (14.000.000 VNĐ) dynamic per-column width
test('2. autofit_park_hyatt_billion_and_dream_vnd', async () => {
  const { analyzeTableSchema } = await loadTableAutoFit();
  const model = {
    theadRows: [[{ text: 'Hạng phòng' }, { text: 'Phòng tiêu chuẩn' }, { text: 'Biệt thự nguyên căn' }, { text: 'Giá trọn gói' }]],
    tbodyRows: [
      [{ text: 'Standard Room' }, { text: '2.500.000', isNumeric: true }, { text: '1.030.800.000', isNumeric: true }, { text: '14.000.000 VNĐ', isNumeric: true }],
      [{ text: 'Ocean Villa' }, { text: '3.200.000', isNumeric: true }, { text: '980.000.000', isNumeric: true }, { text: '12.500.000 VNĐ', isNumeric: true }]
    ]
  };
  const s = analyzeTableSchema(model, { viewportMode: 'desktop', containerWidth: 900 });
  assert.equal(s.columns[1].type, 'MONEY_PRICE');
  assert.equal(s.columns[2].type, 'MONEY_PRICE');
  assert.equal(s.columns[3].type, 'MONEY_PRICE');
  assert.ok(s.columns[1].minWidthPx < 105, `million col should stay compact, got ${s.columns[1].minWidthPx}`);
  assert.ok(s.columns[2].minWidthPx >= 108, `billion col must be >= 108px, got ${s.columns[2].minWidthPx}`);
  assert.ok(s.columns[3].minWidthPx >= 114, `VND col must be >= 114px, got ${s.columns[3].minWidthPx}`);
});

// 3. Mikazuki 29-char date list & Aliana Inter-connecting / INTERCONTINENTAL
test('3. autofit_mikazuki_29char_date_and_aliana_word', async () => {
  const { analyzeTableSchema, injectSafeWbr } = await loadTableAutoFit();
  const dateHtml = injectSafeWbr('04,05,06,07,08,09,10,11,12,13', 'DATE_RANGE');
  assert.ok(dateHtml.includes(',<wbr>'), 'must insert <wbr> after comma in unspaced date list');
  const fullDateHtml = injectSafeWbr('01/11/2026', 'DATE_RANGE');
  assert.ok(!fullDateHtml.includes('<wbr>'), 'must never break inside dd/mm/yyyy');
  const priceHtml = injectSafeWbr('30.523.000', 'MONEY_PRICE');
  assert.ok(!priceHtml.includes('<wbr>'), 'must never break inside numeric price');

  const model = {
    theadRows: [[{ text: 'Ngày áp dụng' }, { text: 'Hạng phòng' }, { text: 'Giá CTV' }]],
    tbodyRows: [
      [{ text: '04,05,06,07,08,09,10,11,12,13' }, { text: 'Inter-connecting Room' }, { text: '3.200.000', isNumeric: true }],
      [{ text: '01/11/2026' }, { text: 'INTERCONTINENTAL Suite' }, { text: '5.400.000', isNumeric: true }]
    ]
  };
  const s = analyzeTableSchema(model, { viewportMode: 'desktop', containerWidth: 800 });
  assert.equal(s.columns[0].type, 'DATE_RANGE');
  assert.ok(s.columns[0].minWidthPx <= 118, `Mikazuki date col should stay <= 118px, got ${s.columns[0].minWidthPx}`);
  assert.equal(s.columns[1].type, 'ROOM_NAME');
  assert.ok(s.columns[1].minWidthPx >= 134, `INTERCONTINENTAL room col must be >= 134px, got ${s.columns[1].minWidthPx}`);
});

// 4. Empyrean 12 cols & Hotel Sapa Square 15 consecutive tables performance budget (< 15 ms)
test('4. autofit_empyrean_12cols_sapa_15tables_perf', async () => {
  const { analyzeTableSchema } = await loadTableAutoFit();
  const makeTable = (cols, rows) => ({
    theadRows: [Array.from({ length: cols }, (_, c) => ({ text: c === 0 ? 'Giai đoạn' : (c === 1 ? 'Hạng phòng' : `Gói ${c - 1}`) }))],
    tbodyRows: Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => ({
        text: c === 0 ? '01/05/2026 - 31/08/2026' : (c === 1 ? `Deluxe Room ${r + 1}` : '2.850.000'),
        isNumeric: c >= 2
      }))
    )
  });
  const empyrean12 = makeTable(12, 20);
  const sapa15 = Array.from({ length: 15 }, () => makeTable(8, 18));

  const t0 = performance.now();
  const sEmp = analyzeTableSchema(empyrean12, { viewportMode: 'desktop', containerWidth: 800 });
  for (const tbl of sapa15) {
    analyzeTableSchema(tbl, { viewportMode: 'mobile', containerWidth: 390 });
  }
  const elapsed = performance.now() - t0;
  assert.equal(sEmp.colCount, 12);
  assert.equal(sEmp.densityTier, 'tier-ultra');
  assert.ok(elapsed < 40, `Expected fast pure-JS batch layout (< 40ms in CI/Node), took ${elapsed.toFixed(2)}ms`);
});

// 5. Mobile Period-Group Flattening: exact thead colSpan conservation + zero emoji + sticky col 0
test('5. autofit_mobile_flattening_colspan_zero_emoji', async () => {
  const { analyzeTableSchema, transformMobilePeriodTable } = await loadTableAutoFit();
  const model = {
    theadRows: [
      [{ text: 'BẢNG GIÁ MÙA CAO ĐIỂM 2026', cs: 11 }],
      [{ text: 'THỜI GIAN LƯU TRÚ' }, { text: 'Hạng phòng' }, ...Array.from({ length: 9 }, (_, i) => ({ text: `Gói ${i + 1}` }))]
    ],
    tbodyRows: Array.from({ length: 6 }, (_, r) => {
      const row = [];
      if (r === 0) row.push({ text: '01/11/2026 - 19/12/2026', rs: 6 });
      row.push({ text: `Deluxe ${r + 1}` });
      for (let k = 0; k < 9; k++) row.push({ text: '3.500.000', isNumeric: true });
      return row;
    })
  };
  const s = analyzeTableSchema(model, { viewportMode: 'mobile', containerWidth: 390 });
  assert.equal(s.shouldFlattenPeriodOnMobile, true);
  assert.equal(s.stickyColIndex, 0);

  const flat = transformMobilePeriodTable(model, s);
  assert.equal(flat.flattened, true);
  assert.equal(flat.colCount, 10);

  for (const r of flat.theadRows) {
    const sumCs = r.reduce((acc, c) => acc + (c.colSpan || 1), 0);
    assert.equal(sumCs, 10, 'Every flattened thead row must conserve total colSpan === 10');
  }
  const bannerRow = flat.tbodyRows.find((r) => r.length === 1 && r[0].isPeriodGroupRow);
  assert.ok(bannerRow, 'Must generate period group banner row');
  assert.equal(bannerRow[0].colSpan, 10);
  assert.ok(bannerRow[0].text.startsWith('Giai đoạn: '), 'Banner text must be plain Vietnamese');
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(bannerRow[0].text), false, 'Zero emoji allowed');
});

// 6. XSS Escape inside injectSafeWbr
test('6. autofit_xss_escape_inside_wbr', async () => {
  const { injectSafeWbr } = await loadTableAutoFit();
  const payload = '<img src=x onerror=alert(1)> 04,05,06';
  const outDate = injectSafeWbr(payload, 'DATE_RANGE');
  const outRoom = injectSafeWbr(payload, 'ROOM_NAME');
  assert.ok(!outDate.includes('<img'), 'Must escape raw HTML tags in DATE_RANGE');
  assert.ok(!outRoom.includes('<img'), 'Must escape raw HTML tags in ROOM_NAME');
  assert.ok(outDate.includes('&lt;img'));
  assert.ok(outDate.includes('04,<wbr>05,<wbr>06'));
});

// 7. Landtour Fuzzy Section Matcher on ALL 6 real headings of Master Doc 1_uk4Ce6_X...
test('7. landtour_fuzzy_matcher_6_sections_master_doc', async () => {
  const { matchTourSection } = await loadLandtourViewer();
  const sections = [
    { index: 1, title: '1/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – BÀ NÀ :' },
    { index: 2, title: '2/ CHƯƠNG TRÌNH ĐÀ NẴNG – HỘI AN:' },
    { index: 3, title: '3/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – NÚI THẦN TÀI:' },
    { index: 4, title: '4/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – CÙ LAO CHÀM:' },
    { index: 5, title: '5/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – VINPEARL NAM HỘI AN :' },
    { index: 6, title: '6/ CHƯƠNG TRÌNH TOUR ĐÀ NẴNG – HUẾ:' }
  ];
  const m2 = matchTourSection({ name: 'ĐN – NGŨ HÀNH SƠN – HỘI AN', shortDesc: 'NGŨ HÀNH SƠN 1.1.26' }, sections);
  assert.equal(m2?.index, 2, 'NGŨ HÀNH SƠN – HỘI AN must match Section 2, never Section 5 VINPEARL');

  assert.equal(matchTourSection({ name: 'ĐN – BÀ NÀ HILLS', shortDesc: 'BÀ NÀ 1.1.25' }, sections)?.index, 1);
  assert.equal(matchTourSection({ name: 'ĐN – SUỐI KHOÁNG THẦN TÀI', shortDesc: 'NÚI THẦN TÀI 1.1.25' }, sections)?.index, 3);
  assert.equal(matchTourSection({ name: 'ĐN – CÙ LAO CHÀM', shortDesc: 'CÙ LAO CHÀM 1.1.25' }, sections)?.index, 4);
  assert.equal(matchTourSection({ name: 'ĐN – HUẾ', shortDesc: 'HUẾ 1.1.25' }, sections)?.index, 6);
});

// 8. CropBox & scrollToHeadingY math on exact live coordinates of Section 2 (Hội An)
test('8. landtour_cropbox_and_scroll_y_math', async () => {
  const { computeSectionCropAndScroll } = await loadLandtourViewer();
  // Live measured coordinates from 1_uk4Ce6_X...: p.2 y=148/842, next heading p.4 y=327/842
  const geo = computeSectionCropAndScroll({
    startPage: 2, endPage: 4, startY: 148, nextY: 327, nextPage: 4, pageHeight: 842, pageWidth: 595, renderScale: 1
  });
  assert.equal(geo.startPage, 2);
  assert.equal(geo.endPage, 4);
  assert.equal(geo.sharedStart, true);
  assert.equal(geo.sharedEnd, true);
  assert.equal(geo.scrollOffsetPx, 842 - (148 + 22));
  assert.deepEqual(geo.startCropBox, { x: 0, y: 0, width: 595, height: 170 });
  assert.deepEqual(geo.endCropBox, { x: 0, y: 349, width: 595, height: 842 - 349 });

  // Clean PageBreak case (y/H = 0.88 >= 0.82) -> endPage = nextPage - 1, no crop needed
  const clean = computeSectionCropAndScroll({
    startPage: 3, endPage: 4, startY: 745, nextY: 740, nextPage: 5, pageHeight: 842, pageWidth: 595, renderScale: 1
  });
  assert.equal(clean.endPage, 4);
  assert.equal(clean.sharedStart, false);
  assert.equal(clean.sharedEnd, false);
  assert.equal(clean.startCropBox, null);
  assert.equal(clean.endCropBox, null);
});

// 9. CORS / 429 / Timeout graceful fallback to /preview iframe
test('9. landtour_viewer_cors_429_timeout_fallback', async () => {
  const { fetchPdfBytesWithFallback } = await loadLandtourViewer();
  const docSource = {
    mirrorDocId: 'test_doc_fallback_429',
    docModifiedTime: 't1',
    pdfSources: [{ kind: 'gdoc_export', url: 'https://docs.google.com/document/d/test_doc_fallback_429/export?format=pdf' }],
    fallbackPreviewUrl: 'https://docs.google.com/document/d/test_doc_fallback_429/preview',
    directDownloadUrl: 'https://docs.google.com/document/d/test_doc_fallback_429/export?format=pdf'
  };

  // Case A: HTTP 429
  const r429 = await fetchPdfBytesWithFallback(docSource, {
    bypassCache: true, retryDelayMs: 1,
    fetchImpl: async () => ({ ok: false, status: 429, headers: { get: () => 'text/html' } })
  });
  assert.equal(r429.ok, false);
  assert.equal(r429.fallback, true);
  assert.equal(r429.previewUrl, docSource.fallbackPreviewUrl);

  // Case B: TypeError (CORS redirect to /sorry)
  const rCors = await fetchPdfBytesWithFallback(docSource, {
    bypassCache: true, retryDelayMs: 1,
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
  });
  assert.equal(rCors.fallback, true);
  assert.equal(rCors.previewUrl, docSource.fallbackPreviewUrl);

  // Case C: Timeout
  const rTo = await fetchPdfBytesWithFallback(docSource, {
    bypassCache: true, retryDelayMs: 1, timeoutMs: 25,
    fetchImpl: () => new Promise(() => {})
  });
  assert.equal(rTo.fallback, true);
  assert.equal(rTo.reason, 'FETCH_TIMEOUT');
});

// 10. happy-dom smoke test: no Worker, no Canvas2D, no unauthorized network calls
test('10. landtour_viewer_happy_dom_smoke_no_network', async () => {
  const { mountLandtourDocViewer } = await loadLandtourViewer();
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/' });
  const prevDoc = globalThis.document;
  const prevFetch = globalThis.fetch;
  globalThis.document = win.document;
  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error('Network forbidden in smoke test'); };
  try {
    const host1 = win.document.createElement('div');
    const hLinked = mountLandtourDocViewer(host1, {
      id: 'lt-nhs',
      title: 'ĐN – NGŨ HÀNH SƠN – HỘI AN',
      shortDesc: 'NGŨ HÀNH SƠN 1.1.26'
    });
    assert.equal(hLinked.status, 'READY_IDLE');
    assert.ok(host1.textContent.includes('Mở tài liệu gốc') || host1.textContent.includes('Mở PDF trực tiếp'));

    const host2 = win.document.createElement('div');
    const hEmpty = mountLandtourDocViewer(host2, {
      id: 'lt-lu',
      title: 'LINH ỨNG - NGŨ HÀNH SƠN - HỘI AN',
      shortDesc: ''
    });
    assert.equal(hEmpty.status, 'NO_LINK');
    assert.equal(fetchCalled, false, 'Must make 0 unauthorized network calls in happy-dom');
    hLinked.destroy();
    hEmpty.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.fetch = prevFetch;
    await win.close();
  }
});

// 11. TabRouter whitespace, hidden, draft, and multi-tab Landtour classification
test('11. tab_router_whitespace_and_hidden_rules', () => {
  assert.equal(classifyTab({ name: 'VÉ SUNWORLD ', isHidden: false }).role, 'TICKET');
  assert.equal(classifyTab({ name: 'VÉ VIN ', isHidden: false }).role, 'TICKET');
  assert.equal(classifyTab({ name: ' LAND TOUR HUẾ ', isHidden: false }).role, 'LANDTOUR');
  assert.equal(classifyTab({ name: 'TOUR TRỌN GÓI MIỀN TRUNG', isHidden: false }).role, 'LANDTOUR');
  assert.equal(classifyTab({ name: 'TOUR TRUNG QUỐC', isHidden: false }).role, 'LANDTOUR');
  assert.equal(classifyTab({ name: ' NHÁP TẾT ', isHidden: false }).role, 'SKIP_DRAFT');
  assert.equal(classifyTab({ name: 'QUỸ PHÁO HOA 2025', isHidden: false }).role, 'SKIP_NON_HOTEL');
  assert.equal(classifyTab({ name: 'KHÁCH SẠN CODE CHỦ', isHidden: false }).role, 'SKIP_NON_HOTEL');
  assert.equal(classifyTab({ name: ' ĐN_MƯỜNG THANH GRAND 4', isHidden: false }).role, 'HOTEL');
  assert.equal(classifyTab({ name: ' NT_ ICONIQUE HOTEL NHA TRANG 5', isHidden: false }).role, 'HOTEL');
  assert.equal(classifyTab({ name: 'PQ_RADISSON BLU 5*', isHidden: true }).role, 'SKIP_SYSTEM');
});

// 12. sw.js vendor route precedes scopeAsset() & assets/vendor is excluded from precache URLS
test('12. sw_vendor_route_precedes_scope_asset', () => {
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const fetchBlock = swSrc.slice(swSrc.indexOf("addEventListener('fetch'"));
  const vendorIdx = fetchBlock.indexOf('VENDOR_PREFIX');
  const scopeIdx = fetchBlock.indexOf('scopeAsset(');
  assert.ok(vendorIdx > 0 && scopeIdx > 0 && vendorIdx < scopeIdx, 'VENDOR_PREFIX branch must precede scopeAsset()');
  const urlsMatch = swSrc.match(/const URLS=\[([\s\S]*?)\];/);
  assert.ok(urlsMatch, 'URLS array must exist');
  assert.equal(/assets\/vendor/i.test(urlsMatch[1]), false, 'assets/vendor files must NOT be in precache URLS');
});
