'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280) {
  const win = new Window({ url, width, height: 900 });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame'];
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
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  for (const dlg of win.document.querySelectorAll('dialog')) {
    if (typeof dlg.showModal !== 'function') dlg.showModal = function () { this.open = true; this.setAttribute('open', ''); };
    if (typeof dlg.close !== 'function') dlg.close = function () { this.open = false; this.removeAttribute('open'); };
  }
  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, cleanup };
}

test('v6.8.24 Mục #20 [1/7]: TicketCatalogNormalizer blocks 30.000.031đ & 31.114đ, classifies QR/height/hours into conditions[], enforces explicit-free vs CONFIRM_SALES & requiresUseDate', async () => {
  const {
    isAnomalousTicketPrice,
    isTicketConditionOrNoteText,
    normalizeTicketsCatalogV68,
    computeTicketCartSummary
  } = await import(__pUrl('src', 'utils', 'TicketCatalogNormalizer.js'));

  assert.equal(isAnomalousTicketPrice(30000031), true);
  assert.equal(isAnomalousTicketPrice(31114), true);
  assert.equal(isAnomalousTicketPrice(5012026), true);
  assert.equal(isAnomalousTicketPrice(850000), false);
  assert.equal(isAnomalousTicketPrice(526000), false);

  assert.equal(isTicketConditionOrNoteText('Quy định chiều cao: < 1m miễn phí, 1m - 1m4 trẻ em, >= 1m4 người lớn'), true);
  assert.equal(isTicketConditionOrNoteText('Giờ mở cửa: 08:00 - 17:30 hàng ngày'), true);
  assert.equal(isTicketConditionOrNoteText('Mã QR gửi qua Zalo sau khi xác nhận thanh toán'), true);
  assert.equal(isTicketConditionOrNoteText('Vé cáp treo khứ hồi Người lớn (>= 1m4)'), false);

  const raw = [
    {
      id: 'tk-bana-v2',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      prices: [
        { label: 'Quy định chiều cao: < 1m miễn phí, 1m - 1m4 trẻ em', agencyPrice: '31.114đ', retailPrice: '30.000.031đ' },
        { label: 'Giờ mở cửa: 08:00 - 17:00 hàng ngày', agencyPrice: 31114, retailPrice: 0 },
        { label: 'Vé cáp treo Người lớn (Cuối tuần T7-CN)', agencyPrice: 850000, retailPrice: 950000 },
        { label: 'Trẻ em < 1m (Miễn phí)', agencyPrice: '0đ', retailPrice: '0đ', isFree: true },
        { label: 'Combo Buffet tối VIP', agencyPrice: '', retailPrice: 1200000, priceStatus: 'CONFIRM_SALES' },
        { label: 'Dòng lỗi ghép số', agencyPrice: 30000031, retailPrice: 31114 }
      ]
    }
  ];

  const norm1 = normalizeTicketsCatalogV68(raw);
  const norm2 = normalizeTicketsCatalogV68(norm1);
  assert.deepEqual(norm2, norm1, 'normalizeTicketsCatalogV68 must remain strictly idempotent');
  assert.equal(norm1.length, 1);

  const bana = norm1[0];
  assert.equal(bana.requiresUseDate, true, 'Weekend/weekday ticket must set requiresUseDate=true');
  assert.equal(bana.prices.length, 3, 'Only 3 real ticket rows should remain (QR/height/hours/corrupt rows excluded)');
  assert.ok(bana.conditions.some((c) => /Quy định chiều cao/i.test(c)), 'Height rule must move to conditions[]');
  assert.ok(bana.conditions.some((c) => /Giờ mở cửa/i.test(c)), 'Opening hours must move to conditions[]');
  assert.equal(bana.prices.some((p) => p.agencyPrice === 30000031 || p.agencyPrice === 31114), false);

  const adult = bana.prices.find((p) => /Người lớn/.test(p.label));
  assert.equal(adult.ctvPrice, 850000);
  assert.equal(adult.publicPrice, 950000);
  assert.equal(adult.priceStatus, 'CONFIRMED');
  assert.equal(adult.requiresUseDate, true);

  const freeRow = bana.prices.find((p) => /Miễn phí/.test(p.label));
  assert.equal(freeRow.ctvPrice, 0);
  assert.equal(freeRow.priceStatus, 'FREE');

  const unpriced = bana.prices.find((p) => /Buffet tối VIP/.test(p.label));
  assert.equal(unpriced.ctvPrice, null);
  assert.equal(unpriced.publicPrice, 1200000);
  assert.equal(unpriced.priceStatus, 'CONFIRM_SALES');

  // Cart summary: requires useDate when missing -> confirmedTotal is null
  const missingDateSum = computeTicketCartSummary([
    { ...adult, qty: 2, useDate: '' },
    { ...unpriced, qty: 1, useDate: '' }
  ]);
  assert.equal(missingDateSum.missingUseDate, true);
  assert.equal(missingDateSum.confirmedTotal, null);

  // Cart summary with useDate: NEVER adds publicPrice (1.200.000) or 0đ for unpriced, shows 'Tạm tính phần đã có giá'
  const mixedSum = computeTicketCartSummary([
    { ...adult, qty: 2, useDate: '2026-12-26' },
    { ...unpriced, qty: 1, useDate: '2026-12-26' }
  ], { markup: 20000 });
  assert.equal(mixedSum.missingUseDate, false);
  assert.equal(mixedSum.confirmedTotal, (850000 + 20000) * 2);
  assert.equal(mixedSum.hasPriced, true);
  assert.equal(mixedSum.hasUnpriced, true);
  assert.equal(mixedSum.summaryLabel, 'Tạm tính phần đã có giá');
});

test('v6.8.24 Mục #20 [2/7]: BenchmarkHub Tickets V2 renders immediately without "Xem bảng giá", preserves cart across filters, enforces useDate, preview Sửa vé + Ghi chú + inFlight lock (no TIMESBK)', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  let releaseSubmit;
  const submitted = [];
  const hub = createBenchmarkHub(host, {
    onSubmitTicketInquiry: async (payload) => {
      submitted.push(payload);
      await new Promise((r) => { releaseSubmit = r; });
    }
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false, heroSlides: [], hotelMedia: {} },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [
        {
          id: 'tk-bana',
          title: 'Sun World Bà Nà Hills',
          destination: 'Đà Nẵng',
          active: true,
          prices: [
            { label: 'Cáp treo Người lớn (Cuối tuần)', agencyPrice: 850000, retailPrice: 950000 },
            { label: 'Combo VIP', agencyPrice: '', retailPrice: 1200000, priceStatus: 'CONFIRM_SALES' }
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
      ],
      incentives: { pushBonuses: [], milestone: { tiers: [] } }
    }
  });
  hub.setTab('tickets');

  // No intermediate 'Xem bảng giá' button! Ticket rows render directly
  assert.equal(host.textContent.includes('Xem bảng giá vé 1:1'), false);
  assert.ok(host.querySelector('[data-tt-tickets-v2="1"]'));
  assert.ok(host.querySelectorAll('[data-tt-tkv2-row]').length >= 2);

  // Add 1 adult ticket & 1 unpriced VIP ticket on Bà Nà
  const addBtns = host.querySelectorAll('[data-tt-tkv2-add]');
  addBtns[0].click();
  addBtns[1].click();

  // Switch destination filter to Sa Pa -> cart MUST be preserved!
  const sapaPill = host.querySelector('[data-ticket-dest="Sa Pa"]');
  sapaPill.click();
  assert.match(host.querySelector('[data-tt-tkv2-cart-bar]').textContent, /Đã chọn 2 vé/);
  assert.match(host.querySelector('[data-tt-tkv2-cart-bar]').textContent, /Chọn ngày sử dụng/);

  // Switch back to Sun World (v6.10.6 T25-M02: 4 canonical chips Tất cả / Sa Pa / Sun World / VinWonders) and set useDate
  const backPill = host.querySelector('[data-ticket-dest="Sun World"]') || host.querySelector('[data-ticket-dest="all"]');
  assert.ok(backPill, 'Must find Sun World or Tất cả chip');
  backPill.click();
  const dateIn = host.querySelector('[data-tt-tkv2-use-date="tk-bana"]');
  assert.ok(dateIn, 'requiresUseDate ticket must render useDate input');
  dateIn.value = '2026-12-26';
  dateIn.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  assert.match(host.querySelector('[data-tt-tkv2-cart-bar]').textContent, /Tạm tính phần đã có giá/);
  assert.match(host.querySelector('[data-tt-tkv2-cart-bar]').textContent, /850\.000đ/);

  // Open Preview Hỏi Sales
  host.querySelector('[data-tt-tkv2-open-preview="1"]').click();
  const preview = host.querySelector('[data-tt-tkv2-preview="1"]');
  assert.ok(preview, 'Preview Hỏi Sales must render');
  assert.ok(preview.querySelector('[data-tt-tkv2-edit="1"]'), 'Must have Sửa vé button');

  // Expand collapsible '+ Ghi chú cho vé'
  const toggleBtn = preview.querySelector('[data-tt-tkv2-note-toggle]');
  const noteInput = preview.querySelector('[data-tt-tkv2-note-input]');
  assert.equal(noteInput.hidden, true);
  toggleBtn.click();
  assert.equal(noteInput.hidden, false);
  noteInput.value = 'Xuất QR trước 8h sáng';
  noteInput.dispatchEvent(new dom.win.Event('input', { bubbles: true }));

  // Submit twice rapidly -> opens SharedBookingRequestModal (#9.1); clicking Web submit twice locks inFlight and forbids TIMESBK
  const submitBtn = preview.querySelector('[data-tt-tkv2-submit="1"]');
  submitBtn.click();
  submitBtn.click();
  const sbmWebBtn = dom.doc.querySelector('[data-tt-sbm="btn-web"]');
  if (sbmWebBtn) {
    sbmWebBtn.click();
    sbmWebBtn.click();
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(submitted.length, 1, 'inFlight lock must prevent duplicate submit');
  assert.equal(submitted[0].productKind, 'ticket');
  assert.equal(submitted[0].noTimesBk, true);
  assert.equal(submitted[0].createBookingCode, false);
  assert.equal(submitted[0].message.includes('TIMESBK'), false);
  assert.match(submitted[0].message, /Xuất QR trước 8h sáng/);
  releaseSubmit();
});

test('v6.8.24 Mục #23 [3/7]: AllotmentEngine buildAllotmentCardsV2 separates funds per hotel/occasion, counts stay nights only, enforces >3 nights expand & strict CTV vs Staff RBAC', async () => {
  const { buildAllotmentCardsV2, extractAllotmentOccasions } = await import(__pUrl('src', 'AllotmentEngine.js'));

  const sampleFunds = [
    {
      fundId: 'f-mnn-weekday',
      hotelId: 'mnn',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Deluxe Ocean',
      occasionType: 'weekday',
      occasionLabel: 'Ngày thường',
      checkIn: '2026-12-20',
      checkOut: '2026-12-25',
      ctvVisible: true,
      ctvNote: '',
      internalNote: 'Ghi chú nội bộ: ưu tiên khách đoàn',
      totalQuota: 20,
      sold: 10,
      held: 2,
      releaseDate: '2026-12-18',
      netPrice: 2800000,
      nights: [
        { date: '2026-12-20', roomType: 'Deluxe Ocean', available: 8, status: 'AVAILABLE', ctvPriceVnd: 3500000, totalQuota: 20, sold: 10, held: 2, netPrice: 2800000, releaseDate: '2026-12-18' },
        { date: '2026-12-21', roomType: 'Deluxe Ocean', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 3500000 },
        { date: '2026-12-22', roomType: 'Deluxe Ocean', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: null },
        { date: '2026-12-23', roomType: 'Deluxe Ocean', available: 5, status: 'AVAILABLE', ctvPriceVnd: 3500000 },
        { date: '2026-12-24', roomType: 'Deluxe Ocean', available: 4, status: 'AVAILABLE', ctvPriceVnd: 3500000 },
        { date: '2026-12-25', roomType: 'Deluxe Ocean', available: 4, status: 'AVAILABLE', ctvPriceVnd: 3500000 } // checkOut date -> MUST be excluded!
      ]
    },
    {
      fundId: 'f-mnn-tet',
      hotelId: 'mnn',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Deluxe Ocean',
      occasionType: 'holiday',
      occasionLabel: 'Tết Dương lịch',
      ctvVisible: true,
      ctvNote: 'Áp dụng từ 2 đêm liên tiếp',
      internalNote: 'Nội bộ Tết',
      nights: [
        { date: '2026-12-31', roomType: 'Deluxe Ocean', available: 3, status: 'AVAILABLE', ctvPriceVnd: 4900000 },
        { date: '2027-01-01', roomType: 'Deluxe Ocean', available: 2, status: 'AVAILABLE', ctvPriceVnd: 4900000 }
      ]
    },
    {
      fundId: 'f-mnn-unlabeled',
      hotelId: 'mnn',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Suite Ocean',
      occasionLabel: '',
      ctvVisible: true,
      nights: [
        { date: '2027-02-10', roomType: 'Suite Ocean', available: 2, status: 'AVAILABLE', ctvPriceVnd: 5100000 }
      ]
    },
    {
      fundId: 'f-hidden-draft',
      hotelId: 'shilla',
      hotelName: 'Shilla Monogram',
      ctvVisible: false,
      internalNote: 'Chưa mở bán CTV',
      nights: [{ date: '2026-12-22', roomType: 'Superior', available: 6, status: 'AVAILABLE', ctvPriceVnd: 3100000 }]
    }
  ];

  // Occasion filter options include 'Tất cả', 'Ngày thường', source 'Tết Dương lịch', and 'Khác' for missing occasionLabel
  const occOpts = extractAllotmentOccasions(sampleFunds, { isStaff: false });
  assert.deepEqual(occOpts.map((o) => o.label), ['Tất cả', 'Ngày thường', 'Tết Dương lịch', 'Khác']);

  // CTV view: default 'all' keeps Marriott funds as SEPARATE cards by (hotelId+fundId), hides unpublished draft
  const ctvCards = buildAllotmentCardsV2(sampleFunds, { isStaff: false, filterOccasion: 'all' });
  assert.equal(ctvCards.length, 3, 'Same hotel with 3 distinct fundIds must stay as 3 separate cards');

  const unlabeled = ctvCards.find((c) => c.fundId === 'f-mnn-unlabeled');
  assert.equal(unlabeled.occasionLabel, 'Khác', 'Missing occasionLabel must map to Khác (NEVER default to Ngày thường)');
  assert.equal(unlabeled.occasionType, 'other');

  const wk = ctvCards.find((c) => c.fundId === 'f-mnn-weekday');
  assert.equal(wk.occasionLabel, 'Ngày thường');
  assert.equal(wk.nights.length, 5, 'checkOut date (2026-12-25) must NOT be counted as a stay night');
  assert.equal(wk.visibleNights.length, 3);
  assert.equal(wk.hiddenNightsCount, 2);
  assert.equal(wk.showCtvNote, false, 'Blank ctvNote must have showCtvNote=false');

  // Night statuses for CTV
  assert.equal(wk.nights[0].statusLabel, 'Còn 8 phòng');
  assert.equal(wk.nights[1].statusLabel, 'Hết quỹ Times');
  assert.equal(wk.nights[2].statusLabel, 'Cần Sales kiểm');

  // ZERO leak of internal fields in CTV card & nights
  for (const forbidden of ['totalQuota', 'sold', 'held', 'releaseDate', 'internalNote', 'netPrice']) {
    assert.equal(forbidden in wk, false, `CTV card must NOT expose ${forbidden}`);
    assert.equal(forbidden in wk.nights[0], false, `CTV night must NOT expose ${forbidden}`);
  }

  const tet = ctvCards.find((c) => c.fundId === 'f-mnn-tet');
  assert.equal(tet.visibleNights.length, 2);
  assert.equal(tet.hiddenNightsCount, 0, '1-3 nights must show all with hiddenNightsCount=0');
  assert.equal(tet.showCtvNote, true);
  assert.equal(tet.ctvNote, 'Áp dụng từ 2 đêm liên tiếp');

  // Staff view sees unpublished fund + full operational metrics + internalNote
  const staffCards = buildAllotmentCardsV2(sampleFunds, { isStaff: true, filterOccasion: 'all' });
  assert.equal(staffCards.length, 4);
  const staffWk = staffCards.find((c) => c.fundId === 'f-mnn-weekday');
  assert.equal(staffWk.totalQuota, 20);
  assert.equal(staffWk.sold, 10);
  assert.equal(staffWk.held, 2);
  assert.equal(staffWk.netPrice, 2800000);
  assert.equal(staffWk.internalNote, 'Ghi chú nội bộ: ưu tiên khách đoàn');
});

test('v6.8.24 Mục #23 [4/7]: BenchmarkHub Allotment V2 hides "Xem quỹ" for CTV, toggles "Xem thêm X đêm" -> "Thu gọn", hides blank ctvNote, and exposes Staff dual notes calling saveAllotmentNotes', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 390);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const sampleFunds = [
    {
      fundId: 'f-ctv-5n',
      hotelId: 'mnn',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Deluxe Ocean',
      occasionType: 'weekday',
      occasionLabel: 'Ngày thường',
      ctvVisible: true,
      ctvNote: '',
      internalNote: 'Nội bộ ẩn với CTV',
      totalQuota: 15,
      sold: 5,
      held: 1,
      netPrice: 2500000,
      nights: [
        // Updated per The 19 (#14) & future-proofed beyond 2026-12-27: 5 AVAILABLE nights preserve the >3-nights collapse/expand test.
        { date: '2027-12-26', roomType: 'Deluxe Ocean', available: 4, status: 'AVAILABLE', ctvPriceVnd: 3200000 },
        { date: '2027-12-27', roomType: 'Deluxe Ocean', available: 2, status: 'AVAILABLE', ctvPriceVnd: 3200000 },
        { date: '2027-12-28', roomType: 'Deluxe Ocean', available: 1, status: 'AVAILABLE', ctvPriceVnd: 3200000 },
        { date: '2027-12-29', roomType: 'Deluxe Ocean', available: 6, status: 'AVAILABLE', ctvPriceVnd: 3200000 },
        { date: '2027-12-30', roomType: 'Deluxe Ocean', available: 3, status: 'AVAILABLE', ctvPriceVnd: 3200000 }
      ]
    }
  ];

  // 1. CTV mode
  const hostCtv = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostCtv);
  const hubCtv = createBenchmarkHub(hostCtv, {
    canViewPilotAllotment: () => false,
    getCatalog: () => ({
      fetchAllotmentFundsV2: async () => ({ roleScope: 'ctv', syncStatus: { ok: true }, funds: sampleFunds })
    })
  });
  hubCtv.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubCtv.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(hostCtv.textContent.includes('Xem quỹ'), false, 'CTV card must NOT have Xem quỹ button');
  assert.ok(hostCtv.querySelector('[data-tt-allot-ask-sales="f-ctv-5n"]'), 'CTV card must keep Hỏi Sales button');
  assert.equal(hostCtv.querySelector('[data-tt-allot-ctv-note-view="f-ctv-5n"]'), null, 'Blank ctvNote must be hidden');
  assert.equal(hostCtv.textContent.includes('Nội bộ ẩn với CTV'), false, 'CTV view must NEVER leak internalNote');

  const nightsHost = hostCtv.querySelector('[data-tt-allot-nights="f-ctv-5n"]');
  assert.equal(nightsHost.querySelectorAll('.tt-allotv2-night-row').length, 3);
  const expBtn = hostCtv.querySelector('[data-tt-allot-toggle-nights="f-ctv-5n"]');
  assert.equal(expBtn.textContent, 'Xem thêm 2 đêm');
  expBtn.click();
  assert.equal(hostCtv.querySelector('[data-tt-allot-nights="f-ctv-5n"]').querySelectorAll('.tt-allotv2-night-row').length, 5);
  assert.equal(hostCtv.querySelector('[data-tt-allot-toggle-nights="f-ctv-5n"]').textContent, 'Thu gọn');

  // 2. Staff mode with dual note editor
  const savedCalls = [];
  const hostStaff = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostStaff);
  const hubStaff = createBenchmarkHub(hostStaff, {
    canViewPilotAllotment: () => true,
    getUser: () => ({ email: 'sales08@timestravel.vn' }),
    getIdToken: async () => 'tok-staff',
    getCatalog: () => ({
      fetchAllotmentFundsV2: async () => ({ roleScope: 'staff', syncStatus: { ok: true }, funds: sampleFunds }),
      saveAllotmentNotes: async (fundId, notes, tok, email) => {
        savedCalls.push({ fundId, notes, tok, email });
        return { fundId, ...notes };
      }
    })
  });
  hubStaff.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubStaff.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  const intIn = hostStaff.querySelector('[data-tt-allot-internal-note="f-ctv-5n"]');
  const ctvIn = hostStaff.querySelector('[data-tt-allot-ctv-note="f-ctv-5n"]');
  assert.ok(intIn && ctvIn, 'Staff view must render both Ghi chú nội bộ and Lưu ý cho CTV');
  intIn.value = 'Chỉ mở đến 18h';
  ctvIn.value = 'Bao gồm ăn sáng';
  hostStaff.querySelector('[data-tt-allot-save-notes="f-ctv-5n"]').click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(savedCalls.length, 1);
  assert.deepEqual(savedCalls[0].notes, { internalNote: 'Chỉ mở đến 18h', ctvNote: 'Bao gồm ăn sáng' });
});

test('v6.8.24 Mục #7 [5/7]: resolveHotelCardThumbUrl follows cardThumbUrl -> cover -> first album photo -> empty (5★ only when no photo)', async () => {
  const { resolveHotelCardThumbUrl, resolveHotelCardThumbCandidates } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));

  const uCard = 'https://example.com/card-thumb.jpg';
  const uCover = 'https://example.com/cover.jpg';
  const uAlbum = 'https://example.com/album-1.jpg';

  // 1. cardThumbUrl wins over cover & album
  assert.equal(
    resolveHotelCardThumbUrl({ thumbnail: uCover }, { cardThumbUrl: uCard, orderedUrls: [uCover] }, { drivePhotos: [{ url: uAlbum }] }),
    uCard
  );
  // 2. mediaDoc.cardThumbUrl wins when hm.cardThumbUrl absent
  assert.equal(
    resolveHotelCardThumbUrl({ thumbnail: uCover }, { orderedUrls: [uCover] }, { cardThumbUrl: uCard }),
    uCard
  );
  // 3. Cover wins when no cardThumbUrl
  assert.equal(
    resolveHotelCardThumbUrl({ thumbnail: uCover }, {}, { drivePhotos: [{ url: uAlbum }] }),
    uCover
  );
  // 4. First valid album photo wins when cover is invalid/blank
  assert.equal(
    resolveHotelCardThumbUrl({ thumbnail: '' }, { thumbnail: 'not-a-url' }, { drivePhotos: [{ url: uAlbum }] }),
    uAlbum
  );
  // 5. Truly no valid photo -> empty (triggers 5★ monogram)
  assert.deepEqual(resolveHotelCardThumbCandidates({ thumbnail: '' }, {}, {}), []);
});

test('v6.8.24 Mục #7 [6/7]: Photo editor shows square "Ảnh nhỏ trên thẻ" preview & "Thay ảnh" saving cardThumbUrl separately without overwriting cover or album order', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const saveCalls = [];
  const u1 = 'https://example.com/photo1.jpg';
  const u2 = 'https://example.com/photo2.jpg';

  const hub = createBenchmarkHub(host, {
    canManagePhotos: () => true,
    loadDetail: async () => ({
      id: 'h-shilla',
      hotelName: 'Shilla Monogram 5*',
      province: 'Đà Nẵng',
      stars: 5,
      albumPhotos: [{ id: 'p1', url: u1, thumb: u1 }, { id: 'p2', url: u2, thumb: u2 }],
      programs: []
    }),
    onSaveHotelPhotoOrder: async (hotelId, patch) => {
      saveCalls.push({ hotelId, patch });
      return { ok: true, mediaRev: 'mrev-card-1' };
    }
  });
  hub.setData({
    hotels: [{ id: 'h-shilla', hotelName: 'Shilla Monogram 5*', province: 'Đà Nẵng', area: 'Miền Trung', stars: 5, thumbnail: u1 }],
    siteContent: {
      design: { heroEnabled: false, hotelMedia: { 'h-shilla': { orderedUrls: [u1, u2], thumbnail: u1 } } },
      deals: [], inventory: [], landtours: [], tickets: [], incentives: {}
    }
  });
  hub.openHotel('h-shilla');
  await new Promise((r) => setTimeout(r, 40));

  // Click button to open photo editor modal
  const editPhotoBtn = [...host.querySelectorAll('button')].find((b) => /Sửa ảnh/i.test(b.textContent || ''));
  assert.ok(editPhotoBtn, 'Admin must see Sửa ảnh button');
  editPhotoBtn.click();
  await new Promise((r) => setTimeout(r, 30));

  const dlg = dom.doc.getElementById('tt-photo-mgr-dialog');
  assert.ok(dlg, 'Photo manager dialog must open');
  assert.ok(dlg.querySelector('[data-tt-card-thumb-preview="1"]'), 'Must render square Ảnh nhỏ trên thẻ preview');
  const changeBtn = dlg.querySelector('[data-tt-change-card-thumb="1"]');
  assert.ok(changeBtn && changeBtn.textContent === 'Thay ảnh');
  changeBtn.click();

  // Pick 2nd album photo as cardThumbUrl
  const pick2 = dlg.querySelector('[data-tt-pick-card-thumb="1"]');
  assert.ok(pick2);
  pick2.click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(saveCalls.length, 1);
  assert.deepEqual(saveCalls[0], { hotelId: 'h-shilla', patch: { cardThumbUrl: u2 } });
  assert.equal('orderedUrls' in saveCalls[0].patch, false, 'Changing cardThumbUrl must NOT overwrite orderedUrls');
  assert.equal('thumbnail' in saveCalls[0].patch, false, 'Changing cardThumbUrl must NOT overwrite cover thumbnail');
});

test('v6.8.24 [7/7]: Zero-Emoji, Zero-CDN & scoped .tt-tkv2-* CSS hygiene across all owned files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const rel of [
    ['src', 'utils', 'TicketCatalogNormalizer.js'],
    ['src', 'AllotmentEngine.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['assets', 'portal.css']
  ]) {
    const src = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed emoji found in ${rel.join('/')}`);
    assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i.test(src), false, `Disallowed CDN in ${rel.join('/')}`);
  }
  const css = fs.readFileSync(__pRepo('assets', 'portal.css'), 'utf8');
  assert.match(css, /\.tt-tkv2-layout/);
  assert.match(css, /\.tt-allotv2-nights/);
  assert.match(css, /\.tt-pm-cardthumb-square/);
});
