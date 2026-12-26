'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'KeyboardEvent', 'File', 'Blob',
    'FileReader', 'localStorage', 'sessionStorage', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('navigator', win.navigator);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('KeyboardEvent', win.KeyboardEvent);
  setG('File', win.File);
  setG('Blob', win.Blob);
  setG('FileReader', win.FileReader);
  setG('localStorage', win.localStorage);
  setG('sessionStorage', win.sessionStorage);
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  win.confirm = () => true;
  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, cleanup };
}

test('v6.8.41 [1/6] T21-M04.1 & T21-M04.4: Landtour cover button hard-hidden for CTV/Sales/Pilot CTV, secondary-left/primary-right button order & 100% pane width host', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280, 860);
  t.after(dom.cleanup);

  const {
    canEditLandtourCover,
    renderLandtourGridV2
  } = await import(__pUrl('src', 'views', 'LandtourGridView.js'));
  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));

  // RBAC matrix for Thêm ảnh bìa
  assert.equal(canEditLandtourCover({ role: 'ctv', canWriteContent: true }), false);
  assert.equal(canEditLandtourCover({ role: 'sales', canWriteContent: true }), false);
  assert.equal(canEditLandtourCover({ role: 'ctv_pilot', isAdmin: true }), false);
  assert.equal(canEditLandtourCover({ role: 'accountant', isAdmin: true }), false);
  assert.equal(canEditLandtourCover({ isAdmin: true, pilotPersona: 'ctv' }), false);
  assert.equal(canEditLandtourCover({ isAdmin: true, pilotPersona: 'sales' }), false);
  assert.equal(canEditLandtourCover({ isAdmin: true, readOnly: true }), false);
  assert.equal(canEditLandtourCover({ isAdmin: false, canWriteContent: false }), false);
  assert.equal(canEditLandtourCover({ isAdmin: true }), true);
  assert.equal(canEditLandtourCover({ role: 'product_staff', canWriteContent: true }), true);

  // SessionStorage pilot persona overrides even if isAdmin: true
  dom.win.sessionStorage.setItem('tt_ops_pilot_persona', 'ctv');
  assert.equal(canEditLandtourCover({ isAdmin: true }), false, 'Active sessionStorage CTV pilot persona must hide Thêm ảnh bìa');
  dom.win.sessionStorage.removeItem('tt_ops_pilot_persona');

  // Card layout: price tier above CTA tier; secondary (Sao chép liên kết) LEFT, primary (Đặt tour / Hỏi phòng Sale) RIGHT
  const copied = [];
  let selectedCount = 0;
  const items = [
    {
      id: 'lt-bana-1',
      title: 'Đà Nẵng – Bà Nà Hills',
      destination: 'Đà Nẵng',
      departure: '08:00–16:30',
      prices: [{ label: 'Khách Việt Nam (Có Buffet)', agencyPrice: 1270000, retailPrice: 1350000 }]
    },
    {
      id: 'lt-rd-1',
      title: 'Rừng Dừa – Hội An',
      destination: 'Đà Nẵng',
      departure: '08:30–14:30',
      prices: [{ label: 'Người lớn', agencyPrice: 750000 }]
    }
  ];

  const gridHost = dom.doc.createElement('div');
  renderLandtourGridV2(gridHost, items, {
    role: 'ctv',
    canWriteContent: true,
    onCopy: (txt) => copied.push(txt),
    onSelect: () => { selectedCount++; }
  });
  assert.equal(gridHost.querySelectorAll('[data-tt-edit-cover="1"]').length, 0, 'CTV must never see Thêm ảnh bìa');
  const firstCard = gridHost.querySelector('.tt-ltv2-card');
  const ctaWrap = firstCard.querySelector('.tt-ltv2-cta-wrap');
  const copyBtn = ctaWrap.querySelector('[data-tt-landtour-copy-link="lt-bana-1"]');
  const bookBtn = ctaWrap.querySelector('[data-tt-landtour-book="lt-bana-1"]');
  assert.ok(copyBtn && bookBtn, 'Card must render both Sao chép liên kết and Đặt tour');
  // Secondary wrapper precedes primary CTA in DOM order
  assert.equal(ctaWrap.firstElementChild.contains(copyBtn), true, 'Secondary Sao chép liên kết must sit on the LEFT');
  assert.equal(ctaWrap.lastElementChild, bookBtn, 'Primary Đặt tour must sit on the RIGHT');
  assert.equal(bookBtn.textContent, 'Đặt tour');

  // Unverified Rừng Dừa uses 'Hỏi phòng Sale' as primary CTA on RIGHT
  const secondCard = gridHost.querySelectorAll('.tt-ltv2-card')[1];
  assert.equal(secondCard.querySelector('[data-tt-landtour-book="lt-rd-1"]').textContent, 'Hỏi phòng Sale');

  // Clicking Sao chép liên kết copies canonical URL without triggering card navigation
  copyBtn.click();
  assert.equal(copied[0], 'https://ctv.timestravel.vn/#landtours/lt-bana-1');
  assert.equal(selectedCount, 0);

  // BenchmarkHub Landtour grid uses .tt-ltv2-host (not nested .tt-lt-grid) and orders detail buttons secondary-left / primary-right
  const hubHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(hubHost);
  const hub = createBenchmarkHub(hubHost, {
    landtourGridView: { renderLandtourGridV2 },
    canWriteContent: () => false,
    onCopy: (txt) => copied.push(txt),
    onAskSales: () => {}
  });
  hub.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: items, tickets: [], incentives: {} }
  });
  hub.setTab('landtours');
  const ltHostWrap = hubHost.querySelector('.tt-ltv2-host');
  assert.ok(ltHostWrap, 'BenchmarkHub must switch outer wrapper to .tt-ltv2-host so Landtour grid uses full right-pane width');
  assert.equal(ltHostWrap.classList.contains('tt-lt-grid'), false, 'Must NOT nest .tt-ltv2-grid inside .tt-lt-grid');
  assert.equal(hubHost.querySelectorAll('[data-tt-edit-cover="1"]').length, 0);

  // Landtour Detail button order: Sao chép liên kết on LEFT, Hỏi phòng Sale / Đặt tour on RIGHT
  hub.openLandtour('lt-bana-1');
  const detailBtns = [...hubHost.querySelectorAll('.tt-lt-article .tt-quick-actions button')];
  const copyIdx = detailBtns.findIndex((b) => b.textContent.includes('Sao chép liên kết'));
  const askIdx = detailBtns.findIndex((b) => b.textContent.includes('Hỏi phòng Sale / Đặt tour'));
  assert.ok(copyIdx >= 0 && askIdx >= 0);
  assert.ok(copyIdx < askIdx, 'Detail view must place Sao chép liên kết on LEFT and Hỏi phòng Sale / Đặt tour on RIGHT');
});

test('v6.8.41 [2/6] T21-M04.2: Eliminates VinWonders · LOẠI VÉ 0 loại, LOẠI VÉ, NGÀY ÁP DỤNG, GIÁ CÔNG BỐ & empty 0-ticket cards across normalize, list, search & detail', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280, 860);
  t.after(dom.cleanup);

  const {
    isTicketHeaderRowTitle,
    normalizeTicketsCatalogV68,
    extractTicketPriceRowsFromMirror
  } = await import(__pUrl('src', 'utils', 'TicketCatalogNormalizer.js'));
  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));

  // Header detector catches all garbage header rows
  assert.equal(isTicketHeaderRowTitle('LOẠI VÉ'), true);
  assert.equal(isTicketHeaderRowTitle('NGÀY ÁP DỤNG'), true);
  assert.equal(isTicketHeaderRowTitle('GIÁ CÔNG BỐ'), true);
  assert.equal(isTicketHeaderRowTitle('VinWonders · LOẠI VÉ'), true);
  assert.equal(isTicketHeaderRowTitle('VinWonders - NGÀY ÁP DỤNG'), true);
  assert.equal(isTicketHeaderRowTitle('SunWorld · GIÁ CÔNG BỐ'), true);
  assert.equal(isTicketHeaderRowTitle('VinWonders Nha Trang'), false);
  assert.equal(isTicketHeaderRowTitle('Sun World Bà Nà Hills'), false);

  const dirtyCatalog = [
    { id: 'vw-header-fake', title: 'VinWonders · LOẠI VÉ', destination: 'VinWonders', active: true, prices: [] },
    { id: 'hdr-ngay', title: 'NGÀY ÁP DỤNG', destination: 'Khác', active: true, prices: [] },
    { id: 'hdr-giacb', title: 'GIÁ CÔNG BỐ', destination: 'Khác', active: true, prices: [] },
    { id: 'vw-empty-0', title: 'VinWonders Nam Hội An', destination: 'Hội An', active: true, prices: [] },
    {
      id: 'vw-nt-real',
      title: 'VinWonders Nha Trang',
      destination: 'Nha Trang',
      active: true,
      prices: [
        { label: 'LOẠI VÉ', agencyPrice: 0, retailPrice: 0 },
        { label: 'NGÀY ÁP DỤNG', agencyPrice: 950000, retailPrice: 950000 },
        { label: 'GIÁ CÔNG BỐ', agencyPrice: 950000, retailPrice: 950000 },
        { label: 'Vé vào cửa tiêu chuẩn Người lớn (>=1m4)', agencyPrice: 880000, retailPrice: 950000 }
      ]
    }
  ];

  const norm1 = normalizeTicketsCatalogV68(dirtyCatalog);
  const norm2 = normalizeTicketsCatalogV68(norm1);
  assert.deepEqual(norm2, norm1, 'Must remain strictly idempotent');
  assert.equal(norm1.length, 1, 'Only real park with >= 1 valid ticket must survive');
  assert.equal(norm1[0].id, 'vw-nt-real');
  assert.equal(norm1[0].prices.length, 1);

  // Mirror extraction also filters header rows inside tables
  const mirrorRows = extractTicketPriceRowsFromMirror({
    blocks: [
      { type: 'section_header', text: 'LOẠI VÉ' },
      {
        type: 'table',
        headerRows: 1,
        rows: [
          [{ t: 'Loại vé' }, { t: 'Giá công bố' }, { t: 'Giá đại lý' }],
          [{ t: 'LOẠI VÉ' }, { t: '950.000' }, { t: '880.000' }],
          [{ t: 'NGÀY ÁP DỤNG' }, { t: '950.000' }, { t: '880.000' }],
          [{ t: 'GIÁ CÔNG BỐ' }, { t: '950.000' }, { t: '880.000' }],
          [{ t: 'Vé vào cổng Người lớn' }, { t: '950.000' }, { t: '880.000' }]
        ]
      }
    ]
  });
  assert.equal(mirrorRows.length, 1);
  assert.equal(mirrorRows[0].label, 'Vé vào cổng Người lớn');
  assert.equal(mirrorRows[0].group, '', 'Header title LOẠI VÉ must not become group heading');

  // BenchmarkHub list, search, and openTicket must never expose VinWonders · LOẠI VÉ 0 loại
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {});
  hub.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: dirtyCatalog, incentives: {} }
  });
  hub.setTab('tickets');
  assert.equal(host.querySelectorAll('.tt-tkv2-park-card').length, 1);
  assert.equal(host.textContent.includes('0 loại'), false);
  assert.equal(host.textContent.includes('LOẠI VÉ'), false);

  // Search for "LOẠI VÉ" returns 0 matches
  const searchIn = host.querySelector('.tt-tkv2-search');
  searchIn.value = 'LOẠI VÉ';
  searchIn.dispatchEvent(new dom.win.Event('input', { bubbles: true }));
  assert.equal(host.querySelectorAll('.tt-tkv2-park-card').length, 0);

  // Attempting to open fake card via deep-link returns false
  assert.equal(hub.openTicket('vw-header-fake'), false);
});

test('v6.8.41 [3/6] T21-M17 [11.2]: SunWorld Ba Na NCT never hardcodes >= 60 tuổi or >=70/>70, always shows official Sales confirmation text', async () => {
  const {
    SUNWORLD_SENIOR_THRESHOLD_LABEL,
    extractAudienceThreshold,
    normalizeTicketsCatalogV68,
    extractTicketPriceRowsFromMirror
  } = await import(__pUrl('src', 'utils', 'TicketCatalogNormalizer.js'));

  const expected = 'NCT: theo quy định SunWorld (cần Sales xác nhận)';
  assert.equal(SUNWORLD_SENIOR_THRESHOLD_LABEL, expected);

  // Direct extractAudienceThreshold checks
  assert.equal(extractAudienceThreshold('Vé Cáp treo (Người lớn tuổi)', '', 'Sun World Bà Nà Hills'), expected);
  assert.equal(extractAudienceThreshold('Vé Cáp treo NCT', '', 'Sun World Bà Nà Hills'), expected);
  assert.equal(extractAudienceThreshold('Vé Cáp treo NCT (>=60 tuổi)', '', 'Sun World Bà Nà Hills'), expected);
  assert.equal(extractAudienceThreshold('Người cao tuổi', ''), expected);
  assert.equal(extractAudienceThreshold('Người lớn tuổi', '').includes('60'), false);
  assert.equal(extractAudienceThreshold('Người lớn tuổi', '').includes('70'), false);

  // Normalize stale cached >= 60 tuổi on Bà Nà NCT rows
  const norm = normalizeTicketsCatalogV68([{
    id: 'tk-bana-nct',
    title: 'Sun World Bà Nà Hills',
    destination: 'Đà Nẵng',
    prices: [
      { label: 'Cáp treo khứ hồi (Người lớn tuổi)', agencyPrice: 700000, retailPrice: 750000, audienceThreshold: '>= 60 tuổi' }
    ]
  }]);
  assert.equal(norm[0].prices[0].audienceThreshold, expected);

  // Mirror extraction for Bà Nà 6-col table
  const rows = extractTicketPriceRowsFromMirror({
    blocks: [
      { type: 'program_banner', text: 'SUN WORLD BÀ NÀ HILLS' },
      {
        type: 'table',
        headerRows: 2,
        rows: [
          [{ t: 'Loại vé', rs: 2 }, { t: 'GIÁ CÔNG BỐ', cs: 3 }, { t: 'GIÁ ĐẠI LÝ', cs: 3 }],
          [{ t: 'NL (>=1m4)' }, { t: 'TE (1m-1m4)' }, { t: 'NCT' }, { t: 'NL (>=1m4)' }, { t: 'TE (1m-1m4)' }, { t: 'NCT' }],
          [{ t: 'Vé vào cổng + Cáp treo' }, { t: '950.000' }, { t: '750.000' }, { t: '750.000' }, { t: '880.000' }, { t: '700.000' }, { t: '700.000' }]
        ]
      }
    ]
  }, { title: 'Sun World Bà Nà Hills', parkGroupKey: 'sunworld_ba_na_hills' });
  const nctRow = rows.find((r) => /Người lớn tuổi/.test(r.label));
  assert.ok(nctRow);
  assert.equal(nctRow.audienceThreshold, expected);
});

test('v6.8.41 [4/6] T21-M17: Column I merged multi-line notes -> inline "Chi tiết" (preserves cart qty, no modal), park-scoped "Lưu ý nhanh", synced to Copy & Inquiry', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280, 900);
  t.after(dom.cleanup);

  const { extractTicketPriceRowsFromMirror } = await import(__pUrl('src', 'utils', 'TicketCatalogNormalizer.js'));
  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));

  // Column I merged vertically across 2 rows with multi-line content
  const banaMirror = {
    blocks: [
      { type: 'program_banner', text: 'SUN WORLD BÀ NÀ HILLS' },
      {
        type: 'table',
        headerRows: 1,
        rows: [
          [{ t: 'STT' }, { t: 'Loại vé' }, { t: 'Giá công bố' }, { t: 'Giá đại lý' }, { t: 'GHI CHÚ' }],
          [{ t: '1' }, { t: 'Combo Cáp treo + Buffet trưa Người lớn' }, { t: '1.250.000' }, { t: '1.150.000' }, { t: 'Bao gồm buffet trưa nhà hàng Four Seasons\nTặng 01 ly bia thủ công tại xưởng bia', rs: 2 }],
          [{ t: '2' }, { t: 'Combo Cáp treo + Buffet trưa Trẻ em (1m-1m4)' }, { t: '950.000' }, { t: '880.000' }],
          [{ t: '3' }, { t: 'Vé vào cổng đơn lẻ Người lớn' }, { t: '950.000' }, { t: '880.000' }, { t: '' }]
        ]
      }
    ]
  };
  const extracted = extractTicketPriceRowsFromMirror(banaMirror, { title: 'Sun World Bà Nà Hills' });
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].detailNote, 'Bao gồm buffet trưa nhà hàng Four Seasons\nTặng 01 ly bia thủ công tại xưởng bia');
  assert.equal(extracted[1].detailNote, 'Bao gồm buffet trưa nhà hàng Four Seasons\nTặng 01 ly bia thủ công tại xưởng bia', 'Merged col I cell must propagate to all spanned rows with newline preserved');
  assert.equal(extracted[2].detailNote, undefined, 'Row with empty col I must not invent detailNote');

  const copiedTexts = [];
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    onCopy: (txt) => copiedTexts.push(txt)
  });

  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [
        {
          id: 'tk-bana',
          title: 'Sun World Bà Nà Hills',
          destination: 'Đà Nẵng',
          active: true,
          notes: ['Lưu ý riêng Bà Nà: Cáp treo vận hành 08:00 - 17:00', 'Trẻ em dưới 1m miễn phí theo chiều cao thực tế'],
          prices: extracted
        },
        {
          id: 'tk-fansipan',
          title: 'Sun World Fansipan Legend',
          destination: 'Sa Pa',
          active: true,
          notes: ['Lưu ý riêng Fansipan: Mang áo ấm vì đỉnh lạnh 8-12 độ C'],
          prices: [
            { label: 'Cáp treo khứ hồi Người lớn', agencyPrice: 800000, retailPrice: 850000 }
          ]
        }
      ],
      incentives: {}
    }
  });
  hub.setTab('tickets');

  // v6.10.6 T25-M02 [2.2 A]: Every ticket row renders inline "Chi tiết" toggle; empty row expands concise "Không có ghi chú riêng"
  const rows = [...host.querySelectorAll('[data-tt-tkv2-row]')];
  assert.equal(rows.length, 3);
  const toggle0 = rows[0].querySelector('[data-tt-tkv2-detail-toggle]');
  const body0 = rows[0].querySelector('[data-tt-tkv2-detail-body]');
  const toggle2 = rows[2].querySelector('[data-tt-tkv2-detail-toggle]');
  const body2 = rows[2].querySelector('[data-tt-tkv2-detail-body]');
  assert.ok(toggle0 && body0, 'Row with col I note must render inline Chi tiết toggle & body');
  assert.ok(toggle2 && body2, 'v6.10.6 [2.2 A]: Row without col I note renders inline Chi tiết toggle with fallback text');
  assert.equal(body0.hidden, true, 'Detail body starts collapsed');
  toggle2.click();
  assert.equal(body2.hidden, false);
  assert.match(body2.textContent, /Không có ghi chú riêng/);
  toggle2.click();
  assert.equal(body2.hidden, true);

  // Select 2 tickets on row 0 first
  rows[0].querySelector('[data-tt-tkv2-add]').click();
  rows[0].querySelector('[data-tt-tkv2-add]').click();
  assert.equal(rows[0].querySelector('[data-tt-tkv2-qty]').textContent, '2');

  // Click "Chi tiết" -> expands inline, preserves newline, opens 0 modals, keeps qty === 2!
  toggle0.click();
  assert.equal(body0.hidden, false);
  assert.equal(toggle0.getAttribute('aria-expanded'), 'true');
  assert.equal(body0.textContent, 'Bao gồm buffet trưa nhà hàng Four Seasons\nTặng 01 ly bia thủ công tại xưởng bia');
  assert.equal(dom.doc.querySelectorAll('dialog[open]').length, 0, 'Must NOT open a modal when expanding inline Chi tiết');
  assert.equal(rows[0].querySelector('[data-tt-tkv2-qty]').textContent, '2', 'Expanding Chi tiết must NOT reset selected ticket quantity');

  // Collapse back -> still keeps qty === 2!
  toggle0.click();
  assert.equal(body0.hidden, true);
  assert.equal(rows[0].querySelector('[data-tt-tkv2-qty]').textContent, '2');

  // Park-level "Điều kiện / Ghi chú chung" (v6.10.6 T25-M02) is strictly scoped to Bà Nà (no Fansipan leakage!)
  const quickCard = host.querySelector('[data-tt-tkv2-quick-notes="tk-bana"]');
  assert.ok(quickCard, 'Must render general conditions card at bottom of park');
  assert.match(quickCard.textContent, /Điều kiện \/ Ghi chú chung|Lưu ý nhanh/);
  assert.equal(quickCard.textContent.includes('Lưu ý riêng Fansipan'), false, 'Must NOT mix notes from Fansipan into Bà Nà');
  const parkToggle = quickCard.querySelector('[data-tt-tkv2-park-notes-toggle="tk-bana"]');
  const parkFull = quickCard.querySelector('[data-tt-tkv2-park-notes-full="tk-bana"]');
  assert.equal(parkFull.hidden, true);
  parkToggle.click();
  assert.equal(parkFull.hidden, false);
  assert.match(parkFull.textContent, /Lưu ý riêng Bà Nà/);
  assert.equal(rows[0].querySelector('[data-tt-tkv2-qty]').textContent, '2', 'Toggling Lưu ý nhanh must NOT lose cart quantities');

  // Copy quote button syncs selected ticket col I note, park notes & canonical link
  const copyQuoteBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sao chép báo giá');
  assert.ok(copyQuoteBtn);
  copyQuoteBtn.click();
  assert.equal(copiedTexts.length, 1);
  assert.match(copiedTexts[0], /Combo Cáp treo \+ Buffet trưa Người lớn × 2/);
  assert.match(copiedTexts[0], /Bao gồm buffet trưa nhà hàng Four Seasons/);
  assert.match(copiedTexts[0], /Lưu ý riêng Bà Nà/);
  assert.match(copiedTexts[0], /https:\/\/ctv\.timestravel\.vn\/#tickets\/tk-bana/);

  // Preview mode also displays detailNote and copies it (T23-M05 [5.1]: set mandatory Ngày sử dụng * first)
  const globalTkDate41 = host.querySelector('[data-tt-tkv2-global-use-date="1"]');
  if (globalTkDate41) {
    globalTkDate41.value = '2027-02-18';
    globalTkDate41.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  }
  host.querySelector('[data-tt-tkv2-open-preview="1"]').click();
  const prevCopyBtn = host.querySelector('[data-tt-tkv2-copy-preview="1"]');
  assert.ok(prevCopyBtn);
  prevCopyBtn.click();
  assert.match(copiedTexts[1], /Chi tiết gói: Bao gồm buffet trưa nhà hàng Four Seasons/);
});

test('v6.8.41 [5/6] T21-M04.3: VisualEditor banner/hero R2 device upload button (JPG/PNG/WebP), instant preview, preserves metadata, keeps old image on error & RBAC gated', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280, 860);
  t.after(dom.cleanup);

  const { setVendorLoadersForTest } = await import(__pUrl('src', 'utils', 'lazyVendor.js'));
  setVendorLoadersForTest({
    loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
    loadDomPurify: async () => null
  });
  t.after(() => setVendorLoadersForTest(null));

  const {
    mountVisualEditor,
    isAllowedBannerUploadFile,
    canEditBannerMedia
  } = await import(__pUrl('src', 'views', 'VisualEditor.js'));

  // File format validator
  assert.equal(isAllowedBannerUploadFile({ name: 'hero.jpg', type: 'image/jpeg', size: 120000 }).ok, true);
  assert.equal(isAllowedBannerUploadFile({ name: 'hero.png', type: 'image/png', size: 120000 }).ok, true);
  assert.equal(isAllowedBannerUploadFile({ name: 'hero.webp', type: 'image/webp', size: 120000 }).ok, true);
  assert.equal(isAllowedBannerUploadFile({ name: 'evil.svg', type: 'image/svg+xml', size: 4000 }).ok, false);
  assert.equal(isAllowedBannerUploadFile({ name: 'doc.pdf', type: 'application/pdf', size: 4000 }).ok, false);
  assert.equal(isAllowedBannerUploadFile({ name: 'huge.png', type: 'image/png', size: 20 * 1024 * 1024 }).ok, false);

  // RBAC check
  assert.equal(canEditBannerMedia({ role: 'ctv' }), false);
  assert.equal(canEditBannerMedia({ role: 'sales' }), false);
  assert.equal(canEditBannerMedia({ pilotPersona: 'ctv' }), false);
  assert.equal(canEditBannerMedia({ canEditBanners: false }), false);
  assert.equal(canEditBannerMedia({ role: 'admin' }), true);

  dom.doc.body.innerHTML = `
    <main class="wrap" data-tt-scope="home">
      <div class="tt-hb-grid">
        <article class="tt-hb-card" data-tt-banner-slot="new_1" data-tt-entity-id="new_1">
          <span class="tt-hb-badge" data-tt-slot="banner-badge">MỚI</span>
          <h3 class="tt-hb-title" data-tt-slot="banner-title">Shilla Monogram</h3>
        </article>
      </div>
    </main>
  `;

  let liveDesign = {
    designRev: 1,
    homeBanners: [{
      id: 'new_1',
      label: 'Banner 1',
      mode: 'manual',
      title: 'Ưu đãi Shilla Monogram',
      subtitle: 'Đà Nẵng · 5 sao · từ 2.450.000đ',
      badge: 'KHÁCH SẠN MỚI',
      ctaText: 'Xem bảng giá',
      hotelId: 'h-shilla',
      imageUrl: 'https://ctv.timestravel.vn/api/media-img?k=banners/old-cover.webp'
    }],
    heroSlides: [{
      id: 'slide-1',
      badge: 'HOT',
      title: 'Slide Độc Quyền',
      subtitle: 'Mô tả slide giữ nguyên',
      ctaText: 'Khám phá',
      hotelId: 'h-bliss',
      mediaType: 'image',
      mediaUrl: 'https://ctv.timestravel.vn/api/media-img?k=banners/old-hero.webp'
    }],
    zones: {},
    dynamicZones: {},
    layerOverrides: { groups: {}, items: {} }
  };

  let uploadShouldFail = false;
  const uploadCalls = [];
  const ed = mountVisualEditor({
    role: 'admin',
    getSiteContent: () => ({ design: liveDesign }),
    getHotels: () => [{ id: 'h-shilla', hotelName: 'Shilla Monogram', province: 'Đà Nẵng' }],
    adminEmail: 'book.timestravel@gmail.com',
    getAdminToken: async () => 'tok-admin',
    onPreviewDesign: (next) => { liveDesign = structuredClone(next); },
    mediaUploader: async (file, opts) => {
      uploadCalls.push({ name: file.name, folder: opts.folder, preset: opts.preset });
      opts.onProgress?.('Đang tải ảnh lên R2…');
      if (uploadShouldFail) {
        throw new Error('Kho lưu trữ ảnh R2 đang tạm gián đoạn. Vui lòng thử lại.');
      }
      return {
        ok: true,
        url: 'https://ctv.timestravel.vn/api/media-img?k=banners/new-uploaded.webp',
        driver: 'r2',
        byteSize: 94208
      };
    }
  });

  // Open Banner Inspector -> verify "Tải ảnh từ máy" button sits next to URL input with preview
  dom.doc.querySelector('[data-tt-banner-slot="new_1"]').click();
  const drawer = dom.doc.querySelector('.tt-ve-drawer');
  const urlInput = drawer.querySelector('[data-ve-media-url="1"]');
  const devBtn = drawer.querySelector('[data-ve-upload-device-btn="1"]');
  const devInput = drawer.querySelector('[data-ve-upload-device-input="1"]');
  const previewImg = drawer.querySelector('[data-ve-media-preview="1"]');
  const errBox = drawer.querySelector('[data-ve-upload-error="1"]');
  const progBox = drawer.querySelector('[data-ve-upload-progress="1"]');

  assert.ok(urlInput && devBtn && devInput && previewImg);
  assert.equal(devBtn.textContent, 'Tải ảnh từ máy');
  assert.equal(previewImg.src, 'https://ctv.timestravel.vn/api/media-img?k=banners/old-cover.webp');

  // 1. Unsupported format (.svg) -> Vietnamese error & keeps old imageUrl untouched
  const badFile = new dom.win.File([new Uint8Array([60, 115, 118, 103])], 'bad.svg', { type: 'image/svg+xml' });
  Object.defineProperty(devInput, 'files', { value: [badFile], configurable: true });
  devInput.onchange();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(errBox.hidden, false);
  assert.match(errBox.textContent, /JPG, PNG hoặc WebP/);
  assert.equal(liveDesign.homeBanners[0].imageUrl, 'https://ctv.timestravel.vn/api/media-img?k=banners/old-cover.webp');

  // 2. Upload error from R2 -> Vietnamese error & preserves old imageUrl + all banner fields
  uploadShouldFail = true;
  const goodFile = new dom.win.File([new Uint8Array([1, 2, 3, 4])], 'banner-new.png', { type: 'image/png' });
  Object.defineProperty(devInput, 'files', { value: [goodFile], configurable: true });
  devInput.onchange();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(errBox.hidden, false);
  assert.match(errBox.textContent, /Kho lưu trữ ảnh R2/);
  assert.equal(liveDesign.homeBanners[0].imageUrl, 'https://ctv.timestravel.vn/api/media-img?k=banners/old-cover.webp', 'Failed upload MUST preserve old imageUrl');
  assert.equal(previewImg.src, 'https://ctv.timestravel.vn/api/media-img?k=banners/old-cover.webp', 'Failed upload MUST restore old preview');

  // 3. Upload success -> updates URL & preview, preserves title/badge/subtitle/hotelId 100%
  uploadShouldFail = false;
  Object.defineProperty(devInput, 'files', { value: [goodFile], configurable: true });
  devInput.onchange();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(errBox.hidden, true);
  assert.equal(progBox.hidden, false);
  assert.match(progBox.textContent, /R2 thành công/);
  const updatedBanner = liveDesign.homeBanners.find((b) => b.id === 'new_1');
  assert.equal(updatedBanner.imageUrl, 'https://ctv.timestravel.vn/api/media-img?k=banners/new-uploaded.webp');
  assert.equal(updatedBanner.title, 'Ưu đãi Shilla Monogram', 'Upload must preserve banner title');
  assert.equal(updatedBanner.badge, 'KHÁCH SẠN MỚI', 'Upload must preserve banner badge');
  assert.equal(updatedBanner.subtitle, 'Đà Nẵng · 5 sao · từ 2.450.000đ', 'Upload must preserve banner subtitle');
  assert.equal(updatedBanner.hotelId, 'h-shilla', 'Upload must preserve linked hotelId');
  assert.equal(urlInput.value, 'https://ctv.timestravel.vn/api/media-img?k=banners/new-uploaded.webp');
  assert.equal(previewImg.src, 'https://ctv.timestravel.vn/api/media-img?k=banners/new-uploaded.webp');
  assert.equal(uploadCalls[uploadCalls.length - 1].folder, 'banners');

  // 4. Hero Slider drawer also exposes "Tải ảnh từ máy", uploads to R2, and preserves slide metadata
  const sliderBtn = [...dom.doc.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.includes('Hero Slider'));
  sliderBtn.click();
  const heroDrawer = dom.doc.querySelector('.tt-ve-drawer');
  const heroDevBtn = heroDrawer.querySelector('[data-ve-upload-device-btn="1"]');
  const heroDevInput = heroDrawer.querySelector('[data-ve-upload-device-input="1"]');
  assert.ok(heroDevBtn && heroDevInput, 'Hero Slider editor must show Tải ảnh từ máy');
  const heroFile = new dom.win.File([new Uint8Array([9, 8, 7, 6])], 'hero-slide.webp', { type: 'image/webp' });
  Object.defineProperty(heroDevInput, 'files', { value: [heroFile], configurable: true });
  heroDevInput.onchange();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(liveDesign.heroSlides[0].mediaUrl, 'https://ctv.timestravel.vn/api/media-img?k=banners/new-uploaded.webp');
  assert.equal(liveDesign.heroSlides[0].title, 'Slide Độc Quyền', 'Hero upload must preserve slide title');
  assert.equal(liveDesign.heroSlides[0].badge, 'HOT', 'Hero upload must preserve slide badge');
  assert.equal(liveDesign.heroSlides[0].subtitle, 'Mô tả slide giữ nguyên', 'Hero upload must preserve slide subtitle');
  assert.equal(liveDesign.heroSlides[0].hotelId, 'h-bliss', 'Hero upload must preserve slide hotelId');
  ed.destroy();

  // 5. Unauthorized role (role: 'ctv') hides "Tải ảnh từ máy" button in Banner Inspector
  const edCtv = mountVisualEditor({
    role: 'ctv',
    getSiteContent: () => ({ design: liveDesign }),
    getHotels: () => [],
    onPreviewDesign: () => {}
  });
  dom.doc.querySelector('[data-tt-banner-slot="new_1"]').click();
  const ctvDrawer = dom.doc.querySelector('.tt-ve-drawer');
  assert.equal(ctvDrawer.querySelector('[data-ve-upload-device-btn="1"]'), null, 'CTV role must NOT see Tải ảnh từ máy');
  edCtv.destroy();
});

test('v6.8.41 [6/6] CSS & Zero-Emoji Hygiene: .tt-ltv2 responsive grid, .tt-tkv2 detail/quick-notes, .tt-label-hint inline & 0 Unicode Emoji across all owned files', () => {
  const css = fs.readFileSync(__pRepo('assets', 'prompt4.css'), 'utf8');
  assert.match(css, /\.tt-ltv2-host\{/);
  assert.match(css, /\.tt-ltv2-grid\{[^}]*repeat\(auto-fill,\s*minmax\(min\(100%,\s*300px\),\s*1fr\)\)/);
  assert.match(css, /\.tt-ltv2-cta-wrap\{[^}]*justify-content:space-between/);
  assert.match(css, /\.tt-tkv2-detail-link\{/);
  assert.match(css, /\.tt-tkv2-detail-body\{[^}]*white-space:pre-line/);
  assert.match(css, /\.tt-tkv2-quick-notes-card\{/);
  assert.match(css, /\.tt-label-hint\{[^}]*display:inline[^}]*white-space:nowrap/);

  const emojiRx = /\p{Extended_Pictographic}/u;
  const ownedFiles = [
    ['src', 'views', 'LandtourGridView.js'],
    ['src', 'utils', 'TicketCatalogNormalizer.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'VisualEditor.js'],
    ['tests', 'v6841_landtour_tickets_banner_upload.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const src = fs.readFileSync(__pRepo(...parts), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode Emoji found in ${parts.join('/')}`);
  }
  const newCssSlice = css.slice(css.indexOf('v6.8.41 (Wave 1 w-catalog-media)'));
  assert.equal(emojiRx.test(newCssSlice), false, 'Disallowed Unicode Emoji found in new prompt4.css block');
});
