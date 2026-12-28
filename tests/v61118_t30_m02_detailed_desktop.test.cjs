'use strict';

/**
 * v6.11.18 — Thẻ 30 Phần 1 (T30-M02):
 *  - Scoped Desktop CSS (<style data-tt-ops-inline-style="ops-detailed-desktop-t30"> strictly @media (min-width:1025px))
 *  - Clean Flex Topbar (Title | 3 tabs | Mã đơn/Mã báo giá + Tìm mã + Đã có mã, điền sau)
 *  - Zero empty box below Mã đơn / Mã báo giá (existFeedback & quoteBar hidden=true initially, inline & collapsible)
 *  - Compact Khách hàng card: inline Tên đơn hàng, hidden data-field="orderType" synced with 3 tabs,
 *    no standalone Tìm hồ sơ khách (inline CRM search directly in Khách nhận phòng * & CTV/ Đại lý),
 *    4-col Row 1 & 4-col Row 2 with auto Tuổi trẻ em
 *  - Compact Khách sạn card (header + 3-col Row 1 + 6-col Row 2 + compact surcharge 5-col + × + sticky sidebar)
 *  - Unified 'Tạo QR' button after save (allows missing NET when sell receivable > 0, blocks PENDING_PRICE / 0đ)
 *  - Supplier switch clears stale To/CC/vouchers/rooms, formats CC with '; ', guards async race via _supplierSwitchSeq
 *  - Zero Emoji, Zero external CDN
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// 1. Hygiene & Scoped Desktop Style Isolation
// ============================================================================
test('v6.11.18 [T30-M02-01] Hygiene (0 Emoji, 0 CDN) & scoped desktop style tag isolated to @media (min-width:1025px)', withDom(1366, 768, async (win, doc) => {
  for (const rel of [
    'src/views/ops/OpsDetailedOrderView.js',
    'tests/v6823_order_forms.test.cjs',
    'tests/v61118_t30_m02_detailed_desktop.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: { listSuppliers: async () => ({ suppliers: [] }) },
    onToast() {}
  }, { guestRepName: 'Khách A' });

  const styleEl = doc.head.querySelector('style[data-tt-ops-inline-style="ops-detailed-desktop-t30"]');
  assert.ok(styleEl, 'Must inject scoped style[data-tt-ops-inline-style="ops-detailed-desktop-t30"]');
  const css = styleEl.textContent;
  assert.match(css, /@media\s*\(min-width:\s*1025px\)/, 'Desktop compact rules must be scoped inside @media (min-width:1025px)');
  assert.match(css, /\[data-existing-feedback="true"\]\[hidden\]/, 'existFeedback[hidden] must collapse to display:none');
  assert.match(css, /\[data-quote-lookup-box="true"\]\[hidden\]/, 'quoteBar[hidden] must collapse to display:none');
  assert.match(css, /\.ops-do-topbar\s+\.ops-eyebrow,\s*\.ops-do-topbar\s+\.ops-do-quick-btn\{display:none!important\}/);

  handle.destroy();
}));

// ============================================================================
// 2. Clean Flex Topbar & Zero Empty Box under Mã đơn / Mã báo giá
// ============================================================================
test('v6.11.18 [T30-M02-02] Clean Flex Topbar & 0 empty box below Mã đơn / Mã báo giá (opens inline & collapses back to 0px)', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      getOrder: async (code) => (code === 'TIMESBK0555'
        ? { order: { orderCode: 'TIMESBK0555', guestRepName: 'Nguyễn Văn A', orderName: 'Shilla 3N2Đ' } }
        : { order: null }),
      listOrders: async () => ({ orders: [] })
    },
    onToast() {}
  }, {});

  const topbar = host.querySelector('header.ops-do-topbar[data-topbar="true"]');
  assert.ok(topbar, 'Clean Flex Topbar header must exist');
  assert.equal(topbar.querySelector('.ops-do-title').textContent.trim(), 'Tạo đơn chi tiết');
  const tabs = Array.from(topbar.querySelectorAll('[data-order-type-tab]'));
  assert.deepEqual(tabs.map((t) => t.textContent.trim()), ['Booking', 'Dịch vụ lẻ', 'Tour']);

  const codeSec = topbar.querySelector('section[data-section="internal-code"]');
  assert.ok(codeSec, 'internal-code section must reside inside Clean Flex Topbar');
  const existFeedback = codeSec.querySelector('[data-existing-feedback="true"]');
  const quoteBar = codeSec.querySelector('[data-quote-lookup-box="true"]');
  const savedBox = codeSec.querySelector('[data-saved-success="true"]');

  // Initially ALL feedback / quote / saved slots MUST be hidden (0 empty box!)
  assert.equal(existFeedback.hidden, true, 'existFeedback must be hidden before lookup');
  assert.equal(quoteBar.hidden, true, 'quoteBar must be hidden when no quote loaded');
  assert.equal(savedBox.hidden, true, 'savedBox must be hidden before save');

  // Lookup non-existent code -> opens inline feedback; click close -> collapses back to hidden=true
  const codeInp = codeSec.querySelector('[data-field="existingOrderLookup"]');
  const lookupBtn = codeSec.querySelector('[data-action="lookup-unified-code"]');
  codeInp.value = 'TIMESBK9999';
  codeInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  lookupBtn.click();
  await waitFor(() => existFeedback.hidden === false, { label: 'not-found feedback opens inline' });
  assert.match(existFeedback.textContent, /Không tìm thấy/);
  existFeedback.querySelector('[data-action="close-existing-feedback"]').click();
  assert.equal(existFeedback.hidden, true, 'Closing feedback collapses back to hidden=true (0px)');

  // Lookup existing code -> links inline; click Bỏ chọn -> collapses back to hidden=true
  codeInp.value = 'TIMESBK0555';
  codeInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  lookupBtn.click();
  await waitFor(() => existFeedback.hidden === false && existFeedback.textContent.includes('TIMESBK0555'), { label: 'linked order feedback opens inline' });
  existFeedback.querySelector('[data-action="close-existing-feedback"]').click();
  assert.equal(existFeedback.hidden, true, 'Clearing linked order collapses back to hidden=true (0px)');

  handle.destroy();
}));

// ============================================================================
// 3. Compact Khách hàng Card: Inline Tên đơn hàng, Hidden orderType, Inline CRM Search, 2x4 Grid
// ============================================================================
test('v6.11.18 [T30-M02-03] Khách hàng card: inline Tên đơn hàng, hidden orderType synced with 3 tabs, no standalone Tìm hồ sơ khách, inline CRM search for Retail & CTV/Agency', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const searchCalls = [];
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      searchCustomers: async (q, opts) => {
        searchCalls.push({ q, opts });
        if (opts?.customerType === 'CTV' || opts?.customerType === 'AGENCY') {
          return {
            customers: [{
              customerId: 'crm_ctv_1',
              customerType: 'CTV',
              ctvName: 'An Travel',
              profileCode: 'C0012',
              phone: '0901112222'
            }]
          };
        }
        return {
          customers: [{
            customerId: 'crm_ret_1',
            customerType: 'RETAIL',
            defaultGuestRepName: 'Nguyễn Văn A',
            phone: '0988776655'
          }]
        };
      }
    },
    onToast() {}
  }, { guestAdults: 2, guestChildren: 0, guestInfants: 0 });

  const guestCard = host.querySelector('section[data-section="guest-info"]');
  assert.ok(guestCard);

  // 1. Tên đơn hàng inline inside guest summary row next to Khách hàng
  const summaryRow = guestCard.querySelector('.ops-do-guest-summary-row');
  assert.ok(summaryRow.querySelector('[data-order-name-inline="true"] [data-field="orderName"]'), 'Tên đơn hàng must sit inline in Khách hàng header row');
  assert.ok(summaryRow.querySelector('[data-action="quick-create-customer"]'), '+ Tạo khách mới button in header');

  // 2. No duplicate visible Loại đơn select; hidden input synced with 3 tabs
  assert.equal(host.querySelector('select[data-field="orderType"]'), null, 'Duplicate visible Loại đơn select must be removed');
  const hiddenOrderType = host.querySelector('input[type="hidden"][data-field="orderType"]');
  assert.ok(hiddenOrderType, 'Hidden input[data-field="orderType"] must exist');
  assert.equal(hiddenOrderType.value, 'BOOKING');
  host.querySelector('[data-order-type-tab="RETAIL_SERVICE"]').click();
  assert.equal(hiddenOrderType.value, 'RETAIL_SERVICE');
  host.querySelector('[data-order-type-tab="TOUR_GROUP"]').click();
  assert.equal(hiddenOrderType.value, 'TOUR_GROUP');

  // 3. Standalone Tìm hồ sơ khách completely removed
  assert.equal(host.textContent.includes('Tìm hồ sơ khách'), false, 'Standalone Tìm hồ sơ khách row must be completely removed');

  // 4. Row 1 exact 4-column order: Loại khách | CTV/ Đại lý | Khách nhận phòng * | Điện thoại
  const row1 = guestCard.querySelector('[data-guest-row-1="true"]');
  const row1Fields = Array.from(row1.children).map((el) => el.querySelector('[data-field]')?.getAttribute('data-field'));
  assert.deepEqual(row1Fields, ['customerType', 'ctvName', 'guestRepName', 'guestPhone']);

  // 5. Inline CRM search for Khách lẻ directly on Khách nhận phòng *
  const guestInp = guestCard.querySelector('[data-field="guestRepName"]');
  guestInp.value = 'Nguyễn';
  guestInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  const retailOpt = await waitFor(
    () => guestCard.querySelector('[data-guest-crm-dropdown="true"] .ops-combo-item'),
    { label: 'retail CRM dropdown option' }
  );
  retailOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(guestInp.value, 'Nguyễn Văn A');
  assert.equal(guestCard.querySelector('[data-field="guestPhone"]').value, '0988776655');

  // 6. Switch to CTV -> search directly in CTV/ Đại lý while keeping Khách nhận phòng * separate!
  const custTypeSel = guestCard.querySelector('[data-field="customerType"]');
  custTypeSel.value = 'CTV';
  custTypeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const ctvInp = guestCard.querySelector('[data-field="ctvName"]');
  ctvInp.value = 'An Tr';
  ctvInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  const ctvOpt = await waitFor(
    () => ctvInp.parentElement.querySelector('.ops-combo-dropdown .ops-combo-item'),
    { label: 'CTV CRM dropdown option' }
  );
  ctvOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(ctvInp.value, 'An Travel (C0012)');
  assert.equal(guestInp.value, 'Nguyễn Văn A', 'Selecting CTV must keep Khách nhận phòng * separate');
  assert.ok(searchCalls.length >= 2, 'CRM search must trigger inline for both Retail and CTV/Agency');

  // 7. Row 2: single TE=1 triggers .is-single-age-slot (4-col row matching IMG_05)
  const paxRow = guestCard.querySelector('[data-guest-pax-row="true"]');
  assert.equal(paxRow.classList.contains('is-single-age-slot'), false);
  const teInp = guestCard.querySelector('[data-field="guestChildren"]');
  teInp.value = '1';
  teInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(paxRow.classList.contains('is-single-age-slot'), true);
  assert.equal(guestCard.querySelectorAll('[data-guest-child-age-slot]').length, 1);

  handle.destroy();
}));

// ============================================================================
// 4. Compact Khách sạn Card (IMG_05) & Sticky Right Sidebar
// ============================================================================
test('v6.11.18 [T30-M02-04] Khách sạn card compact 1-screen structure (header + 3-col Row 1 + 6-col Row 2 + surcharge 5-col + sticky sidebar)', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: { listSuppliers: async () => ({ suppliers: [] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS001',
      supplierName: 'Shilla Monogram Đà Nẵng',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      adults: 2,
      children: 1,
      infants: 0,
      roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 2, bedType: 'Twin', unitSell: 3700000, unitNet: 3500000 }],
      surcharges: [{ label: 'Trẻ em', qty: 1, nights: 2, unitSell: 500000, unitNet: 500000 }],
      expanded: true
    }]
  });

  const svcCard = host.querySelector('[data-service-index="0"]');
  assert.ok(svcCard);
  assert.equal(svcCard.querySelector('[data-service-nights-pill="true"]').textContent.trim(), '2 đêm');
  assert.equal(svcCard.querySelector('[data-service-pax-summary="true"]').textContent.trim(), '2 NL · 1 TE · 0 EB');
  assert.ok(svcCard.querySelector('[data-action="toggle-service-pax"]'));
  assert.ok(svcCard.querySelector('[data-action="toggle-service-email"]'));
  assert.ok(svcCard.querySelector('[data-action="service-more-menu"]'));

  // Toggle Điều chỉnh opens pax override class cleanly
  assert.equal(svcCard.classList.contains('is-pax-override-open'), false);
  svcCard.querySelector('[data-action="toggle-service-pax"]').click();
  assert.equal(host.querySelector('[data-service-index="0"]').classList.contains('is-pax-override-open'), true);

  // Single bed row carries .is-hotel-row.is-single-bed-row for 6-col desktop grid
  const rmRow = host.querySelector('[data-room-line-index="0"]');
  assert.equal(rmRow.classList.contains('is-hotel-row'), true);
  assert.equal(rmRow.classList.contains('is-single-bed-row'), true);
  assert.equal(host.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '2 phòng × 2 đêm');
  assert.equal(host.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '14.800.000đ');
  assert.equal(host.querySelector('[data-surcharge-total-val="true"]').textContent.trim(), '1.000.000đ');

  // Sticky sidebar totals match IMG_05 numbers exactly: 14.8M + 1.0M = 15.8M, NET 15.0M, Profit 800.000đ
  assert.equal(host.querySelector('[data-summary-row="room-service-total"] .ops-do-sum-val').textContent.trim(), '14.800.000đ');
  assert.equal(host.querySelector('[data-summary-row="surcharge-total"] .ops-do-sum-val').textContent.trim(), '1.000.000đ');
  assert.equal(host.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '15.800.000đ');
  assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '15.000.000đ');
  assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '800.000đ');

  handle.destroy();
}));

// ============================================================================
// 5. 'Tạo QR' Button Sync & Guard (allows missing NET, blocks missing sell price / 0đ)
// ============================================================================
test('v6.11.18 [T30-M02-05] Saved order renders unified "Tạo QR" button; missing NET is ALLOWED while missing sell price / 0đ is BLOCKED', withDom(1366, 768, async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // Pure guard assertions
  assert.equal(mod.canOpenDetailedOrderQrUi({ orderCode: 'TIMESBK01', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000, totalPayable: 0 }).allowed, true, 'Missing NET must NOT block QR');
  assert.equal(mod.canOpenDetailedOrderQrUi({ orderCode: 'TIMESBK01', pricingStatus: 'PENDING_PRICE', totalReceivable: 5000000, remainingReceivable: 5000000 }).allowed, false, 'PENDING_PRICE must block QR');
  assert.equal(mod.canOpenDetailedOrderQrUi({ orderCode: 'TIMESBK01', totalReceivable: 0, remainingReceivable: 0 }).allowed, false, '0đ total must block QR');
  assert.equal(mod.canOpenDetailedOrderQrUi({ orderCode: 'TIMESBK01', totalReceivable: 5000000, actualReceived: 5000000, remainingReceivable: 0 }).allowed, false, 'Fully paid must block QR');

  // E2E A: Order with valid sell price & NO NET -> savedBox shows enabled 'Tạo QR' button
  const hostOk = doc.createElement('div');
  doc.body.appendChild(hostOk);
  const hOk = mod.renderOpsDetailedOrderView(hostOk, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      createDetailedOrder: async () => ({
        ok: true,
        orderCode: 'TIMESBK7701',
        order: { orderCode: 'TIMESBK7701', createdDateVn: '2026-12-28' },
        items: [{ itemId: 'TIMESBK7701_i1' }]
      })
    },
    onToast() {}
  }, {
    guestRepName: 'Khách Thiếu NET',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS001',
      supplierName: 'Shilla Monogram',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Superior', qty: 1, unitSell: 3700000, unitNet: null }],
      expanded: true
    }]
  });

  hostOk.querySelector('[data-action="save-order"]').click();
  const qrBtn = await waitFor(() => hostOk.querySelector('[data-action="open-detailed-order-qr"]'), { label: 'Tạo QR button after save' });
  assert.equal(qrBtn.textContent.trim(), 'Tạo QR', 'Button label must be unified "Tạo QR"');
  assert.equal(qrBtn.classList.contains('ops-btn-primary'), true);
  assert.equal(qrBtn.disabled, false, 'Missing NET must NOT disable Tạo QR button');
  hOk.destroy();

  // E2E B: Order with missing sell price (0đ) -> 'Tạo QR' button is disabled with blocked reason
  const hostNoPrice = doc.createElement('div');
  doc.body.appendChild(hostNoPrice);
  const hNoPrice = mod.renderOpsDetailedOrderView(hostNoPrice, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      createDetailedOrder: async () => ({
        ok: true,
        orderCode: 'TIMESBK7702',
        order: { orderCode: 'TIMESBK7702', createdDateVn: '2026-12-28' },
        items: [{ itemId: 'TIMESBK7702_i1' }]
      })
    },
    onToast() {}
  }, {
    guestRepName: 'Khách Thiếu Giá Bán',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS001',
      supplierName: 'Shilla Monogram',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Superior', qty: 1, unitSell: null, unitNet: 3000000 }],
      expanded: true
    }]
  });

  hostNoPrice.querySelector('[data-action="save-order"]').click();
  const qrBtnBlocked = await waitFor(() => hostNoPrice.querySelector('[data-action="open-detailed-order-qr"]'), { label: 'blocked Tạo QR button' });
  assert.equal(qrBtnBlocked.textContent.trim(), 'Tạo QR');
  assert.equal(qrBtnBlocked.disabled, true, 'Missing sell price must disable Tạo QR button');
  assert.ok(hostNoPrice.querySelector('[data-detailed-qr-blocked-reason="true"]'));
  hNoPrice.destroy();
}));

// ============================================================================
// 6. Supplier Switch: Clean Wipe of To/CC/Voucher, CC '; ' Format & _supplierSwitchSeq Race Guard
// ============================================================================
test('v6.11.18 [T30-M02-06] Supplier switch wipes stale To/CC/vouchers, formats CC with "; ", and discards stale async responses via _supplierSwitchSeq', withDom(1366, 768, async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // Pure helper checks
  assert.equal(
    mod.normalizeDetailedSupplierCcSemicolon(['Sales1@Hotel.vn', 'rsvn@hotel.vn', 'sales2@hotel.vn', 'sales1@hotel.vn'], 'rsvn@hotel.vn'),
    'sales1@hotel.vn; sales2@hotel.vn'
  );
  const cleanPatch = mod.buildCleanDetailedSupplierSwitchPatch({
    supplierCode: 'KS002',
    name: 'Hotel B',
    bookingEmail: 'to@hotelb.vn',
    bookingCcEmails: ['cc1@hotelb.vn', 'cc2@hotelb.vn'],
    emailVerified: true
  });
  assert.equal(cleanPatch.bookingEmail, 'to@hotelb.vn');
  assert.equal(cleanPatch.bookingCcText, 'cc1@hotelb.vn; cc2@hotelb.vn');
  assert.deepEqual(cleanPatch.selectedVouchers, []);
  assert.deepEqual(cleanPatch.availableVouchers, []);

  // E2E async race: Switch to Supplier A (slow 120ms) -> immediately switch to Supplier B (fast 15ms)
  const supA = {
    supplierCode: 'KSA',
    name: 'Alpha Resort',
    serviceType: 'hotel',
    bookingEmail: 'to@alpha.vn',
    bookingCcEmails: ['ccA@alpha.vn'],
    emailVerified: true
  };
  const supB = {
    supplierCode: 'KSB',
    name: 'Beta Resort',
    serviceType: 'hotel',
    bookingEmail: 'to@beta.vn',
    bookingCcEmails: ['cc1@beta.vn', 'cc2@beta.vn'],
    emailVerified: true
  };

  let resolveSlowVoucherA = null;
  let resolveSlowRoomsA = null;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = mod.renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
    state: { suppliersCache: [supA, supB] },
    client: {
      listSuppliers: async () => ({ suppliers: [supA, supB] }),
      listSupplierVouchers: async ({ supplierCode }) => {
        if (supplierCode === 'KSA') {
          return new Promise((resolve) => {
            resolveSlowVoucherA = () => resolve({
              ok: true,
              vouchers: [{ voucherKey: 'V_A1', voucherCode: 'ALPHA_OLD', supplierCode: 'KSA', status: 'AVAILABLE' }]
            });
          });
        }
        return {
          ok: true,
          vouchers: [{ voucherKey: 'V_B1', voucherCode: 'BETA_NEW', supplierCode: 'KSB', status: 'AVAILABLE' }]
        };
      }
    },
    getHotelRoomTypes: async (sup) => {
      if (sup?.supplierCode === 'KSA') {
        return new Promise((resolve) => {
          resolveSlowRoomsA = () => resolve({ options: ['Alpha Room Old'], hasCatalogRooms: true, matchedHotelId: 'hA', loadError: false });
        });
      }
      return { options: ['Beta Room New'], hasCatalogRooms: true, matchedHotelId: 'hB', loadError: false };
    },
    onToast() {}
  }, {
    guestRepName: 'Khách Race',
    items: [{
      serviceType: 'hotel',
      supplierCode: '',
      supplierName: '',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: '', qty: 1 }],
      expanded: true
    }]
  });

  // Bypass window.confirm during switch
  const prevConfirm = win.confirm;
  win.confirm = () => true;
  try {
    const pickSupplier = async (query, expectedName) => {
      const pickerInp = host.querySelector('.ops-sup-picker input');
      pickerInp.value = query;
      pickerInp.dispatchEvent(new win.Event('input', { bubbles: true }));
      const opt = await waitFor(
        () => Array.from(host.querySelectorAll('.ops-sup-picker-menu button')).find((b) => b.textContent.includes(expectedName)),
        { label: `supplier option ${expectedName}` }
      );
      opt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    };

    // 1. Pick Alpha Resort (slow async requests in flight)
    await pickSupplier('Alpha', 'Alpha Resort');
    await waitFor(() => typeof resolveSlowVoucherA === 'function' && typeof resolveSlowRoomsA === 'function', { label: 'slow Alpha requests in flight' });

    // 2. Immediately switch to Beta Resort before Alpha resolves
    await pickSupplier('Beta', 'Beta Resort');
    await waitFor(() => host.querySelector('[data-action="toggle-voucher-picker"]'), { label: 'Beta voucher button loaded' });

    // 3. Now let stale Alpha responses arrive late — MUST be completely ignored!
    resolveSlowVoucherA();
    resolveSlowRoomsA();
    await tick(60);

    // Verify To & CC belong ONLY to Beta and CC uses '; '
    host.querySelector('[data-action="toggle-service-email"]').click();
    assert.equal(host.querySelector('[data-field="bookingEmail"]').value, 'to@beta.vn');
    assert.equal(host.querySelector('[data-field="bookingCcText"]').value, 'cc1@beta.vn; cc2@beta.vn');

    // Verify vouchers belong ONLY to Beta (0 ALPHA_OLD leakage!)
    host.querySelector('[data-action="toggle-voucher-picker"]').click();
    const vPanel = host.querySelector('[data-voucher-picker-panel="true"]');
    assert.ok(vPanel.querySelector('[data-voucher-code="BETA_NEW"]'), 'Beta voucher present');
    assert.equal(vPanel.querySelector('[data-voucher-code="ALPHA_OLD"]'), null, 'Stale Alpha voucher must be discarded');

    // Verify room options belong ONLY to Beta (0 Alpha Room Old leakage!)
    const roomInp = host.querySelector('[data-field="roomTypeSelect"]');
    roomInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    const roomOptsText = Array.from(host.querySelectorAll('.ops-combo-dropdown .ops-combo-item')).map((el) => el.textContent);
    assert.deepEqual(roomOptsText, ['Beta Room New']);
  } finally {
    win.confirm = prevConfirm;
    handle.destroy();
  }
}));
