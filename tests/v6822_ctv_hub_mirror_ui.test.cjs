'use strict';
const { loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { Window } = __pHappyDom();
const ROOT = path.resolve(__dirname, '..');

async function importEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('v6.8.22 #6 [1/4]: VinHolidays Fiesta PQ COMMIT 2026 (7 cols @375px) wraps header dates safely with full 2026 & 0 column bleed', async () => {
  const { renderSheetMirrorTable, appendProtectedDateNodes } = await importEsm('src/utils/sheetMirrorRenderer.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });

  const sp = [
    { bg: '#ffffff', fg: '#111827', fs: 10, ff: 'Be Vietnam Pro', bd: 15 },
    { bg: '#114B3C', fg: '#ffffff', fs: 10, ff: 'Be Vietnam Pro', b: 1, a: 'c', bd: 15 },
    { bg: '#E8F5E9', fg: '#114B3C', fs: 10, ff: 'Be Vietnam Pro', b: 1, a: 'c', bd: 15 }
  ];

  // Realistic 7-column COMMIT 2026 VinHolidays Fiesta Phú Quốc (3 packages x 2 seasons)
  const block = {
    type: 'table',
    hr: 2,
    cw: [150, 96, 96, 96, 96, 96, 96],
    rows: [
      [
        { c: 0, t: 'Hạng phòng', rs: 2, s: 1 },
        { c: 1, t: 'Gói 1: BB', cs: 2, s: 1 },
        { c: 3, t: 'Gói 2: BB + VinWonders', cs: 2, s: 1 },
        { c: 5, t: 'Gói 3: BB + Safari', cs: 2, s: 1 }
      ],
      [
        { c: 1, t: 'Thấp điểm\n01/04/2026 - 29/04/2026', s: 2 },
        { c: 2, t: 'Cao điểm\n30/04/2026 - 31/10/2026', s: 2 },
        { c: 3, t: 'Thấp điểm\n01/04/2026-29/04/2026', s: 2 },
        { c: 4, t: 'Cao điểm\n30/04/2026–31/10/2026', s: 2 },
        { c: 5, t: 'Thấp điểm\n01/04/2026 - 29/04/2026', s: 2 },
        { c: 6, t: 'Cao điểm\n30/04/2026 - 31/10/2026', s: 2 }
      ],
      [
        { c: 0, t: 'Standard Twin / King', s: 0 },
        { c: 1, t: '1.150.000', m: 1, n: 1150000, s: 0 },
        { c: 2, t: '1.350.000', m: 1, n: 1350000, s: 0 },
        { c: 3, t: '1.850.000', m: 1, n: 1850000, s: 0 },
        { c: 4, t: '2.050.000', m: 1, n: 2050000, s: 0 },
        { c: 5, t: '1.750.000', m: 1, n: 1750000, s: 0 },
        { c: 6, t: '1.950.000', m: 1, n: 1950000, s: 0 }
      ],
      [
        { c: 0, t: 'Studio Suite (01/04/2026 - 29/04/2026)', s: 0 },
        { c: 1, t: '1.650.000', m: 1, n: 1650000, s: 0 },
        { c: 2, t: '1.850.000', m: 1, n: 1850000, s: 0 },
        { c: 3, t: '2.350.000', m: 1, n: 2350000, s: 0 },
        { c: 4, t: '2.550.000', m: 1, n: 2550000, s: 0 },
        { c: 5, t: '2.250.000', m: 1, n: 2250000, s: 0 },
        { c: 6, t: '2.450.000', m: 1, n: 2450000, s: 0 }
      ]
    ]
  };

  const rendered = renderSheetMirrorTable(block, sp, { document: win.document, containerWidth: 375, markup: 0 });
  assert.equal(rendered.metrics.logicalCols, 7);
  assert.equal(rendered.metrics.scrollable, false, '7-col table fits inside 375px portrait');
  assert.ok(rendered.metrics.scale >= 0.65 && rendered.metrics.scale <= 1, `Scale must stay crisp, got ${rendered.metrics.scale}`);

  // Every date column must have width >= 62px so dd/mm/ and 2026 fit cleanly inside cell
  for (let c = 1; c < 7; c++) {
    assert.ok(
      rendered.metrics.colWidths[c] >= 62,
      `Col ${c} date header width must be >= 62px, got ${rendered.metrics.colWidths[c]}`
    );
  }

  // Verify all 6 date header cells in thead row 2
  const dateHeaderThs = [...rendered.table.querySelectorAll('thead tr:nth-child(2) th')];
  assert.equal(dateHeaderThs.length, 6);

  const expectedDates = [
    ['01/04/2026', '29/04/2026'],
    ['30/04/2026', '31/10/2026'],
    ['01/04/2026', '29/04/2026'],
    ['30/04/2026', '31/10/2026'],
    ['01/04/2026', '29/04/2026'],
    ['30/04/2026', '31/10/2026']
  ];

  dateHeaderThs.forEach((th, idx) => {
    assert.ok(th.classList.contains('tt-hdr-date-cell'), `th[${idx}] must carry tt-hdr-date-cell`);
    assert.equal(th.style.whiteSpace, 'normal', `th[${idx}] must wrap safely via white-space: normal`);
    assert.equal(th.style.overflowWrap, 'break-word', `th[${idx}] must set overflow-wrap: break-word`);
    assert.equal(th.style.overflow, 'hidden', `th[${idx}] must enforce overflow: hidden to block column bleed`);

    const tokens = [...th.querySelectorAll('span.tt-date-token.tt-hdr-date-token')];
    assert.deepEqual(
      tokens.map((t) => t.textContent),
      expectedDates[idx],
      `th[${idx}] must keep full 4-digit 2026 date strings intact`
    );

    // Every header date token must allow safe wrapping (overriding global .tt-date-token nowrap)
    // and protect 4-digit year '2026' inside .tt-date-year nowrap span after <wbr>
    for (const tok of tokens) {
      assert.equal(tok.style.whiteSpace, 'normal');
      assert.equal(tok.style.display, 'inline');
      assert.equal(tok.querySelectorAll('wbr').length, 1, 'Header dd/mm/yyyy must contain safe <wbr> before year');
      const yr = tok.querySelector('span.tt-date-year');
      assert.ok(yr, 'Header date token must wrap 4-digit year in span.tt-date-year');
      assert.equal(yr.textContent, '2026');
      assert.equal(yr.style.whiteSpace, 'nowrap');
    }

    // Total <wbr> inside th: 1 after range hyphen (- or –) + 2 inside the two dd/mm/<wbr>2026 tokens = 3
    assert.equal(th.querySelectorAll('wbr').length, 3, `th[${idx}] must have <wbr> after range hyphen + inside both dates`);
  });

  // Body td date tokens must remain 100% untouched (no regression on 300+ hotels' tbody cells)
  const bodyDateTd = rendered.table.querySelector('tbody tr:nth-child(2) td:first-child');
  assert.ok(bodyDateTd);
  const bodyTokens = [...bodyDateTd.querySelectorAll('span.tt-date-token')];
  assert.deepEqual(bodyTokens.map((t) => t.textContent), ['01/04/2026', '29/04/2026']);
  assert.equal(bodyDateTd.querySelectorAll('span.tt-hdr-date-token').length, 0, 'Body td must NOT receive header date token class');
  assert.equal(bodyDateTd.querySelectorAll('wbr').length, 0, 'Body td must NOT inject <wbr> inside dd/mm/yyyy');

  // Direct unit check on appendProtectedDateNodes default vs isHeader
  const tdDirect = win.document.createElement('td');
  appendProtectedDateNodes(win.document, tdDirect, '29/04/2026 - 31/10/2026');
  assert.equal(tdDirect.querySelectorAll('wbr').length, 0);
  const thDirect = win.document.createElement('th');
  appendProtectedDateNodes(win.document, thDirect, '29/04/2026 - 31/10/2026', { isHeader: true });
  assert.equal(thDirect.querySelectorAll('wbr').length, 3);
  assert.equal(thDirect.textContent, '29/04/2026 - 31/10/2026');

  rendered.destroy();
  win.close();
});

test('v6.8.22 #6 [2/4]: tableAutoFit injectSafeWbr & enhanceDomTableAutoFit protect header dates while keeping body DATE_RANGE & mirror skip intact', async () => {
  const { injectSafeWbr, enhanceDomTableAutoFit } = await importEsm('src/utils/tableAutoFit.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });

  // Header date mode injects <wbr> after hyphen and before 4-digit year, escaping XSS safely
  const hdrHtml = injectSafeWbr('01/04/2026 - 29/04/2026 <img src=x>', 'HEADER_DATE');
  assert.ok(!hdrHtml.includes('<img'), 'XSS must stay escaped');
  assert.ok(hdrHtml.includes('-<wbr>'), 'Header range hyphen must receive <wbr>');
  assert.ok(hdrHtml.includes('29/04/<wbr><span class="tt-date-year"'), 'Header date must wrap 2026 cleanly');
  assert.ok(hdrHtml.includes('>2026</span>'), '4-digit year 2026 must remain complete');

  // Body DATE_RANGE remains backward-compatible (no break inside dd/mm/yyyy)
  const bodyHtml = injectSafeWbr('29/04/2026', 'DATE_RANGE');
  assert.equal(bodyHtml.includes('<wbr>'), false);

  // Regular DOM table enhanced by enhanceDomTableAutoFit gets safe header date wrapping on thead th
  const tbl = win.document.createElement('table');
  tbl.innerHTML = [
    '<thead><tr>',
    '<th>Hạng phòng</th>',
    '<th>Gói 1\n01/04/2026 - 29/04/2026</th>',
    '<th>Gói 2\n30/04/2026–31/10/2026</th>',
    '</tr></thead>',
    '<tbody><tr><td>Standard</td><td>1.150.000</td><td>1.350.000</td></tr></tbody>'
  ].join('');

  const schema = enhanceDomTableAutoFit(tbl, { viewportMode: 'mobile', containerWidth: 375 });
  assert.ok(schema && schema.colCount === 3);

  const ths = [...tbl.querySelectorAll('thead th')];
  assert.ok(!ths[0].classList.contains('tt-hdr-date-cell'));
  for (const th of [ths[1], ths[2]]) {
    assert.ok(th.classList.contains('tt-hdr-date-cell'));
    assert.equal(th.style.overflow, 'hidden');
    assert.equal(th.style.whiteSpace, 'normal');
    assert.equal(th.style.overflowWrap, 'break-word');
    const years = [...th.querySelectorAll('span.tt-date-year')].map((n) => n.textContent);
    assert.deepEqual(years, ['2026', '2026']);
    assert.ok(th.querySelectorAll('wbr').length >= 3);
  }

  win.close();
});

test('v6.8.22 #8 [3/4]: BenchmarkHub.js completely removes AdminSheetSyncHubCard import & mount with 0 emoji', () => {
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  assert.equal(/AdminSheetSyncHubCard/.test(hubSrc), false, 'BenchmarkHub.js must NOT import or reference AdminSheetSyncHubCard');
  assert.equal(/renderAdminSheetSyncHubCard/.test(hubSrc), false, 'BenchmarkHub.js must NOT call renderAdminSheetSyncHubCard');
  assert.equal(/Trung tâm Trạng thái & Hành động 8 Google Sheet/i.test(hubSrc), false, '8 Google Sheet card title must NOT exist in BenchmarkHub.js');
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/u;
  assert.equal(emojiRx.test(hubSrc), false, 'BenchmarkHub.js must have ZERO emoji');
});

test('v6.8.22 #8 [4/4]: CTV Hub DOM mounts 0 nodes of 8 Google Sheet card for SuperAdmin/Founder, Admin, and CTV on Mobile & Desktop after reload', async () => {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevInnerWidth = globalThis.innerWidth;

  globalThis.document = win.document;
  globalThis.window = win;

  try {
    const { createBenchmarkHub } = await importEsm('src/views/BenchmarkHub.js');

    const sampleHotels = [
      {
        id: 'vinholidays-fiesta-pq',
        hotelName: 'VinHolidays Fiesta Phú Quốc',
        province: 'Phú Quốc',
        area: 'Miền Nam',
        stars: 3,
        minPrice: 1150000,
        pricingStatus: 'READY',
        active: true,
        ctvVisible: true
      }
    ];

    const scenarios = [
      {
        label: 'Founder / SuperAdmin Desktop (1280px)',
        width: 1280,
        user: { email: 'founder@timestravel.vn', isAdmin: true, isSuperAdmin: true, staffRole: 'super_admin' }
      },
      {
        label: 'Founder / SuperAdmin Mobile (375px)',
        width: 375,
        user: { email: 'founder@timestravel.vn', isAdmin: true, isSuperAdmin: true, staffRole: 'super_admin' }
      },
      {
        label: 'Admin Desktop (1280px)',
        width: 1280,
        user: { email: 'admin@timestravel.vn', isAdmin: true, isSuperAdmin: false, staffRole: 'admin' }
      },
      {
        label: 'Regular CTV Mobile (375px)',
        width: 375,
        user: { email: 'ctv@gmail.com', isAdmin: false, isSuperAdmin: false, role: 'ctv' }
      }
    ];

    for (const sc of scenarios) {
      win.innerWidth = sc.width;
      globalThis.innerWidth = sc.width;
      const host = win.document.createElement('div');
      win.document.body.replaceChildren(host);

      const hub = createBenchmarkHub(host, {
        user: sc.user,
        isMobileViewport: () => sc.width <= 768,
        onCheckSheetSyncLive: async () => ({ ok: true }),
        onClearLocalJsonCache: async () => ({ ok: true }),
        onCopy: async () => true
      });

      // Simulate initial load and reload cycle
      hub.setData({ hotels: sampleHotels, siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {}, flights: [] } });
      hub.setData({ hotels: sampleHotels, siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {}, flights: [] } });

      assert.equal(
        host.querySelectorAll('[data-tt-admin-sheet-sync-hub], .tt-admin-sheet-hub, .tt-sheet-sync-hub').length,
        0,
        `${sc.label}: must have 0 AdminSheetSyncHubCard DOM nodes`
      );
      const txt = host.textContent || '';
      assert.equal(/Trung tâm Trạng thái/i.test(txt), false, `${sc.label}: must not render 8 Google Sheet card heading`);
      assert.equal(/8 Google Sheet/i.test(txt), false, `${sc.label}: must not render 8 Google Sheet text or reopen button`);
      assert.ok(txt.includes('VinHolidays Fiesta Phú Quốc'), `${sc.label}: hotel catalog must still render normally`);
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.innerWidth = prevInnerWidth;
    win.close();
  }
});
