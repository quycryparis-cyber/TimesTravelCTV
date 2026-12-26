'use strict';

const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = __pHappyDom();
const readText = (...parts) => fs.readFileSync(__pRepo(...parts), 'utf8');
const importEsm = (...parts) => import(__pUrl(...parts));

function setupDom(t, html = '<!doctype html><html><head></head><body></body></html>') {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub' });
  win.document.write(html);
  win.document.close();

  const keys = ['window', 'document', 'navigator', 'Event', 'CustomEvent', 'HTMLElement', 'Node'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setGlobal = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', { clipboard: { writeText: async () => {} } });
  setGlobal('Event', win.Event);
  setGlobal('CustomEvent', win.CustomEvent);
  setGlobal('HTMLElement', win.HTMLElement);
  setGlobal('Node', win.Node);

  t.after(() => {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  });

  return { win, doc: win.document };
}

test('v6.9.4 + v6.10.1 [1/7] StickyPriceTable.resolveStickyMirrorLayout: 1-7 col auto-fit tables keep scale & zero sticky, ONLY scrollable ultra-wide tables activate sticky (+ compactMobile on <768px), export flat disables sticky', async () => {
  const { resolveStickyMirrorLayout } = await importEsm('src', 'utils', 'StickyPriceTable.js');

  // Short 2-4 col tables fitting viewport -> stickyActive: false (0 extra scrollbar)
  for (const cols of [2, 3, 4]) {
    const res = resolveStickyMirrorLayout({
      naturalWidth: 360,
      viewportWidth: 375,
      logicalCols: cols,
      scrollable: false,
      isExportFlat: false
    });
    assert.equal(res.stickyActive, false, `${cols}-col fitting table must keep stickyActive=false`);
    assert.equal(res.disableTransformScale, false);
    assert.equal(res.compactMobile, false);
    assert.equal(res.reason, 'fits_viewport');
  }

  // Borderline 2px tolerance -> still fits_viewport
  const borderline = resolveStickyMirrorLayout({
    naturalWidth: 377,
    viewportWidth: 375,
    logicalCols: 3,
    scrollable: false
  });
  assert.equal(borderline.stickyActive, false);
  assert.equal(borderline.reason, 'fits_viewport');

  // 5-7 col tables that fit via 1:1 mirror scale (scrollable: false) MUST stay compact_fit (0 sticky, 0 blow-up!)
  for (const cols of [5, 6, 7]) {
    const scaledFit = resolveStickyMirrorLayout({
      naturalWidth: 500,
      viewportWidth: 375,
      logicalCols: cols,
      scrollable: false
    });
    assert.deepEqual(scaledFit, {
      stickyActive: false,
      disableTransformScale: false,
      compactMobile: false,
      reason: 'compact_fit'
    }, `${cols}-col mirror-scaled table must NOT hijack scale or force horizontal scroll`);
  }

  // Ultra-wide hotel table with scrollable=true on Mobile -> stickyActive: true, disableTransformScale: true, compactMobile: true
  const wideScroll = resolveStickyMirrorLayout({
    naturalWidth: 860,
    viewportWidth: 375,
    logicalCols: 10,
    scrollable: true
  });
  assert.deepEqual(wideScroll, {
    stickyActive: true,
    disableTransformScale: true,
    compactMobile: true,
    reason: 'wide_hotel_table'
  });

  // Ultra-wide table on Desktop (>=768px) -> stickyActive: true, compactMobile: false
  const desktopWide = resolveStickyMirrorLayout({
    naturalWidth: 1200,
    viewportWidth: 820,
    logicalCols: 11,
    scrollable: true
  });
  assert.deepEqual(desktopWide, {
    stickyActive: true,
    disableTransformScale: true,
    compactMobile: false,
    reason: 'wide_hotel_table'
  });

  // Export flat overrides wide/scrollable tables -> stickyActive: false
  const exportFlat = resolveStickyMirrorLayout({
    naturalWidth: 920,
    viewportWidth: 375,
    logicalCols: 11,
    scrollable: true,
    isExportFlat: true
  });
  assert.deepEqual(exportFlat, {
    stickyActive: false,
    disableTransformScale: false,
    compactMobile: false,
    reason: 'export_flat'
  });
});

test('v6.9.4 [2/7] StickyPriceTable.applyStickyFirstColumnToTable: sticks ONLY logical col 0 (colSpan=1, incl rowSpan>1), excludes banners & col>=1 (Số khách), marks VND nowrap & flattens on .tt-export-flat', async (t) => {
  const { doc } = setupDom(t);
  const { applyStickyFirstColumnToTable } = await importEsm('src', 'utils', 'StickyPriceTable.js');

  const wrap = doc.createElement('div');
  wrap.className = 'tt-sheet-scroll';
  wrap.innerHTML = `
    <table class="tt-sheet-table" style="transform: scale(0.72)">
      <thead>
        <tr>
          <th id="hdr-banner" colspan="6">BẢNG GIÁ PHÒNG KHÁCH SẠN 2026</th>
        </tr>
        <tr>
          <th id="hdr-room" rowspan="2">Hạng phòng</th>
          <th id="hdr-pax" rowspan="2">Số khách</th>
          <th id="hdr-season" colspan="4">Giai đoạn áp dụng</th>
        </tr>
        <tr>
          <th id="hdr-bb">BB</th>
          <th id="hdr-hb">HB</th>
          <th id="hdr-fb">FB</th>
          <th id="hdr-ai">AI</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td id="body-banner" colspan="6">Mùa cao điểm</td>
        </tr>
        <tr>
          <td id="room-deluxe" rowspan="2">Deluxe Ocean View</td>
          <td id="pax-row1">2 người lớn</td>
          <td id="price-1">2.400.000</td>
          <td id="price-2">3.150.000đ</td>
          <td id="price-3">3.900.000 VNĐ</td>
          <td id="price-4">4.500.000</td>
        </tr>
        <tr>
          <td id="pax-row2">3 người lớn</td>
          <td id="price-5">2.950.000</td>
          <td id="price-6">3.700.000đ</td>
          <td id="price-7">4.450.000</td>
          <td id="price-8">5.100.000</td>
        </tr>
        <tr>
          <td id="room-suite">Suite Panoramic</td>
          <td id="pax-row3">4 người lớn</td>
          <td id="price-9" data-base-price="6200000">6.200.000</td>
          <td id="note-cell">Liên hệ Sales</td>
          <td id="price-10">7.500.000</td>
          <td id="price-11">8.900.000</td>
        </tr>
      </tbody>
    </table>
  `;
  doc.body.appendChild(wrap);
  const table = wrap.querySelector('table');

  const res = applyStickyFirstColumnToTable(table, { stickyActive: true, wrapEl: wrap });
  assert.equal(res.stickyActive, true);
  assert.equal(wrap.classList.contains('tt-sticky-room-wrap'), true);
  assert.equal(table.classList.contains('tt-sticky-room-table'), true);
  assert.equal(table.style.transform, 'none', 'Must disable transform scale for iOS/Chrome sticky');

  // ONLY logical col 0 with colSpan === 1 (including rowSpan > 1) gets .tt-sticky-room-col
  assert.equal(doc.getElementById('hdr-room').classList.contains('tt-sticky-room-col'), true);
  assert.equal(doc.getElementById('room-deluxe').classList.contains('tt-sticky-room-col'), true);
  assert.equal(doc.getElementById('room-suite').classList.contains('tt-sticky-room-col'), true);
  assert.equal(res.stickyCells, 3);

  // Merged banners (colSpan > 1) MUST NOT get .tt-sticky-room-col
  assert.equal(doc.getElementById('hdr-banner').classList.contains('tt-sticky-room-col'), false);
  assert.equal(doc.getElementById('body-banner').classList.contains('tt-sticky-room-col'), false);
  assert.equal(doc.getElementById('hdr-season').classList.contains('tt-sticky-room-col'), false);

  // Column "Số khách" (col 1) including row shifted by rowSpan=2 MUST NEVER get .tt-sticky-room-col!
  assert.equal(doc.getElementById('hdr-pax').classList.contains('tt-sticky-room-col'), false);
  assert.equal(doc.getElementById('hdr-bb').classList.contains('tt-sticky-room-col'), false);
  assert.equal(doc.getElementById('pax-row1').classList.contains('tt-sticky-room-col'), false);
  assert.equal(doc.getElementById('pax-row2').classList.contains('tt-sticky-room-col'), false);
  assert.equal(doc.getElementById('pax-row3').classList.contains('tt-sticky-room-col'), false);

  // All VND price cells get .tt-price-nowrap; text notes/room names do not
  for (let i = 1; i <= 11; i++) {
    assert.equal(doc.getElementById(`price-${i}`).classList.contains('tt-price-nowrap'), true, `price-${i} must have .tt-price-nowrap`);
  }
  assert.equal(doc.getElementById('room-deluxe').classList.contains('tt-price-nowrap'), false);
  assert.equal(doc.getElementById('note-cell').classList.contains('tt-price-nowrap'), false);

  // .tt-export-flat completely disables sticky classes
  wrap.classList.add('tt-export-flat');
  const flatRes = applyStickyFirstColumnToTable(table, { stickyActive: true, wrapEl: wrap });
  assert.equal(flatRes.stickyActive, false);
  assert.equal(wrap.classList.contains('tt-sticky-room-wrap'), false);
  assert.equal(table.classList.contains('tt-sticky-room-table'), false);
  assert.equal(table.querySelectorAll('.tt-sticky-room-col').length, 0);
});

test('v6.9.4 [3/7] sheetMirrorRenderer & tableAutoFit integration + buildSafeExportPages .tt-export-flat guard', async (t) => {
  const { doc } = setupDom(t);
  const { renderSheetMirrorTable, buildSafeExportPages } = await importEsm('src', 'utils', 'sheetMirrorRenderer.js');
  const { enhanceDomTableAutoFit } = await importEsm('src', 'utils', 'tableAutoFit.js');

  // A. Short 3-col mirror table -> no sticky, no unnecessary scrollbar
  const shortBlock = {
    type: 'table',
    hr: 1,
    rows: [
      [{ c: 0, t: 'Hạng phòng' }, { c: 1, t: 'Số khách' }, { c: 2, t: 'Giá phòng' }],
      [{ c: 0, t: 'Deluxe' }, { c: 1, t: '2 NL' }, { c: 2, t: '1.850.000', m: 1, n: 1850000 }]
    ]
  };
  const shortRendered = renderSheetMirrorTable(shortBlock, [{}], { document: doc, containerWidth: 375 });
  assert.equal(shortRendered.metrics.stickyActive, false);
  assert.equal(shortRendered.scroll.classList.contains('tt-sticky-room-wrap'), false);
  assert.equal(shortRendered.table.querySelectorAll('.tt-sticky-room-col').length, 0);
  assert.equal(shortRendered.table.querySelectorAll('.tt-price-nowrap').length, 1);
  shortRendered.destroy();

  // B1. Standard 5-7 col hotel mirror table on 375px mobile -> Option 2 keeps 1:1 mirror scale fit (0 sticky, 0 forced horizontal scroll!)
  const sevenColRows = [
    [{ c: 0, t: 'HỢP ĐỒNG 2026', cs: 7 }],
    [
      { c: 0, t: 'Hạng phòng', rs: 2 },
      { c: 1, t: 'Số khách', rs: 2 },
      { c: 2, t: 'Mùa thấp', cs: 2 },
      { c: 4, t: 'Mùa cao', cs: 3 }
    ],
    [
      { c: 2, t: 'BB' },
      { c: 3, t: 'HB' },
      { c: 4, t: 'BB' },
      { c: 5, t: 'HB' },
      { c: 6, t: 'AI' }
    ],
    [
      { c: 0, t: 'Deluxe Ocean View', rs: 2 },
      { c: 1, t: '2A + 1C' },
      { c: 2, t: '2.400.000', m: 1, n: 2400000 },
      { c: 3, t: '3.200.000', m: 1, n: 3200000 },
      { c: 4, t: '2.900.000', m: 1, n: 2900000 },
      { c: 5, t: '3.700.000', m: 1, n: 3700000 },
      { c: 6, t: '4.600.000', m: 1, n: 4600000 }
    ],
    [
      { c: 1, t: '3A' },
      { c: 2, t: '2.900.000', m: 1, n: 2900000 },
      { c: 3, t: '3.700.000', m: 1, n: 3700000 },
      { c: 4, t: '3.400.000', m: 1, n: 3400000 },
      { c: 5, t: '4.200.000', m: 1, n: 4200000 },
      { c: 6, t: '5.100.000', m: 1, n: 5100000 }
    ]
  ];
  const sevenColBlock = {
    type: 'table',
    hr: 3,
    cw: [210, 100, 110, 110, 110, 110, 110],
    rows: sevenColRows
  };
  const sevenColRendered = renderSheetMirrorTable(sevenColBlock, [{}], { document: doc, containerWidth: 375 });
  assert.equal(sevenColRendered.metrics.stickyActive, false, '7-col table fits via mirror scale -> must NOT activate sticky or horizontal scroll');
  assert.equal(sevenColRendered.metrics.effectiveScrollable, false);
  assert.ok(sevenColRendered.metrics.effectiveScale < 1, '7-col table must preserve proportional scale to fit mobile screen');
  assert.equal(sevenColRendered.table.querySelectorAll('.tt-sticky-room-col').length, 0);
  sevenColRendered.destroy();

  // B2. Ultra-wide 9-col Commitment mirror table (like Wyndham Grand) on 375px mobile -> v6.10.2 fits 100% inside mobile viewport (0 horizontal scroll, 0 sticky, native pinch-zoom)
  const wideRows = [
    [{ c: 0, t: 'COMMITMENT 2026-2027', cs: 9 }],
    [
      { c: 0, t: 'Hạng phòng', rs: 2 },
      { c: 1, t: 'Số khách', rs: 2 },
      { c: 2, t: 'Mùa thấp', cs: 3 },
      { c: 5, t: 'Mùa cao', cs: 4 }
    ],
    [
      { c: 2, t: 'BB' },
      { c: 3, t: 'HB' },
      { c: 4, t: 'FB' },
      { c: 5, t: 'BB' },
      { c: 6, t: 'HB' },
      { c: 7, t: 'HX1' },
      { c: 8, t: 'AI' }
    ],
    [
      { c: 0, t: 'Deluxe Ocean View Premier Balcony', rs: 2 },
      { c: 1, t: '2A + 1C' },
      { c: 2, t: '2.400.000', m: 1, n: 2400000 },
      { c: 3, t: '3.200.000', m: 1, n: 3200000 },
      { c: 4, t: '3.966.000', m: 1, n: 3966000 },
      { c: 5, t: '4.284.000', m: 1, n: 4284000 },
      { c: 6, t: '7.236.000', m: 1, n: 7236000 },
      { c: 7, t: '7.554.000', m: 1, n: 7554000 },
      { c: 8, t: '8.826.000', m: 1, n: 8826000 }
    ],
    [
      { c: 1, t: '3A' },
      { c: 2, t: '2.900.000', m: 1, n: 2900000 },
      { c: 3, t: '3.700.000', m: 1, n: 3700000 },
      { c: 4, t: '4.443.000', m: 1, n: 4443000 },
      { c: 5, t: '4.761.000', m: 1, n: 4761000 },
      { c: 6, t: '7.713.000', m: 1, n: 7713000 },
      { c: 7, t: '8.031.000', m: 1, n: 8031000 },
      { c: 8, t: '9.300.000', m: 1, n: 9300000 }
    ]
  ];
  const wideBlock = {
    type: 'table',
    hr: 3,
    cw: [220, 90, 100, 100, 100, 100, 100, 100, 100],
    rows: wideRows
  };
  const wideRendered = renderSheetMirrorTable(wideBlock, [{}], { document: doc, containerWidth: 375 });
  assert.equal(wideRendered.metrics.stickyActive, false, 'v6.10.2: 9-col table on mobile must fit 100% in frame without sticky/horizontal scroll');
  assert.equal(wideRendered.metrics.effectiveScrollable, false);
  assert.ok(wideRendered.metrics.effectiveScale > 0.25 && wideRendered.metrics.effectiveScale < 1);
  assert.equal(wideRendered.table.querySelectorAll('.tt-sticky-room-col').length, 0);
  assert.equal(wideRendered.table.querySelectorAll('.tt-price-nowrap').length, 14);
  wideRendered.destroy();

  // B3. Ultra-wide 12-col table overflowing Desktop (800px) still activates sticky col 0 cleanly
  const deskWideRows = [
    [{ c: 0, t: 'Hạng phòng' }, ...Array.from({ length: 11 }, (_, i) => ({ c: i + 1, t: `Gói ${i + 1}` }))],
    [{ c: 0, t: 'Deluxe Ocean View' }, ...Array.from({ length: 11 }, (_, i) => ({ c: i + 1, t: '7.236.000', m: 1, n: 7236000 }))]
  ];
  const deskWideBlock = {
    type: 'table',
    hr: 1,
    cw: [220, ...Array(11).fill(110)],
    rows: deskWideRows
  };
  const deskWideRendered = renderSheetMirrorTable(deskWideBlock, [{}], { document: doc, containerWidth: 800 });
  assert.equal(deskWideRendered.metrics.stickyActive, true);
  assert.equal(deskWideRendered.table.style.transform, 'none');
  const stickyTexts = [...deskWideRendered.table.querySelectorAll('.tt-sticky-room-col')].map((n) => n.textContent.trim());
  assert.deepEqual(stickyTexts, ['Hạng phòng', 'Deluxe Ocean View'], 'Only col 0 Hạng phòng cells may be sticky');
  deskWideRendered.destroy();

  // C. buildSafeExportPages marks exportContainer with .tt-export-flat & renderSheetMirrorTable with isExportFlat disables sticky
  const exportHost = doc.createElement('div');
  const exportPages = buildSafeExportPages(wideRows, 3, { maxBodyPx: 1200, exportContainer: exportHost });
  assert.ok(exportPages.length >= 1);
  assert.equal(exportPages[0].exportFlat, true);
  assert.equal(exportPages[0].exportFlatClass, 'tt-export-flat');
  assert.equal(exportHost.classList.contains('tt-export-flat'), true);

  const flatRendered = renderSheetMirrorTable(wideBlock, [{}], {
    document: doc,
    containerWidth: 375,
    isExportFlat: true
  });
  assert.equal(flatRendered.metrics.stickyActive, false);
  assert.equal(flatRendered.frame.classList.contains('tt-export-flat'), true);
  assert.equal(flatRendered.table.querySelectorAll('.tt-sticky-room-col').length, 0);
  flatRendered.destroy();

  // D. tableAutoFit.enhanceDomTableAutoFit wires sticky col 0 on wide DOM tables & keeps short tables clean
  const autoWrap = doc.createElement('div');
  autoWrap.className = 'tt-table-viewport';
  autoWrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Hạng phòng</th><th>Số khách</th><th>BB</th><th>HB</th><th>FB</th><th>AI</th><th>Peak</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Superior Garden</td><td>2A</td><td>1.800.000</td><td>2.400.000</td><td>3.000.000</td><td>3.600.000</td><td>4.200.000</td>
        </tr>
      </tbody>
    </table>
  `;
  doc.body.appendChild(autoWrap);
  const autoTbl = autoWrap.querySelector('table');
  const schema = enhanceDomTableAutoFit(autoTbl, { viewportMode: 'mobile', containerWidth: 375 });
  assert.equal(schema.stickyActive, true);
  assert.equal(autoWrap.classList.contains('tt-sticky-room-wrap'), true);
  assert.equal(autoTbl.classList.contains('tt-sticky-room-table'), true);
  const autoSticky = [...autoTbl.querySelectorAll('.tt-sticky-room-col')].map((n) => n.textContent.trim());
  assert.deepEqual(autoSticky, ['Hạng phòng', 'Superior Garden']);
  assert.equal(autoTbl.querySelectorAll('.tt-price-nowrap').length, 5);
});

test('v6.9.4 [4/7] CompanyContactsConfig + SharedBookingRequestModal + company-footer.js: exact 3 Zalo CTV groups & Zalo OA HTTPS beside Hotline', async (t) => {
  const { doc } = setupDom(t);
  const contacts = await importEsm('src', 'utils', 'CompanyContactsConfig.js');
  const modalMod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');
  const footerMod = await importEsm('assets', 'company-footer.js');

  // Verify Wave 0 config contract
  assert.equal(contacts.COMPANY_ZALO_OA.url, 'https://zalo.me/1876348467505639140?src=qr');
  assert.deepEqual(
    contacts.COMPANY_ZALO_GROUPS.map((g) => [g.label, g.url]),
    [
      ['Nhóm Zalo 1', 'https://zalo.me/g/hhqzzj354'],
      ['Nhóm Zalo 2', 'https://zalo.me/g/mrnlbq266'],
      ['Nhóm Zalo 3', 'https://zalo.me/g/shnhwq822']
    ]
  );

  // 1. SharedBookingRequestModal: Zalo OA HTTPS button immediately beside "Gọi hotline" & separate from 3 CTV groups
  const handle = modalMod.openSharedBookingRequestModal({
    entryPoint: 'hotel',
    productTitle: 'Shilla Monogram Đà Nẵng',
    totalVnd: 4500000
  });
  const hotlineRow = doc.querySelector('[data-tt-sbm="hotline-oa-row"]');
  assert.ok(hotlineRow, 'SharedBookingRequestModal must render hotline + Zalo OA row');
  const hotLink = hotlineRow.querySelector('[data-tt-sbm="btn-hotline"]');
  const oaLink = hotlineRow.querySelector('[data-tt-zalo-oa="1"]');
  assert.ok(hotLink && hotLink.textContent.trim() === 'Gọi hotline' && hotLink.getAttribute('href') === 'tel:0969024222');
  assert.ok(oaLink && oaLink.textContent.trim() === 'Zalo OA');
  assert.equal(oaLink.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');
  assert.equal(hotLink.nextElementSibling, oaLink, 'Zalo OA button must sit directly beside Gọi hotline');
  assert.equal(hotlineRow.querySelectorAll('[data-tt-zalo-group]').length, 0, 'Modal Zalo OA must stay strictly separate from 3 CTV Zalo groups');
  handle.close();

  // 2. assets/company-footer.js: Zalo OA beside Hotline + exact 3 Zalo CTV groups inline
  const footerHost = doc.createElement('div');
  footerHost.innerHTML = footerMod.companyFooter;
  const fHotline = footerHost.querySelector('a[href="tel:0969024222"]');
  const fOa = footerHost.querySelector('[data-tt-zalo-oa="1"]');
  assert.ok(fHotline, 'companyFooter must keep Hotline link');
  assert.ok(fOa && fOa.textContent.trim() === 'Zalo OA');
  assert.equal(fOa.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');
  assert.equal(fHotline.closest('p'), fOa.closest('p'), 'Footer Zalo OA must be beside Hotline');

  const fGroups = [...footerHost.querySelectorAll('.tt-zalo-groups-inline a[data-tt-zalo-group]')];
  assert.deepEqual(
    fGroups.map((a) => [a.textContent.trim(), a.getAttribute('href')]),
    [
      ['Nhóm Zalo 1', 'https://zalo.me/g/hhqzzj354'],
      ['Nhóm Zalo 2', 'https://zalo.me/g/mrnlbq266'],
      ['Nhóm Zalo 3', 'https://zalo.me/g/shnhwq822']
    ]
  );
  assert.equal(footerHost.querySelectorAll('.tt-zalo-groups-inline .tt-zalo-sep').length, 2);
});

test('v6.9.4 [5/7] pilot5.js syncCompanyContactsUi renders 3 Zalo groups + Zalo OA beside Hotline in Contact Directory & Support modal', async (t) => {
  const { doc } = setupDom(t, `<!doctype html><html><body>
    <div id="tt-company-strip">
      <span class="tt-cs-item"><strong>Hotline:</strong> <a id="tt-cs-hotline" href="tel:0969024222">0969.024.222</a></span>
      <a id="tt-cs-zalo" data-tt-slot="strip-zalo" href="https://zalo.me/g/hhqzzj354">Nhóm Zalo CTV</a>
    </div>
    <div id="tt-contact-company">
      <div class="tt-contact-hotline">
        <div class="tt-hotline-compact-acts">
          <a class="action p4primary tt-hotline-call-btn" href="tel:0969024222">Gọi hotline</a>
          <button type="button" class="action soft tt-hotline-more-btn">Xem liên hệ khác</button>
        </div>
      </div>
      <div class="tt-contact-meta">
        <div class="tt-contact-links">
          <a class="action soft" href="https://zalo.me/g/hhqzzj354">Nhóm Zalo CTV</a>
        </div>
      </div>
    </div>
    <dialog id="p6-support">
      <form id="p6-support-form">
        <label>Chủ đề<input name="topic"></label>
      </form>
    </dialog>
  </body></html>`);

  const pilot5 = await importEsm('assets', 'pilot5.js');
  assert.equal(typeof pilot5.syncCompanyContactsUi, 'function');
  pilot5.syncCompanyContactsUi(doc);

  // 1. Contact Directory (#tt-contact-company)
  const comp = doc.getElementById('tt-contact-company');
  const compHot = comp.querySelector('.tt-hotline-call-btn');
  const compOa = comp.querySelector('[data-tt-zalo-oa="1"]');
  assert.ok(compHot && compOa, 'Contact directory must render Zalo OA beside Gọi hotline');
  assert.equal(compHot.nextElementSibling, compOa);
  assert.equal(compOa.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');
  assert.equal(compOa.textContent.trim(), 'Zalo OA');
  const compGroups = [...comp.querySelectorAll('.tt-zalo-groups-inline a[data-tt-zalo-group]')];
  assert.deepEqual(
    compGroups.map((a) => [a.textContent.trim(), a.getAttribute('href')]),
    [
      ['Nhóm Zalo 1', 'https://zalo.me/g/hhqzzj354'],
      ['Nhóm Zalo 2', 'https://zalo.me/g/mrnlbq266'],
      ['Nhóm Zalo 3', 'https://zalo.me/g/shnhwq822']
    ]
  );

  // 2. Help / Support modal (#p6-support-form)
  const sup = doc.getElementById('p6-support-form');
  const supHot = sup.querySelector('.tt-hotline-call-btn');
  const supOa = sup.querySelector('[data-tt-zalo-oa="1"]');
  assert.ok(supHot && supHot.textContent.trim() === 'Gọi hotline');
  assert.ok(supOa && supOa.textContent.trim() === 'Zalo OA');
  assert.equal(supHot.nextElementSibling, supOa);
  assert.equal(supOa.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');
  const supGroups = [...sup.querySelectorAll('.tt-zalo-groups-inline a[data-tt-zalo-group]')];
  assert.equal(supGroups.length, 3);
  assert.deepEqual(
    supGroups.map((a) => a.getAttribute('href')),
    ['https://zalo.me/g/hhqzzj354', 'https://zalo.me/g/mrnlbq266', 'https://zalo.me/g/shnhwq822']
  );

  // 3. Company strip upgraded cleanly while preserving #tt-cs-zalo as <a>
  const strip = doc.getElementById('tt-company-strip');
  assert.ok(strip.querySelector('[data-tt-zalo-oa="1"]'));
  assert.equal(doc.getElementById('tt-cs-zalo')?.tagName, 'A');
  assert.equal(strip.querySelectorAll('a[data-tt-zalo-group]').length, 3);
});

test('v6.9.4 [6/7] catalog.html: 100% password inputs have .pw-wrap + SVG .pw-toggle, minlength=4 on access codes, click toggle works & version parity with version.json', async (t) => {
  const html = readText('catalog.html');
  const curVer = JSON.parse(readText('version.json')).version;
  assert.ok(html.includes(`portal.css?v=v${curVer}`), `catalog.html must load portal.css?v=v${curVer}`);
  assert.ok(html.includes(`prompt4.css?v=v${curVer}`), `catalog.html must load prompt4.css?v=v${curVer}`);
  assert.ok(html.includes(`pwa.css?v=v${curVer}`), `catalog.html must load pwa.css?v=v${curVer}`);
  assert.ok(html.includes(`prompt4.js?v=v${curVer}`), `catalog.html must load prompt4.js?v=v${curVer}`);
  assert.ok(html.includes(`pwa.js?v=v${curVer}`), `catalog.html must load pwa.js?v=v${curVer}`);

  const { doc } = setupDom(t, html);
  const pwInputs = [...doc.querySelectorAll('input[type="password"]')];
  assert.equal(pwInputs.length, 7, 'catalog.html must have all 7 password/access-code inputs');

  const expectedIds = [
    'gate-password',
    'gate-signup-password',
    'gate-access-code',
    'gate-admin-password',
    'access-code',
    'p5-password',
    'p6-revoke-code'
  ];
  assert.deepEqual(pwInputs.map((i) => i.id), expectedIds);

  for (const inp of pwInputs) {
    const wrap = inp.closest('.pw-wrap');
    assert.ok(wrap, `#${inp.id} must be wrapped inside .pw-wrap`);
    const btn = wrap.querySelector('button.pw-toggle');
    assert.ok(btn, `#${inp.id} must have a .pw-toggle button`);
    assert.ok(btn.querySelector('svg'), `#${inp.id} .pw-toggle must render an inline <svg> eye icon`);
    assert.equal(btn.getAttribute('aria-label'), 'Hiện mật khẩu');
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.notEqual(btn.textContent.trim(), 'Hiện', `#${inp.id} must not use legacy text "Hiện" button`);
  }

  assert.equal(doc.getElementById('gate-access-code').getAttribute('minlength'), '4');
  assert.equal(doc.getElementById('access-code').getAttribute('minlength'), '4');

  // Verify pilot5.initPasswordEyeToggles toggles all 7 password inputs on click
  const pilot5 = await importEsm('assets', 'pilot5.js');
  const bound = pilot5.initPasswordEyeToggles(doc);
  assert.equal(bound.length, 7);
  for (const { input, button } of bound) {
    assert.equal(input.type, 'password');
    button.click();
    assert.equal(input.type, 'text', `Clicking eye toggle for #${input.id} must reveal text`);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(button.getAttribute('aria-label'), 'Ẩn mật khẩu');
    assert.ok(button.querySelector('svg'));
    button.click();
    assert.equal(input.type, 'password', `Second click for #${input.id} must hide password`);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(button.getAttribute('aria-label'), 'Hiện mật khẩu');
  }
});

test('v6.9.4 [7/7] CSS scoped rules, .tt-ve-fab bottom:30px preservation, and Hygiene (0 Emoji / 0 CDN / 0 static Ops or VisualEditor imports)', () => {
  const css = readText('assets', 'prompt4.css');

  // Preserve existing .tt-ve-fab { bottom: 30px }
  assert.match(css, /\.tt-ve-fab\s*\{[\s\S]*?bottom:\s*30px\s*;/);

  // New v6.9.4 scoped CSS classes
  for (const sel of [
    '.tt-sticky-room-wrap',
    '.tt-sticky-room-table',
    '.tt-sticky-room-col',
    '.tt-price-nowrap',
    '.tt-export-flat',
    '.tt-zalo-groups-inline',
    '.tt-zalo-oa-btn',
    '.tt-ticket-sticky-bar'
  ]) {
    assert.ok(css.includes(sel), `assets/prompt4.css must define scoped rule for ${sel}`);
  }
  assert.match(css, /\.tt-export-flat[\s\S]*?position:\s*static\s*!important[\s\S]*?box-shadow:\s*none\s*!important/);
  assert.match(css, /\.tt-ticket-sticky-bar\s*\{[\s\S]*?env\(safe-area-inset-bottom/);

  // Hygiene across ALL 9 owned files
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const forbiddenImportRx = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|views\/ve\/|views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js)['"]/m;

  const ownedFiles = [
    ['src', 'utils', 'StickyPriceTable.js'],
    ['src', 'utils', 'sheetMirrorRenderer.js'],
    ['src', 'utils', 'tableAutoFit.js'],
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['assets', 'company-footer.js'],
    ['assets', 'pilot5.js'],
    ['assets', 'prompt4.css'],
    ['catalog.html'],
    ['tests', 'v694_contacts_sticky_catalog.test.cjs']
  ];

  for (const rel of ownedFiles) {
    const src = readText(...rel);
    const label = rel.join('/');
    assert.equal(emojiRx.test(src), false, `Zero-Emoji violation in ${label}`);
    assert.equal(cdnRx.test(src), false, `Zero-CDN violation in ${label}`);
    if (rel[0] !== 'tests' && label.endsWith('.js')) {
      assert.doesNotMatch(src, forbiddenImportRx, `Forbidden static Ops/VisualEditor import in ${label}`);
    }
  }
});

test('v6.9.4 [8/8] Verifier QA Regression: pilot5.syncCompanyContactsUi + BenchmarkHub.syncHubHeaderContactStrip NEVER duplicate Zalo links on real index.html & catalog.html in BOTH orders', async (t) => {
  const pilot5 = await importEsm('assets', 'pilot5.js');
  const hubMod = await importEsm('src', 'views', 'BenchmarkHub.js');

  for (const htmlFile of ['index.html', 'catalog.html']) {
    const htmlSrc = readText(htmlFile);
    for (const order of ['pilot5-first', 'hub-first']) {
      const { doc } = setupDom(t, htmlSrc);
      if (order === 'pilot5-first') {
        pilot5.syncCompanyContactsUi(doc);
        hubMod.syncHubHeaderContactStrip({ doc, isMobile: false });
        // Second pass (re-sync idempotency)
        pilot5.syncCompanyContactsUi(doc);
        hubMod.syncHubHeaderContactStrip({ doc, isMobile: false });
      } else {
        hubMod.syncHubHeaderContactStrip({ doc, isMobile: false });
        pilot5.syncCompanyContactsUi(doc);
        hubMod.syncHubHeaderContactStrip({ doc, isMobile: false });
      }

      const strip = doc.getElementById('tt-company-strip');
      assert.ok(strip, `${htmlFile} (${order}) must have #tt-company-strip`);
      const visibleGroups = [...strip.querySelectorAll('a[data-tt-zalo-group]')].filter((a) => !a.hidden && a.getAttribute('aria-hidden') !== 'true');
      assert.equal(visibleGroups.length, 3, `${htmlFile} (${order}) must show strictly 3 Zalo group links, got ${visibleGroups.length}`);
      assert.deepEqual(
        visibleGroups.map((a) => a.textContent.trim()),
        ['Nhóm Zalo 1', 'Nhóm Zalo 2', 'Nhóm Zalo 3']
      );
      const visibleOa = [...strip.querySelectorAll('[data-tt-zalo-oa="1"]')].filter((a) => !a.hidden);
      assert.equal(visibleOa.length, 1, `${htmlFile} (${order}) must show strictly 1 Zalo OA link`);
      assert.equal(strip.querySelectorAll('#tt-cs-zalo').length, 1, `${htmlFile} (${order}) must keep exactly 1 #tt-cs-zalo`);
    }
  }
});
