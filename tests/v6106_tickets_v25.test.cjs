'use strict';

/**
 * v6.10.6 (The 25 Dot 1 — T25-M02): Tickets V25 Sidecar UI Tests (M02-01..M02-04)
 * - Sidecar CTV-pure src/views/TicketsViewV25.js delegated from BenchmarkHub.js
 * - Mobile (320/375/390/430): short title + admin-only '+ Thêm / Sửa', 1-row contact,
 *   1-row Search + Ngày sử dụng * (dd/mm/yyyy, empty default), 4 dynamic chips (no hardcoded 9),
 *   pastel pink 1-row Cộng lãi/vé + Mức popover, focused park detail & back nav
 * - Desktop (1280): 1-row controls + inline presets + 2-column Master-Detail
 * - Inline Chi tiết ([2.2 A], M02-04): verbatim resolveTicketRowDetailNote, 0 modal, 0 re-render,
 *   0 auto-scroll, empty row shows 'Không có ghi chú riêng' + link to 'Điều kiện / Ghi chú chung'
 * - Cart & pricing: hidden when qty === 0, appears when qty > 0, 0 markup on FREE, 0 fake 0đ on unpriced,
 *   0 NET exposure, preserves Copy Quote / PDF / Copy Link / Ask Sales
 * - Hygiene: 0 Unicode Emoji, 0 external CDN, 0 static/dynamic Ops or VisualEditor imports
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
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

// 5 real parks (proves dynamic chip counts: All=5, Sa Pa=1, Sun World=2, VinWonders=2 — NOT hardcoded 9!)
const SAMPLE_TICKETS_V25 = [
  {
    id: 'tk-fansipan',
    title: 'Sun World Fansipan Legend',
    destination: 'Sa Pa',
    active: true,
    notes: ['Cáp treo vận hành 08:00 - 16:30 hàng ngày', 'Quét mã QR trực tiếp tại cổng'],
    prices: [
      {
        label: 'Cáp treo khứ hồi (Người lớn)',
        agencyPrice: 802000,
        retailPrice: 850000,
        netPrice: 740000,
        detailNote: 'Vé cáp treo 2 chiều Fansipan dành cho khách >= 1m4'
      },
      {
        label: 'Cáp treo khứ hồi (Trẻ em)',
        agencyPrice: 526000,
        retailPrice: 550000,
        netPrice: 480000
      },
      {
        label: 'Em bé dưới 1m (Miễn phí)',
        agencyPrice: 0,
        retailPrice: 0,
        isFree: true,
        priceStatus: 'FREE'
      },
      {
        label: 'Combo VIP Lễ Tết',
        agencyPrice: '',
        retailPrice: 1500000,
        priceStatus: 'CONFIRM_SALES'
      }
    ]
  },
  {
    id: 'tk-bana',
    title: 'Sun World Bà Nà Hills',
    destination: 'Đà Nẵng',
    active: true,
    notes: ['Lưu ý riêng Bà Nà: Không hoàn hủy sau khi xuất QR'],
    prices: [
      { label: 'Cáp treo Người lớn', agencyPrice: 850000, retailPrice: 950000, netPrice: 790000 }
    ]
  },
  {
    id: 'tk-honthom',
    title: 'Sun World Hòn Thơm',
    destination: 'Phú Quốc',
    active: true,
    prices: [
      { label: 'Cáp treo Hòn Thơm (NL)', agencyPrice: 600000, retailPrice: 650000 }
    ]
  },
  {
    id: 'tk-vin-pq',
    title: 'VinWonders Phú Quốc',
    destination: 'Phú Quốc',
    active: true,
    notes: ['Xuất vé QR code VinWonders theo ngày sử dụng'],
    prices: [
      {
        label: 'Vé vào cửa VinWonders (NL)',
        agencyPrice: 802000,
        retailPrice: 850000,
        netPrice: 750000
      },
      {
        label: 'Combo VinWonders & Safari (NL)',
        agencyPrice: 1410000,
        retailPrice: 1500000,
        netPrice: 1320000,
        ghiChu: 'Vé vào cửa 01 lần mỗi khu VinWonders, Safari trong 01 ngày cho cùng 01 khách'
      },
      {
        label: 'Combo VinWonders & Safari (TE)',
        agencyPrice: 1042000,
        retailPrice: 1100000
      }
    ]
  },
  {
    id: 'tk-vin-nt',
    title: 'VinWonders Nha Trang',
    destination: 'Nha Trang',
    active: true,
    prices: [
      { label: 'Vé vào cửa VinWonders Nha Trang (NL)', agencyPrice: 880000, retailPrice: 950000 }
    ]
  }
];

test('v6.10.6 [1/5] Mobile M02-01: Compact header, admin-only "+ Thêm / Sửa", 1-row contact, 1-row Search+Date (dd/mm/yyyy), 4 dynamic chips (no hardcoded 9) & pastel pink Cộng lãi/vé Mức popover', async (t) => {
  const dom = mountDom({ width: 375, height: 812 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const hostCtv = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostCtv);

  // 1. CTV user (canWriteContent = false) -> NO "+ Thêm / Sửa" button
  const hubCtv = createBenchmarkHub(hostCtv, {
    isMobileViewport: () => true,
    canWriteContent: () => false
  });
  hubCtv.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS_V25, incentives: {} }
  });
  hubCtv.setTab('tickets');

  assert.equal(hostCtv.querySelector('[data-tt-tickets-v25="1"]') !== null, true);
  assert.equal(hostCtv.querySelector('[data-tt-slot="sec-title"]')?.textContent?.trim(), 'Vé vui chơi & cáp treo');
  assert.equal(hostCtv.querySelector('[data-tt-tkv25-admin-btn="1"]'), null, 'CTV must NOT see + Thêm / Sửa button');

  // 1-row Contact bar
  const contactBar = hostCtv.querySelector('[data-tt-tkv25-contact-bar="1"]');
  assert.ok(contactBar);
  assert.match(contactBar.textContent, /Mr\. Phùng Đức Toàn/);
  assert.match(contactBar.textContent, /0348\.191\.188/);
  assert.equal(contactBar.querySelector('[data-tt-slot="callout-zalo"]')?.getAttribute('href'), 'https://zalo.me/0348191188');
  assert.equal(contactBar.querySelector('[data-tt-slot="callout-phone"]')?.getAttribute('href'), 'tel:0348191188');

  // 1-row Search + Ngày sử dụng * (dd/mm/yyyy display, empty default)
  const topRow = hostCtv.querySelector('[data-tt-tkv2-search-date-row="1"]');
  assert.equal(topRow.style.display, 'flex');
  assert.equal(topRow.style.flexWrap, 'nowrap');
  const dateInput = hostCtv.querySelector('[data-tt-tkv2-global-use-date="1"]');
  const dateDisplay = hostCtv.querySelector('[data-tt-tkv25-date-display="1"]');
  assert.equal(dateInput.value, '', 'Date input must start empty');
  assert.equal(dateDisplay.textContent.trim(), 'dd/mm/yyyy');
  dateInput.value = '2026-12-26';
  dateInput.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.equal(dateDisplay.textContent.trim(), '26/12/2026', 'Date display must format as dd/mm/yyyy');

  // 4 dynamic group chips (All=5, Sa Pa=1, Sun World=2, VinWonders=2 — ZERO hardcoded 9!)
  const chips = [...hostCtv.querySelectorAll('[data-tt-tkv2-dest-bar="1"] button')];
  assert.deepEqual(
    chips.map((b) => b.textContent.trim()),
    ['Tất cả (5)', 'Sa Pa (1)', 'Sun World (2)', 'VinWonders (2)']
  );
  assert.equal(hostCtv.querySelector('.tt-ticket-filter-summary')?.textContent?.trim(), '5 khu vui chơi & cáp treo');

  // Filter by Sun World -> leaves 2 parks; filter by VinWonders -> leaves 2 parks; back to Tất cả -> 5 parks
  chips[2].click();
  assert.equal(hostCtv.querySelectorAll('.tt-tkv2-park-card').length, 2);
  chips[3].click();
  assert.equal(hostCtv.querySelectorAll('.tt-tkv2-park-card').length, 2);
  chips[0].click();
  assert.equal(hostCtv.querySelectorAll('.tt-tkv2-park-card').length, 5);

  // Pastel pink Cộng lãi/vé bar + Mức popover (0..+200k)
  const mkBar = hostCtv.querySelector('[data-tt-tkv25-markup-bar="1"]');
  const presetsToggle = hostCtv.querySelector('[data-tt-tk-markup-presets-toggle="1"]');
  assert.ok(mkBar && presetsToggle);
  assert.equal(mkBar.classList.contains('is-presets-open'), false);
  presetsToggle.click();
  assert.equal(mkBar.classList.contains('is-presets-open'), true);
  assert.equal(presetsToggle.getAttribute('aria-expanded'), 'true');
  const popoverChips = [...mkBar.querySelectorAll('[data-cmi-chip]')];
  assert.deepEqual(
    popoverChips.map((b) => b.textContent.trim()),
    ['0đ', '+20.000đ', '+50.000đ', '+100.000đ', '+200.000đ']
  );
  // Picking +50.000đ closes popover and updates Fansipan card from 526.000đ -> 576.000đ
  popoverChips[2].click();
  assert.equal(mkBar.classList.contains('is-presets-open'), false, 'Picking preset must close Mức popover');
  const fansipanCard = hostCtv.querySelector('[data-tt-tkv2-park="tk-fansipan"]');
  assert.match(fansipanCard.textContent, /576\.000đ/);

  // 2. Admin user (canWriteContent = true) -> sees "+ Thêm / Sửa" button on same row as title
  const hostAdmin = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostAdmin);
  let editorOpened = 0;
  const hubAdmin = createBenchmarkHub(hostAdmin, {
    isMobileViewport: () => true,
    canWriteContent: () => true,
    onOpenTicketsEditor: () => { editorOpened += 1; }
  });
  hubAdmin.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS_V25, incentives: {} }
  });
  hubAdmin.setTab('tickets');
  const adminBtn = hostAdmin.querySelector('[data-tt-tkv25-admin-btn="1"]');
  assert.ok(adminBtn && adminBtn.textContent.trim() === '+ Thêm / Sửa');
  adminBtn.click();
  assert.equal(editorOpened, 1);
});

test('v6.10.6 [2/5] Inline Chi tiết ([2.2 A], M02-04): verbatim GHI CHÚ, Thu gọn toggle, 0 modal, 0 re-render, 0 scrollIntoView, empty row fallback + Điều kiện / Ghi chú chung link', async (t) => {
  const dom = mountDom({ width: 390, height: 844 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const hub = createBenchmarkHub(host, { isMobileViewport: () => true });
  hub.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS_V25, incentives: {} }
  });
  hub.setTab('tickets');

  // Tap VinWonders Phú Quốc card -> opens focused Mobile detail panel (M02-02 / M02-04)
  host.querySelector('[data-tt-tkv2-park="tk-vin-pq"] .tt-tkv2-park-trigger').click();
  const detailPanel = host.querySelector('[data-tt-tkv2-inline-panel="tk-vin-pq"]');
  assert.ok(detailPanel, 'Mobile park tap must open focused detail panel');
  assert.ok(detailPanel.querySelector('[data-tt-tkv25-back="1"]'), 'Must render ‹ Vé vui chơi back button');

  const rows = [...detailPanel.querySelectorAll('[data-tt-tkv2-row]')];
  assert.equal(rows.length, 3);

  // Add 1 ticket on Combo VinWonders & Safari (NL) (row index 1)
  rows[1].querySelector('[data-tt-tkv2-add]').click();
  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '1');

  // Spy on scrollIntoView on row & detail body to verify ZERO auto-scroll
  let scrollCalls = 0;
  const comboToggle = rows[1].querySelector('[data-tt-tkv2-detail-toggle]');
  const comboBody = rows[1].querySelector('[data-tt-tkv2-detail-body]');
  rows[1].scrollIntoView = () => { scrollCalls += 1; };
  comboBody.scrollIntoView = () => { scrollCalls += 1; };
  comboToggle.scrollIntoView = () => { scrollCalls += 1; };

  assert.equal(comboBody.hidden, true);
  assert.match(comboToggle.textContent, /Chi tiết/);

  // Click Chi tiết -> expands verbatim GHI CHÚ inline, switches to Thu gọn, keeps exact DOM node & qty=1, 0 modal, 0 scroll
  const rowNodeBefore = rows[1];
  comboToggle.click();
  assert.equal(detailPanel.querySelectorAll('[data-tt-tkv2-row]')[1], rowNodeBefore, 'Must NOT re-render row DOM on Chi tiết click');
  assert.equal(comboBody.hidden, false);
  assert.equal(comboToggle.getAttribute('aria-expanded'), 'true');
  assert.match(comboToggle.textContent, /Thu gọn/);
  assert.equal(
    comboBody.textContent.trim(),
    'Vé vào cửa 01 lần mỗi khu VinWonders, Safari trong 01 ngày cho cùng 01 khách'
  );
  assert.equal(dom.doc.querySelectorAll('dialog[open]').length, 0, 'Must NOT open any modal');
  assert.equal(scrollCalls, 0, 'Must NOT auto-scroll when expanding Chi tiết');
  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '1', 'Selected qty must stay 1');

  // Click Thu gọn -> collapses cleanly & keeps qty=1
  comboToggle.click();
  assert.equal(comboBody.hidden, true);
  assert.match(comboToggle.textContent, /Chi tiết/);
  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '1');

  // Row 0 has NO per-row GHI CHÚ -> still renders Chi tiết button; clicking shows "Không có ghi chú riêng" + link to Điều kiện / Ghi chú chung
  const emptyToggle = rows[0].querySelector('[data-tt-tkv2-detail-toggle]');
  const emptyBody = rows[0].querySelector('[data-tt-tkv2-detail-body]');
  assert.ok(emptyToggle && emptyBody);
  emptyToggle.click();
  assert.equal(emptyBody.hidden, false);
  assert.match(emptyBody.textContent, /Không có ghi chú riêng/);
  const openGeneralLink = emptyBody.querySelector('.tt-tkv25-open-general-link');
  assert.ok(openGeneralLink, 'Empty row detail must include link to open Điều kiện / Ghi chú chung');

  const parkFullNotes = detailPanel.querySelector('[data-tt-tkv2-park-notes-full="tk-vin-pq"]');
  assert.equal(parkFullNotes.hidden, true, 'Park general notes start collapsed');
  openGeneralLink.click();
  assert.equal(parkFullNotes.hidden, false, 'Clicking general notes link expands bottom Điều kiện / Ghi chú chung');
  assert.match(parkFullNotes.textContent, /Xuất vé QR code VinWonders/);
  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '1', 'Cart qty remains preserved');

  // Set useDate inside mobile detail panel -> total computes 1.410.000đ; back button returns to Mobile overview keeping cart bar & qty intact
  const mobDateIn = detailPanel.querySelector('[data-tt-tkv25-detail-date-input="1"]');
  assert.ok(mobDateIn, 'Mobile detail panel must have synced Ngày sử dụng * input');
  mobDateIn.value = '2026-12-26';
  mobDateIn.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.equal(detailPanel.querySelector('[data-tt-tkv25-detail-date-display="1"]').textContent.trim(), '26/12/2026');
  detailPanel.querySelector('[data-tt-tkv25-back="1"]').click();
  assert.equal(host.querySelectorAll('.tt-tkv2-park-card').length, 5);
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /1\.410\.000đ/);
});

test('v6.10.6 [3/5] Desktop M02-03 + Pricing, Markup (FREE=0 markup, unpriced!=0đ, 0 NET) & Cart Bar visibility', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { getSharedServiceCart } = await importEsm('src', 'utils', 'ServiceCartStore.js');

  const cart = getSharedServiceCart('ctv_v6106_tickets');
  cart.clearAll();

  const copied = [];
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    getUser: () => ({ uid: 'ctv_v6106_tickets', email: 'ctv@timestravel.vn' }),
    onCopy: (txt) => copied.push(txt)
  });
  hub.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS_V25, incentives: {} }
  });
  hub.setTab('tickets');

  // Desktop 2-col Master-Detail: 5 parks on left, Fansipan active on right
  assert.equal(host.querySelectorAll('.tt-tkv2-park-card').length, 5);
  const detailCol = host.querySelector('.tt-tkv2-detail-col');
  assert.ok(detailCol && detailCol.textContent.includes('Sun World Fansipan Legend'));

  // Zero NET leakage anywhere in DOM
  assert.equal(host.textContent.includes('740.000'), false, 'Must NEVER render NET price 740.000');
  assert.equal(host.textContent.includes('740000'), false);

  // Cart bar strictly hidden when totalQty === 0
  assert.equal(host.querySelector('[data-ticket-sticky-bar="1"]'), null);

  // Select 2 NL Fansipan -> because park has holiday/date-dependent row, before selecting date it prompts for date;
  // once date 2026-12-26 is selected -> 802.000đ × 2 = 1.604.000đ at markup 0đ
  const rows = [...detailCol.querySelectorAll('[data-tt-tkv2-row]')];
  assert.equal(rows.length, 4);
  rows[0].querySelector('[data-tt-tkv2-add]').click();
  rows[0].querySelector('[data-tt-tkv2-add]').click();
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /Chọn ngày sử dụng/);
  const dateIn = host.querySelector('[data-tt-tkv2-global-use-date="1"]');
  dateIn.value = '2026-12-26';
  dateIn.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /1\.604\.000đ/);

  // Open row 0 Chi tiết, then apply +100.000đ markup -> row 0 detail stays open, NL=902.000đ (pub still 850.000đ),
  // FREE row 2 stays 'Miễn phí (0đ)' (ZERO markup), unpriced row 3 stays 'Chờ Sales xác nhận' (NOT 0đ)!
  rows[0].querySelector('[data-tt-tkv2-detail-toggle]').click();
  assert.equal(rows[0].querySelector('[data-tt-tkv2-detail-body]').hidden, false);

  const presetChips = [...host.querySelectorAll('.tt-tkv2-markup [data-cmi-chip]')];
  presetChips[3].click(); // +100.000đ
  assert.equal(rows[0].querySelector('[data-tt-tkv2-detail-body]').hidden, false, 'Markup update must keep open Chi tiết panel');
  assert.equal(rows[0].querySelector('.tt-tkv2-price-col.ctv .tt-tkv2-price-val').textContent.trim(), '902.000đ');
  assert.equal(rows[0].querySelector('.tt-tkv2-price-col.pub .tt-tkv2-price-val').textContent.trim(), '850.000đ');
  assert.equal(rows[2].querySelector('.tt-tkv2-price-col.ctv .tt-tkv2-price-val').textContent.trim(), 'Miễn phí (0đ)', 'FREE ticket must NEVER get markup added');
  assert.equal(rows[3].querySelector('.tt-tkv2-price-col.ctv .tt-tkv2-price-val').textContent.trim(), 'Chờ Sales xác nhận', 'Unpriced ticket must NEVER render 0đ');
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /1\.804\.000đ/);

  // Add FREE ticket (row 2) -> total stays 1.804.000đ (3 vé)
  rows[2].querySelector('[data-tt-tkv2-add]').click();
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /Đã chọn 3 vé/);
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /1\.804\.000đ/);

  // All 4 park quote actions preserved
  const actTexts = [...detailCol.querySelectorAll('.tt-tkv25-park-acts button')].map((b) => b.textContent.trim());
  assert.ok(actTexts.includes('Sao chép báo giá'));
  assert.ok(actTexts.includes('Xuất PDF'));
  assert.ok(actTexts.includes('Sao chép liên kết'));
  assert.ok(actTexts.includes('Hỏi vé với Sales'));

  // Copy quote produces verbatim detailNote & 0 NET
  detailCol.querySelector('.tt-tkv25-act-copy').click();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /Cáp treo khứ hồi \(Người lớn\) × 2/);
  assert.match(copied[0], /Vé cáp treo 2 chiều Fansipan dành cho khách >= 1m4/);
  assert.equal(copied[0].includes('740'), false, 'Copied quote must NEVER leak NET');

  // Add to shared cart (date already set to 2026-12-26) -> updates cart cleanly once
  host.querySelector('[data-ticket-sticky-bar="1"] [data-tt-add-to-cart="ticket"]').click();
  const snap = cart.getSnapshot();
  assert.equal(snap.lines.length, 2);
  assert.equal(snap.lines[0].useDate, '2026-12-26');
  assert.equal(snap.lines[0].totalVnd, 1804000);
  assert.equal(snap.lines[1].priceStatusLabel, 'Miễn phí (0đ)');
  assert.equal(snap.lines[1].totalVnd, null, 'FREE line never adds paid markup to cart total');

  // Decrement all back to 0 -> cart bar hides completely
  rows[0].querySelector('.tt-tkv2-qty-btn').click();
  rows[0].querySelector('.tt-tkv2-qty-btn').click();
  rows[2].querySelector('.tt-tkv2-qty-btn').click();
  assert.equal(host.querySelector('[data-ticket-sticky-bar="1"]'), null, 'Cart bar must hide when totalQty === 0');
});

test('v6.10.6 [4/5] Pure helpers: formatTicketDateDisplayVi & filterTicketsForV25', async () => {
  const { formatTicketDateDisplayVi, filterTicketsForV25 } = await importEsm('src', 'views', 'TicketsViewV25.js');
  assert.equal(formatTicketDateDisplayVi('2026-12-26'), '26/12/2026');
  assert.equal(formatTicketDateDisplayVi(''), '');

  const onlySapa = filterTicketsForV25(SAMPLE_TICKETS_V25, { chipGroup: 'Sa Pa' });
  assert.deepEqual(onlySapa.map((x) => x.id), ['tk-fansipan']);

  const onlySun = filterTicketsForV25(SAMPLE_TICKETS_V25, { chipGroup: 'Sun World' });
  assert.deepEqual(onlySun.map((x) => x.id), ['tk-bana', 'tk-honthom']);

  const onlyVin = filterTicketsForV25(SAMPLE_TICKETS_V25, { chipGroup: 'VinWonders' });
  assert.deepEqual(onlyVin.map((x) => x.id), ['tk-vin-pq', 'tk-vin-nt']);

  const bySearch = filterTicketsForV25(SAMPLE_TICKETS_V25, { query: 'safari' });
  assert.deepEqual(bySearch.map((x) => x.id), ['tk-vin-pq']);
});

test('v6.10.6 [5/5] Hygiene, Zero-KB CTV Isolation & CSS scope: 0 Emoji, 0 CDN, 0 Ops/VisualEditor imports, v6105 & v6102 CSS preserved', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const strictEmojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const ultraStrictEmojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|maxcdn\.bootstrapcdn\.com)/i;
  const forbiddenImportRx = /(?:import\s+[^;\n]*['"][^'"]*(?:\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js)['"]|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js)['"]\s*\))/;

  const files = [
    ['src', 'views', 'TicketsViewV25.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['assets', 'prompt4.css']
  ];
  for (const parts of files) {
    const rel = parts.join('/');
    const src = readText(...parts);
    const rx = rel.endsWith('BenchmarkHub.js') ? strictEmojiRx : ultraStrictEmojiRx;
    const hit = src.match(emojiRx) || src.match(rx);
    assert.equal(hit, null, `Disallowed Unicode Emoji "${hit?.[0]}" in ${rel}`);
    assert.equal(cdnRx.test(src), false, `Disallowed External CDN URL in ${rel}`);
  }

  // Zero-KB CTV Isolation on TicketsViewV25.js (no static or dynamic Ops/VisualEditor imports)
  const v25Src = readText('src', 'views', 'TicketsViewV25.js');
  assert.doesNotMatch(v25Src, forbiddenImportRx, 'TicketsViewV25.js must be 100% CTV-pure');

  // CSS contracts in assets/prompt4.css
  const css = readText('assets', 'prompt4.css');
  assert.match(css, /\.tt-tkv25-root\{[^}]*overflow-x:clip/);
  assert.match(css, /\.tt-tkv25-markup\{[^}]*#FDF2F5/);
  assert.match(css, /\.tt-tkv25-chip-bar\{[^}]*flex-wrap:wrap/);
  assert.match(css, /\.tt-tkv25-detail-body\{[^}]*white-space:pre-line/);
  // Preserves v6105 header & v6102 .tt-sheet-table untouched
  assert.match(css, /#tt-company-strip\[data-tt-strip-layout="v6105"\]/);
  assert.match(css, /\.tt-sheet-table\s*td:not\(\.tt-m1-price\)/);
});
