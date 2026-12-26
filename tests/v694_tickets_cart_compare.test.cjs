'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860) {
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
    else setG(k, win[k]);
  }
  win.confirm = () => true;

  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

const SAMPLE_TICKETS = [
  {
    id: 'tk-bana',
    title: 'Sun World Bà Nà Hills',
    destination: 'Đà Nẵng',
    active: true,
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    stopSaleDates: ['2026-12-30'],
    prices: [
      { label: 'Cáp treo Người lớn', agencyPrice: 850000, retailPrice: 950000 },
      { label: 'Cáp treo Trẻ em (1m - 1m4)', agencyPrice: 700000, retailPrice: 750000 }
    ]
  },
  {
    id: 'tk-fansipan',
    title: 'Sun World Fansipan Legend',
    destination: 'Sa Pa',
    active: true,
    prices: [
      { label: 'Cáp treo khứ hồi Người lớn', agencyPrice: 800000, retailPrice: 850000 }
    ]
  }
];

const SAMPLE_HOTELS = [
  {
    id: 'h-dom-only',
    hotelName: 'Meliá Đà Nẵng Beach Resort',
    province: 'Đà Nẵng',
    stars: 5,
    minPrice: 2800000,
    market: 'domestic',
    targetAudience: 'Khách nội địa Việt Nam',
    stayPeriod: '01/01/2026 - 31/12/2026',
    childPolicy: 'Trẻ dưới 6 tuổi miễn phí ngủ chung bố mẹ',
    highlights: ['Bãi biển riêng', 'Ăn sáng buffet'],
    specialTypes: ['commit']
  },
  {
    id: 'h-inb-only',
    hotelName: 'InterContinental Phu Quoc',
    province: 'Phú Quốc',
    stars: 5,
    minPrice: 4200000,
    market: 'inbound',
    targetAudience: 'Khách quốc tế / Inbound',
    stayPeriod: '01/01/2026 - 31/03/2027',
    childPolicy: 'Trẻ dưới 12 tuổi miễn phí tối đa 2 bé',
    highlights: ['Sunset Bar', 'Hồ bơi vô cực'],
    specialTypes: ['top_account']
  },
  {
    id: 'h-shared-explicit',
    hotelName: 'Sheraton Grand Đà Nẵng',
    province: 'Đà Nẵng',
    stars: 5,
    minPrice: 3100000,
    markets: ['domestic', 'inbound'],
    targetAudience: 'Khách Nội địa & Quốc tế',
    stayPeriod: '01/01/2026 - 31/12/2027',
    childPolicy: 'Trẻ dưới 6 tuổi miễn phí ăn sáng',
    highlights: ['Hồ bơi 250m', 'Đưa đón sân bay'],
    specialTypes: ['voucher']
  },
  {
    id: 'h-shared-default',
    hotelName: 'Radisson Blu Phú Quốc',
    province: 'Phú Quốc',
    stars: 5,
    minPrice: 2430000,
    stayPeriod: '01/11/2026 - 31/03/2027',
    childPolicy: 'Trẻ dưới 12 tuổi miễn phí phòng',
    highlights: ['Gần Grand World', 'Bãi Dài']
  }
];

test('v6.9.4 [1/7] T23-M05 + [5.1]: Tickets layout (Search + Ngày sử dụng * same row, empty default), Cộng lãi: 5 presets CTV-only, fixed bottom sticky bar, and missing-date guard keeps quantities', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280, 860);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { getSharedServiceCart } = await importEsm('src', 'utils', 'ServiceCartStore.js');

  const cart = getSharedServiceCart('ctv_ticket_v694');
  cart.clearAll();

  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const hub = createBenchmarkHub(host, {
    getUser: () => ({ uid: 'ctv_ticket_v694', email: 'ctv@timestravel.vn' })
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: SAMPLE_TICKETS,
      incentives: {}
    }
  });
  hub.setTab('tickets');

  // 1. Search + Ngày sử dụng * on the SAME horizontal row, search wider than date, empty default
  const topRow = host.querySelector('[data-tt-tkv2-search-date-row="1"]');
  assert.ok(topRow, 'Search & Ngày sử dụng * row must exist');
  assert.equal(topRow.style.display, 'flex');
  assert.equal(topRow.style.flexWrap, 'nowrap');
  const searchCol = topRow.querySelector('.tt-tkv2-search-col');
  const dateCol = topRow.querySelector('.tt-tkv2-date-col');
  assert.ok(searchCol && dateCol);
  assert.ok(searchCol.style.flex.startsWith('1.6'), 'Search column must be wider (flex 1.6)');
  assert.ok(dateCol.style.flex.startsWith('1'), 'Date column must sit to the right (flex 1)');
  assert.match(dateCol.textContent, /Ngày sử dụng \*/);

  const dateInput = host.querySelector('[data-tt-tkv2-global-use-date="1"]');
  assert.ok(dateInput, 'Global Ngày sử dụng * input must exist');
  assert.equal(dateInput.value, '', 'Ngày sử dụng * MUST be empty by default (never today)');

  // 2. Markup label is 'Cộng lãi:' (no 'CTV'), has − / + steppers, /vé, and 5 visible external presets
  const markupLbl = host.querySelector('[data-tt-ticket-markup-label="1"]');
  assert.ok(markupLbl);
  assert.equal(markupLbl.textContent.trim(), 'Cộng lãi:');
  assert.equal(markupLbl.textContent.includes('CTV'), false, 'Markup label must drop CTV');
  assert.ok(host.querySelector('[data-tt-tk-markup-dec="1"]'));
  assert.ok(host.querySelector('[data-tt-tk-markup-inc="1"]'));
  assert.equal(host.querySelector('.tt-tkv2-markup .tt-markup-unit')?.textContent?.trim(), '/vé');

  const presetChips = [...host.querySelectorAll('.tt-tkv2-markup [data-cmi-chip]')];
  assert.deepEqual(
    presetChips.map((b) => b.textContent.trim()),
    ['0đ', '+20.000đ', '+50.000đ', '+100.000đ', '+200.000đ'],
    'All 5 ticket markup quick presets must be rendered visibly outside'
  );

  // Clicking +50.000đ adds ONLY to Giá CTV (850k -> 900k), NEVER changes Giá công bố (950k)
  presetChips[2].click();
  const firstRow = host.querySelector('[data-tt-tkv2-row]');
  const ctvPriceText = firstRow.querySelector('.tt-tkv2-price-col.ctv .tt-tkv2-price-val')?.textContent?.trim();
  const pubPriceText = firstRow.querySelector('.tt-tkv2-price-col.pub .tt-tkv2-price-val')?.textContent?.trim();
  assert.equal(ctvPriceText, '900.000đ');
  assert.equal(pubPriceText, '950.000đ', 'Giá công bố must NEVER change when adding markup');

  // 3. Sticky bar hidden when total qty === 0
  assert.equal(host.querySelector('[data-ticket-sticky-bar="1"]'), null, 'Sticky bar must be hidden when qty === 0');

  // Add 2 tickets -> fixed bottom sticky bar appears with both action buttons
  const addBtn = firstRow.querySelector('[data-tt-tkv2-add]');
  addBtn.click();
  addBtn.click();
  assert.equal(firstRow.querySelector('[data-tt-tkv2-qty]')?.textContent, '2');

  const stickyBar = host.querySelector('[data-ticket-sticky-bar="1"]');
  assert.ok(stickyBar, 'Sticky bar must appear when total qty >= 1');
  assert.equal(stickyBar.style.position, 'fixed');
  assert.equal(stickyBar.style.bottom, '0px');
  assert.match(stickyBar.style.paddingBottom, /safe-area-inset-bottom/);
  assert.match(stickyBar.textContent, /Đã chọn 2 vé/);
  assert.match(stickyBar.textContent, /1\.800\.000đ/);

  // 4. Chốt [5.1]: Clicking Thêm giỏ hàng or Xem trước & Hỏi Sales without Ngày sử dụng * blocks,
  //    scrolls/focuses/showPicker on date input, shows reminder, keeps 100% qty (2), does NOT fill today!
  let scrolled = false;
  let focused = false;
  let pickerOpened = false;
  dateInput.scrollIntoView = () => { scrolled = true; };
  dateInput.focus = () => { focused = true; };
  dateInput.showPicker = () => { pickerOpened = true; };

  stickyBar.querySelector('[data-tt-add-to-cart="ticket"]').click();
  assert.equal(scrolled, true, 'Must smooth-scroll to Ngày sử dụng * when missing');
  assert.equal(focused, true, 'Must focus Ngày sử dụng * when missing');
  assert.equal(pickerOpened, true, 'Must invoke showPicker() if available');
  assert.equal(dateInput.value, '', 'Must NEVER auto-fill today');
  assert.equal(cart.getSnapshot().lines.length, 0, 'Must NOT add to cart without useDate');
  assert.equal(firstRow.querySelector('[data-tt-tkv2-qty]')?.textContent, '2', 'Must keep 100% selected qty');
  const remindEl = host.querySelector('[data-tt-tkv2-date-remind="1"]');
  assert.ok(remindEl && !remindEl.hidden && /Ngày sử dụng/.test(remindEl.textContent));

  // Also test Xem trước & Hỏi Sales blocked when missing date
  stickyBar.querySelector('[data-tt-tkv2-open-preview="1"]').click();
  assert.equal(host.querySelector('[data-tt-tkv2-preview="1"]'), null, 'Must NOT open preview when date is blank');
  assert.equal(firstRow.querySelector('[data-tt-tkv2-qty]')?.textContent, '2', 'Qty stays 2 after preview block');

  // 5. Select a valid date -> both Thêm giỏ hàng & Xem trước & Hỏi Sales succeed
  dateInput.value = '2026-12-26';
  dateInput.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.equal(remindEl.hidden, true, 'Reminder clears once date is selected');

  host.querySelector('[data-ticket-sticky-bar="1"] [data-tt-add-to-cart="ticket"]').click();
  const cartSnap = cart.getSnapshot();
  assert.equal(cartSnap.lines.length, 1);
  assert.equal(cartSnap.lines[0].useDate, '2026-12-26');
  assert.equal(cartSnap.lines[0].qty, 2);
  assert.equal(cartSnap.lines[0].totalVnd, 1800000);

  host.querySelector('[data-ticket-sticky-bar="1"] [data-tt-tkv2-open-preview="1"]').click();
  assert.ok(host.querySelector('[data-tt-tkv2-preview="1"]'), 'Preview opens cleanly once date is selected');

  // Return to edit and decrement qty back to 0 -> sticky bar hides completely
  host.querySelector('[data-tt-tkv2-edit="1"]').click();
  const decRowBtn = host.querySelector('[data-tt-tkv2-row] .tt-tkv2-qty-btn');
  decRowBtn.click();
  decRowBtn.click();
  assert.equal(host.querySelector('[data-ticket-sticky-bar="1"]'), null, 'Sticky bar hides when qty returns to 0');
});

test('v6.9.4 [2/7] T23-M05: Mobile viewport (390px) keeps Search + Ngày sử dụng * on the same row', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 390, 844);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const hub = createBenchmarkHub(host, { isMobileViewport: () => true });
  hub.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS, incentives: {} }
  });
  hub.setTab('tickets');

  const topRow = host.querySelector('[data-tt-tkv2-search-date-row="1"]');
  assert.ok(topRow);
  assert.equal(topRow.style.display, 'flex');
  assert.equal(topRow.style.flexWrap, 'nowrap');
  assert.equal(host.querySelector('[data-tt-tkv2-global-use-date="1"]').value, '');
});

test('v6.9.4 [3/7] T23-M05: ServiceCartStore & ServiceCartDrawer per-line independent useDate + hard checkout lock on expired, stop-sale, and 0đ/missing price', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { ServiceCartStore, isCartLineCheckoutBlocked } = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const { openServiceCartDrawer } = await importEsm('src', 'views', 'ServiceCartDrawer.js');

  const cart = new ServiceCartStore({ scopeKey: 'ctv_cart_v694', storage: dom.win.localStorage });
  cart.clearAll();

  const l1 = cart.addLine({
    serviceType: 'ticket',
    productId: 'tk-bana',
    productName: 'Sun World Bà Nà Hills — Cáp treo NL',
    useDate: '2026-12-26',
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    stopSaleDates: ['2026-12-30'],
    qty: 2,
    unitPriceVnd: 850000,
    totalVnd: 1700000
  });
  const l2 = cart.addLine({
    serviceType: 'landtour',
    productId: 'lt-bana',
    productName: 'ĐN – Bà Nà Hills',
    useDate: '2026-12-27',
    validFrom: '2026-09-20',
    validTo: '2026-12-31',
    qty: 1,
    unitPriceVnd: 1270000,
    totalVnd: 1270000
  });

  let sendInvoked = 0;
  const checkDateStatus = (nextDate, line) => {
    if (nextDate === '2026-12-29') {
      return { status: 'price_zero', unitPriceVnd: 0, totalVnd: 0, message: 'Ngày 29/12/2026 chưa có bảng giá (0đ).' };
    }
    if (nextDate === '2026-12-28' && line.productId === 'tk-bana') {
      return { status: 'ok', unitPriceVnd: 900000, totalVnd: 900000 * line.qty };
    }
    return null;
  };

  const drawer = openServiceCartDrawer({
    doc: dom.doc,
    cart,
    initialView: 'full',
    checkDateStatus,
    onSendSelected: () => {
      sendInvoked += 1;
      return { ok: true };
    }
  });

  // Independent per-line date inputs rendered
  const dateIn1 = dom.doc.querySelector(`[data-cart-line-date="${l1.cartLineId}"]`);
  const dateIn2 = dom.doc.querySelector(`[data-cart-line-date="${l2.cartLineId}"]`);
  assert.ok(dateIn1 && dateIn2);
  assert.equal(dateIn1.value, '2026-12-26');
  assert.equal(dateIn2.value, '2026-12-27');

  // A) Change Line 1 to EXPIRED date (2027-01-15 > validTo 2026-12-31) -> Line 2 untouched, Line 1 blocked, checkout hard-locked
  dateIn1.value = '2027-01-15';
  dateIn1.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  const snapExpired = cart.getSnapshot();
  const updatedL1 = snapExpired.lines.find((x) => x.cartLineId === l1.cartLineId);
  const unchangedL2 = snapExpired.lines.find((x) => x.cartLineId === l2.cartLineId);
  assert.equal(unchangedL2.useDate, '2026-12-27', 'Editing Line 1 date MUST NOT affect Line 2');
  assert.equal(updatedL1.dateCheckStatus, 'expired');
  assert.equal(isCartLineCheckoutBlocked(updatedL1), true);
  assert.equal(updatedL1.totalVnd, null, 'Expired line MUST clear stale old price');
  assert.ok(dom.doc.querySelector(`[data-cart-date-alert="${l1.cartLineId}"]`), 'Red alert must appear on expired line');
  assert.equal(dom.doc.querySelector('[data-cart-submit-selected="1"]').disabled, true, 'Checkout button must be locked');
  assert.equal(drawer.triggerSendSelected(), null, 'triggerSendSelected MUST block checkout when selected line is expired');
  assert.equal(sendInvoked, 0);

  // B) Change Line 1 to STOP-SALE date (2026-12-30) -> blocked with stop_sale alert
  const dateIn1b = dom.doc.querySelector(`[data-cart-line-date="${l1.cartLineId}"]`);
  dateIn1b.value = '2026-12-30';
  dateIn1b.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.equal(cart.getSnapshot().lines[0].dateCheckStatus, 'stop_sale');
  assert.match(dom.doc.querySelector(`[data-cart-date-alert="${l1.cartLineId}"]`).textContent, /Stop Sales/i);
  assert.equal(dom.doc.querySelector('[data-cart-submit-selected="1"]').disabled, true);
  assert.equal(drawer.triggerSendSelected(), null);

  // C) Change Line 1 to 0đ / missing price date (2026-12-29 via callback) -> blocked, never allows 0đ checkout
  const dateIn1c = dom.doc.querySelector(`[data-cart-line-date="${l1.cartLineId}"]`);
  dateIn1c.value = '2026-12-29';
  dateIn1c.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.equal(cart.getSnapshot().lines[0].checkoutBlocked, true);
  assert.equal(cart.getSnapshot().lines[0].totalVnd, null);
  assert.equal(dom.doc.querySelector('[data-cart-submit-selected="1"]').disabled, true);
  assert.equal(drawer.triggerSendSelected(), null);

  // D) Change Line 1 to valid date (2026-12-28 -> callback returns 900.000đ/ticket -> 1.800.000đ) -> unlocks checkout!
  const dateIn1d = dom.doc.querySelector(`[data-cart-line-date="${l1.cartLineId}"]`);
  dateIn1d.value = '2026-12-28';
  dateIn1d.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  const snapValid = cart.getSnapshot();
  assert.equal(snapValid.lines[0].checkoutBlocked, false);
  assert.equal(snapValid.lines[0].totalVnd, 1800000);
  assert.equal(dom.doc.querySelector(`[data-cart-date-alert="${l1.cartLineId}"]`), null);
  assert.equal(dom.doc.querySelector('[data-cart-submit-selected="1"]').disabled, false);

  const sendResult = drawer.triggerSendSelected();
  assert.deepEqual(sendResult, { ok: true });
  assert.equal(sendInvoked, 1);
  drawer.close();
});

test('v6.9.4 [4/7] T23-M15 + T24-M08 (Superseded v6.10.5): Hub top contact strip preserves v6105 3-line Mobile / 2-line Desktop layout (3 direct Zalo groups + right-aligned Zalo OA under website) & standalone fallback', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { createBenchmarkHub, syncHubHeaderContactStrip } = await importEsm('src', 'views', 'BenchmarkHub.js');

  // 1. Hydrating real v6.10.5 #tt-company-strip[data-tt-strip-layout="v6105"]
  dom.doc.body.innerHTML = `
    <div class="tt-company-strip" id="tt-company-strip" data-tt-strip-layout="v6105">
      <div class="wrap tt-company-strip-inner">
        <span class="tt-cs-item tt-cs-hotline-item" data-tt-cs-part="hotline">Hotline: <a id="tt-cs-hotline" href="tel:0969024222">0969.024.222</a></span>
        <span class="tt-cs-item tt-cs-offices-item" data-tt-cs-part="offices"><strong>VP:</strong> <span id="tt-cs-offices">Hà Nội · Phú Thọ · Đà Nẵng</span></span>
        <span class="tt-cs-item tt-cs-web-item" data-tt-cs-part="website"><a id="tt-cs-web" href="https://timestravel.vn">timestravel.vn</a></span>
        <div class="tt-cs-actions-group" data-tt-cs-part="actions">
          <button type="button" class="tt-cs-dir-btn" id="tt-cs-dir-open">Liên hệ (23)</button>
          <span class="tt-hub-zalo-wrap" data-tt-hub-zalo-wrap="1" data-tt-zalo-groups-count="3">
            <button type="button" class="tt-zalo-groups-toggle-btn" data-tt-zalo-groups-toggle="1" aria-expanded="false"><span>Nhóm Zalo</span></button>
            <span class="tt-zalo-groups-inline" data-tt-zalo-groups="3">
              <a class="tt-cs-link tt-zalo-group-link" id="tt-cs-zalo" data-tt-zalo-group="1" data-zalo-group-direct="1" href="https://zalo.me/g/hhqzzj354">Nhóm Zalo 1</a>
              <a class="tt-cs-link tt-zalo-group-link" data-tt-zalo-group="2" data-zalo-group-direct="2" href="https://zalo.me/g/mrnlbq266">Nhóm Zalo 2</a>
              <a class="tt-cs-link tt-zalo-group-link" data-tt-zalo-group="3" data-zalo-group-direct="3" href="https://zalo.me/g/shnhwq822">Nhóm Zalo 3</a>
            </span>
          </span>
        </div>
        <a class="tt-cs-link tt-zalo-oa-btn tt-cs-zalo-oa-right" id="tt-cs-zalo-oa" data-tt-zalo-oa="1" data-tt-cs-part="zalo-oa" href="https://zalo.me/1876348467505639140?src=qr">Zalo OA</a>
      </div>
    </div>
    <div id="hub-host"></div>
  `;

  const syncRes = syncHubHeaderContactStrip({ doc: dom.doc, isMobile: false });
  assert.equal(syncRes.hydrated, true);
  assert.equal(syncRes.layout, 'v6105');

  const oaLink = dom.doc.querySelector('#tt-company-strip [data-tt-zalo-oa="1"]');
  assert.ok(oaLink, 'Zalo OA link must render in #tt-company-strip');
  assert.equal(oaLink.textContent.trim(), 'Zalo OA');
  assert.equal(oaLink.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');
  assert.equal(oaLink.getAttribute('data-tt-cs-part'), 'zalo-oa', 'Zalo OA must stay in its right-aligned grid slot under website');

  const groupLinks = [...dom.doc.querySelectorAll('#tt-company-strip [data-tt-zalo-group]')];
  assert.equal(groupLinks.length, 3, 'Must render exactly 3 Zalo CTV group links');
  assert.deepEqual(groupLinks.map((a) => a.getAttribute('data-zalo-group-direct')), ['1', '2', '3']);
  assert.deepEqual(groupLinks.map((a) => a.textContent.trim()), ['Nhóm Zalo 1', 'Nhóm Zalo 2', 'Nhóm Zalo 3']);
  assert.deepEqual(groupLinks.map((a) => a.getAttribute('href')), [
    'https://zalo.me/g/hhqzzj354',
    'https://zalo.me/g/mrnlbq266',
    'https://zalo.me/g/shnhwq822'
  ]);

  // Mobile dropdown toggle opens/closes the 3-group compact menu without duplicating links
  const toggleBtn = dom.doc.querySelector('#tt-company-strip [data-tt-zalo-groups-toggle="1"]');
  const wrap = dom.doc.querySelector('#tt-company-strip [data-tt-hub-zalo-wrap="1"]');
  assert.ok(toggleBtn && wrap);
  assert.equal(wrap.classList.contains('is-open'), false);
  toggleBtn.click();
  assert.equal(wrap.classList.contains('is-open'), true);
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');

  // 2. Standalone BenchmarkHub without #tt-company-strip renders its own single-row contact strip
  dom.doc.body.innerHTML = '<div id="hub-standalone"></div>';
  const host = dom.doc.getElementById('hub-standalone');
  const hub = createBenchmarkHub(host, {});
  hub.setData({ hotels: SAMPLE_HOTELS, siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });

  const strip = host.querySelector('[data-tt-hub-contact-strip="1"]');
  assert.ok(strip, 'Standalone Hub must render compact top contact strip');
  assert.equal(strip.querySelector('[data-tt-zalo-oa="1"]')?.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');
  assert.equal(strip.querySelectorAll('[data-tt-zalo-group]').length, 3);
});

test('v6.9.4 [5/7] T24-M08 (Superseded v6.10.5): CTV hotel list removes .tt-market-filter-bar while keeping all hotels visible & PricingEngine market helpers intact', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { createBenchmarkHub, matchesHotelMarketFilter } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const hub = createBenchmarkHub(host, {});
  hub.setData({
    hotels: SAMPLE_HOTELS,
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });

  // T24-M08: Market filter bar is removed from CTV hotel list
  assert.equal(host.querySelector('.tt-market-filter-bar'), null, 'CTV hotel list must NOT render .tt-market-filter-bar');
  assert.equal(host.querySelectorAll('[data-market-filter]').length, 0, 'CTV hotel list must NOT render [data-market-filter] buttons');

  // Default 'all' market never hides any hotel on CTV list
  const visibleIds = [...host.querySelectorAll('[data-tt-hotel-card]')].map((c) => c.getAttribute('data-tt-hotel-card'));
  assert.equal(visibleIds.length, 4);
  assert.equal(hub.getState().market, 'all');

  // Underlying market scope helper remains accurate for hotel pricing/stay logic
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[0], 'domestic'), true);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[0], 'inbound'), false);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[1], 'inbound'), true);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[1], 'domestic'), false);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[2], 'domestic'), true);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[2], 'inbound'), true);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[3], 'domestic'), true);
  assert.equal(matchesHotelMarketFilter(SAMPLE_HOTELS[3], 'inbound'), true);
});

test('v6.9.4 [6/7] T23-M11.04 & T24-M08 (Superseded v6.10.5): CTV cards omit compare toggle/bar (keep Thích), while HotelCompareModal & Stay->Combo handoff (tt_combo_handoff_v694) stay 100% intact', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const {
    createBenchmarkHub,
    COMBO_HANDOFF_STORAGE_KEY,
    readComboHandoffPayload
  } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { buildHotelCompareMatrix, openHotelCompareModal } = await importEsm('src', 'views', 'HotelCompareModal.js');

  // 1. Pure matrix builder (caps at 3 hotels, marks lowest active price)
  const matrix = buildHotelCompareMatrix(SAMPLE_HOTELS, { fromDate: '2027-01-10', toDate: '2027-01-12', adults: 2 });
  assert.equal(matrix.count, 3, 'Compare matrix caps at max 3 hotels');
  assert.equal(matrix.canCompare, true);
  assert.deepEqual(
    matrix.rows.map((r) => r.key),
    ['stars_area', 'best_price', 'market', 'validity', 'child_policy', 'highlights']
  );
  const priceRow = matrix.rows.find((r) => r.key === 'best_price');
  assert.equal(priceRow.highlights[0], true, 'Lowest price (2.800.000đ among first 3) must be highlighted');

  // 2. BenchmarkHub CTV hotel cards omit compare toggle & compare bar while preserving Thích button
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const comboReceived = [];
  const hub = createBenchmarkHub(host, {
    loadDetail: async (id) => ({
      id,
      hotelName: SAMPLE_HOTELS.find((h) => h.id === id)?.hotelName || 'KS',
      province: 'Đà Nẵng',
      programs: []
    }),
    onOpenCombo: (payload) => comboReceived.push(payload)
  });
  hub.setData({
    hotels: SAMPLE_HOTELS,
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });
  hub.setStayContext({
    fromDate: '2027-02-10',
    toDate: '2027-02-13',
    rooms: 2,
    adults: 4,
    children: 2,
    infants: 1,
    childAges: [7, 4]
  });

  assert.equal(host.querySelectorAll('[data-tt-compare-toggle]').length, 0, 'CTV hotel cards must NOT render [data-tt-compare-toggle]');
  assert.equal(host.querySelector('.tt-card-compare-btn'), null, 'CTV hotel cards must NOT render .tt-card-compare-btn');
  assert.equal(host.querySelector('[data-tt-compare-bar="1"]'), null, 'CTV hotel list must NOT render .tt-compare-bar');
  assert.equal(host.querySelectorAll('.tt-card-fav').length, 4, 'CTV hotel cards must preserve Thích button');

  // Programmatic HotelCompareModal remains fully functional
  hub.openCompareModal(['h-dom-only', 'h-inb-only']);
  const cmpModal = dom.doc.querySelector('[data-tt-hotel-compare-modal="1"]');
  assert.ok(cmpModal, 'HotelCompareModal must open');
  assert.equal(cmpModal.querySelectorAll('[data-compare-col-hotel]').length, 2);

  // Add a 3rd hotel inside modal picker
  const addSel = cmpModal.querySelector('[data-compare-add-select="1"]');
  assert.ok(addSel);
  addSel.value = 'h-shared-default';
  addSel.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.equal(cmpModal.querySelectorAll('[data-compare-col-hotel]').length, 3);
  assert.equal(cmpModal.querySelector('[data-compare-add-select="1"]'), null, 'Add dropdown hides once 3 hotels selected');

  // Click "Xem chi tiết" on h-dom-only -> closes modal & opens hotel detail in Hub
  cmpModal.querySelector('[data-compare-open-hotel="h-dom-only"]').click();
  assert.equal(dom.doc.querySelector('[data-tt-hotel-compare-modal="1"]'), null, 'Modal closes after Xem chi tiết');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(hub.getState().selectedId, 'h-dom-only');

  // 3. T23-M11.04: Click Tính Combo -> writes tt_combo_handoff_v694 to sessionStorage & passes full stay payload
  const comboBtn = host.querySelector('[data-tt-open-combo="1"]');
  assert.ok(comboBtn, 'Hotel detail must render Tính Combo button');
  comboBtn.click();

  assert.equal(comboReceived.length, 1);
  const stored = readComboHandoffPayload({ win: dom.win });
  assert.ok(stored, `Must store payload in sessionStorage["${COMBO_HANDOFF_STORAGE_KEY}"]`);
  assert.equal(stored.hotelId, 'h-dom-only');
  assert.equal(stored.hotelName, 'Meliá Đà Nẵng Beach Resort');
  assert.equal(stored.fromDate, '2027-02-10');
  assert.equal(stored.toDate, '2027-02-13');
  assert.equal(stored.rooms, 2);
  assert.equal(stored.adults, 4);
  assert.equal(stored.children, 2);
  assert.equal(stored.infants, 1);
  assert.deepEqual(stored.childAges, [7, 4]);
  assert.deepEqual(comboReceived[0].childAges, [7, 4]);

  // Direct openHotelCompareModal API check
  let directPicked = '';
  const directHandle = openHotelCompareModal({
    doc: dom.doc,
    window: dom.win,
    hotels: SAMPLE_HOTELS,
    selectedIds: ['h-dom-only', 'h-shared-explicit'],
    onSelectHotel: (id) => { directPicked = id; }
  });
  assert.equal(directHandle.getMatrix().count, 2);
  dom.doc.querySelector('[data-compare-open-hotel="h-shared-explicit"]').click();
  assert.equal(directPicked, 'h-shared-explicit');
});

test('v6.9.4 [7/7] Hygiene & Zero-KB CTV Isolation: 0 Unicode Emoji, 0 External CDN, 0 static ops/VisualEditor imports across all owned files', () => {
  const ownedFiles = [
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'ServiceCartDrawer.js'],
    ['src', 'utils', 'ServiceCartStore.js'],
    ['src', 'views', 'HotelCompareModal.js']
  ];
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|maxcdn\.bootstrapcdn\.com)/i;
  const forbiddenImportRx = /(?:^|\n)\s*import\s+[^;\n]*['"][^'"]*(?:\/ops\/|VisualEditor\.js)['"]/;

  for (const parts of ownedFiles) {
    const rel = parts.join('/');
    const src = readSrc(...parts);
    assert.equal(emojiRx.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(cdnRx.test(src), false, `${rel} must contain ZERO External CDN URLs`);
    assert.equal(forbiddenImportRx.test(src), false, `${rel} must NOT statically import src/views/ops/* or VisualEditor.js`);
  }
});
