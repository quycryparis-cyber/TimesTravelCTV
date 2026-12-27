'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function setupDom(t, width = 390, height = 844) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  win.document.write('<!doctype html><html><head></head><body></body></html>');
  win.document.close();

  const keys = [
    'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
    'Event', 'CustomEvent', 'HTMLElement', 'Node', 'Element'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  const clipboardLog = [];
  const fakeNav = {
    clipboard: {
      async writeText(txt) {
        clipboardLog.push(txt);
      }
    }
  };

  for (const k of keys) {
    if (k === 'navigator') setG(k, fakeNav);
    else setG(k, win[k]);
  }
  win.confirm = () => true;

  t.after(() => {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  });

  return { win, doc: win.document, clipboardLog };
}

test('v6.11.10 T28-M05 [1/6]: Compact modal matches IMG_09 structure (upper card + compact lower form + 3 send buttons + 0969.024.222 support line)', async (t) => {
  const { doc } = setupDom(t, 390, 844);
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const handle = mod.openSharedBookingRequestModal({
    entryPoint: 'hotel',
    productTitle: 'Best Western Premier Imperial Đà Lạt',
    roomName: 'Deluxe City View',
    checkIn: '2026-12-27',
    checkOut: '2026-12-28',
    nightsCount: 1,
    roomsCount: 1,
    adults: 2,
    paxSummary: '2 người lớn',
    totalVnd: 2500000,
    ctvUid: 'ctv_t28',
    ctvCode: 'C0280',
    usablePoints: 160,
    availableVouchers: [
      { voucherCode: 'BDAY2027-C0280', sourceType: 'BIRTHDAY', title: 'Voucher Sinh nhật', valueVnd: 100000, status: 'AVAILABLE' }
    ],
    assignedSalesEmail: 'sales12@timestravel.vn',
    activeSalesList: [
      { name: 'Nguyễn Thị Lệ Trinh', email: 'sales12@timestravel.vn', phone: '0912.162.048', active: true }
    ]
  });

  const dlg = handle.dialog;
  assert.ok(dlg);
  assert.equal(dlg.dataset.layoutMode, 'compact_cart_v28');

  // 1) Upper header matching IMG_09
  assert.equal(dlg.querySelector('[data-tt-sbm="eyebrow"]').textContent.trim(), 'ĐẶT DỊCH VỤ');
  assert.equal(dlg.querySelector('[data-tt-sbm="title"]').textContent.trim(), 'Gửi yêu cầu tới Sales');
  assert.equal(dlg.querySelector('[data-tt-sbm="subtitle"]').textContent.trim(), 'Kiểm tra thông tin trước khi gửi yêu cầu nhé!');
  assert.equal(dlg.querySelector('[data-tt-sbm="cart-count-badge"]').textContent.trim(), '1 dịch vụ');
  assert.match(dlg.querySelector('[data-tt-sbm="request-id-badge"]').textContent.trim(), /^Mã yêu cầu: REQ-[0-9A-F]{8}$/);

  // 2) Service summary card + Sao chép + Tổng tiền dự kiến
  assert.equal(dlg.querySelector('[data-tt-sbm="info-heading"]').textContent.trim(), 'Thông tin gửi Sales');
  const copyBtn = dlg.querySelector('[data-tt-sbm="btn-copy"]');
  assert.ok(copyBtn && copyBtn.textContent.trim() === 'Sao chép');
  assert.ok(copyBtn.querySelector('svg'), 'Sao chép must use inline SVG icon');

  const card = dlg.querySelector('[data-tt-sbm="service-summary-card"]');
  assert.ok(card);
  assert.match(card.textContent, /KHÁCH SẠN & RESORT/);
  assert.match(card.textContent, /Best Western Premier Imperial Đà Lạt/);
  assert.match(card.textContent, /Deluxe City View/);
  assert.match(card.textContent, /27 – 28\/12\/2026 · 1 đêm/);
  assert.match(card.textContent, /1 phòng · 2 người lớn/);
  assert.match(dlg.querySelector('[data-tt-sbm="total-bar"]').textContent, /Tổng tiền dự kiến/);
  assert.equal(dlg.querySelector('[data-tt-sbm="total-price"]').textContent.trim(), '2.500.000đ');

  // 3) Compact lower section: Tên khách, Ưu đãi + ? + exact 1-line caption, Ghi chú cho Sales
  const guestInp = dlg.querySelector('[data-tt-sbm="guest-name"]');
  assert.ok(guestInp);
  assert.equal(guestInp.placeholder, 'Nhập tên khách');

  const voucherSel = dlg.querySelector('[data-tt-sbm="voucher-select"]');
  assert.ok(voucherSel);
  assert.equal(voucherSel.options[0].textContent.trim(), 'Không áp dụng ưu đãi');
  const helpBtn = dlg.querySelector('[data-tt-sbm="voucher-help-btn"]');
  const helpPop = dlg.querySelector('[data-tt-sbm="voucher-help-popover"]');
  assert.ok(helpBtn && helpPop && helpBtn.textContent.trim() === '?' && helpPop.hidden === true);
  helpBtn.click();
  assert.equal(helpPop.hidden, false);

  const voucherNote = dlg.querySelector('[data-tt-sbm="voucher-selected-note"]');
  assert.equal(voucherNote.textContent.trim(), 'Chỉ áp dụng trên Web: 1 voucher hoặc đổi điểm.');
  assert.equal(voucherNote.textContent.trim(), mod.OFFER_WEB_ONLY_CAPTION);

  const noteInp = dlg.querySelector('[data-tt-sbm="sales-note"]');
  assert.ok(noteInp);
  assert.equal(noteInp.placeholder, 'Nhập ghi chú...');

  // 4) 3 send buttons + bottom support line
  const btnWeb = dlg.querySelector('[data-tt-sbm="btn-web"]');
  const btnEmail = dlg.querySelector('[data-tt-sbm="btn-email"]');
  const btnZalo = dlg.querySelector('[data-tt-sbm="btn-zalo"]');
  assert.equal(btnWeb.textContent.trim(), 'Gửi yêu cầu trên Web');
  assert.equal(btnEmail.textContent.trim(), 'Gửi email Sales');
  assert.equal(btnZalo.textContent.trim(), 'Gửi qua Zalo');
  assert.ok(btnWeb.closest('.tt-sbm-actions-primary'), 'Web CTA sits full-width on primary row');
  assert.ok(btnEmail.closest('.tt-sbm-actions-secondary'), 'Email sits on 2-col secondary row');
  assert.ok(btnZalo.closest('.tt-sbm-actions-secondary'), 'Zalo sits on 2-col secondary row');

  const hotlineRow = dlg.querySelector('[data-tt-sbm="hotline-oa-row"]');
  assert.equal(hotlineRow.querySelector('[data-tt-sbm="hotline-number"]').textContent.trim(), '0969.024.222');
  const hotLink = hotlineRow.querySelector('[data-tt-sbm="btn-hotline"]');
  const oaLink = hotlineRow.querySelector('[data-tt-zalo-oa="1"]');
  assert.equal(hotLink.textContent.trim(), 'Gọi hotline');
  assert.equal(hotLink.getAttribute('href'), 'tel:0969024222');
  assert.equal(oaLink.textContent.trim(), 'Zalo OA');
  assert.equal(hotLink.nextElementSibling, oaLink);

  // Verify modal CSS has zero pink wrapper clutter
  const styleText = doc.getElementById('tt-shared-booking-modal-styles')?.textContent || '';
  assert.doesNotMatch(styleText, /#fff1f2|#fdf2f8|#fce7f3|#ffe4e6|pink/i);

  handle.close();
});

test('v6.11.10 T28-M05 [2/6]: Opening, viewing, typing Guest/Note, clicking Sao chép, and closing NEVER creates a request or removes cart items; Guest & Note sync instantly', async (t) => {
  const { win, doc, clipboardLog } = setupDom(t);
  const { ServiceCartStore } = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const { openServiceCartDrawer } = await importEsm('src', 'views', 'ServiceCartDrawer.js');

  const cart = new ServiceCartStore({ scopeKey: 'ctv_t28_noop', storage: win.localStorage });
  cart.clearAll();
  cart.addLine({
    serviceType: 'hotel',
    serviceLabel: 'Khách sạn & Resort',
    productName: 'Best Western Premier Imperial Đà Lạt',
    roomOrVariant: 'Deluxe City View',
    checkIn: '2026-12-27',
    checkOut: '2026-12-28',
    nights: 1,
    qty: 1,
    paxSummary: '2 người lớn',
    totalVnd: 2500000,
    priceConfirmed: true
  });
  cart.addLine({
    serviceType: 'ticket',
    serviceLabel: 'Vé vui chơi',
    productName: 'Sun World Bà Nà Hills',
    roomOrVariant: 'Cáp treo Người lớn',
    useDate: '2026-12-28',
    qty: 2,
    paxSummary: '2 người lớn',
    totalVnd: 1700000,
    priceConfirmed: true
  });

  let submitCalls = 0;
  let holdOfferCalls = 0;
  let successCalls = 0;

  const drawer = openServiceCartDrawer({
    doc,
    cart,
    initialView: 'full',
    modalOptions: {
      ctvUid: 'ctv_t28_noop',
      ctvCode: 'C0281',
      ctvName: 'CTV Minh Anh',
      usablePoints: 120,
      availableVouchers: [
        { voucherCode: 'BDAY2027-C0281', sourceType: 'BIRTHDAY', valueVnd: 100000, status: 'AVAILABLE' }
      ],
      assignedSalesEmail: 'sales12@timestravel.vn',
      activeSalesList: [{ name: 'Nguyễn Thị Lệ Trinh', email: 'sales12@timestravel.vn', active: true }],
      onHoldOffer: async () => { holdOfferCalls += 1; },
      onSubmit: async (payload) => { submitCalls += 1; return { ok: true, requestId: payload.clientRequestId }; },
      onSuccess: () => { successCalls += 1; }
    }
  });

  const modal = drawer.triggerSendSelected();
  assert.ok(modal && modal.dialog);
  assert.equal(modal.dialog.querySelector('[data-tt-sbm="cart-count-badge"]').textContent.trim(), '2 dịch vụ');
  assert.equal(modal.dialog.querySelectorAll('[data-tt-sbm="service-item"]').length, 2);
  assert.equal(modal.dialog.querySelector('[data-tt-sbm="total-price"]').textContent.trim(), '4.200.000đ');

  // Type guest name & sales note, select voucher, click Sao chép
  modal.setGuestName('Anh Trần Quốc Bảo');
  modal.setSalesNote('Xin phòng tầng cao, check-in sớm');
  modal.selectVoucher('voucher:BDAY2027-C0281');

  assert.equal(modal.getState().guestName, 'Anh Trần Quốc Bảo');
  assert.equal(modal.getState().salesNote, 'Xin phòng tầng cao, check-in sớm');
  assert.match(modal.getState().bodyText, /Tên khách: Anh Trần Quốc Bảo/);
  assert.match(modal.getState().bodyText, /Ghi chú cho Sales: Xin phòng tầng cao, check-in sớm/);
  assert.equal(modal.dialog.querySelector('[data-tt-sbm="mismatch-warning"]').hidden, true);

  // Updating note replaces in-place (no duplicate lines)
  modal.setSalesNote('Cần xuất hóa đơn VAT');
  assert.equal((modal.getState().bodyText.match(/Ghi chú cho Sales:/g) || []).length, 1);

  modal.dialog.querySelector('[data-tt-sbm="btn-copy"]').click();
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(clipboardLog.length, 1);
  assert.match(clipboardLog[0], /Anh Trần Quốc Bảo/);
  assert.match(clipboardLog[0], /Cần xuất hóa đơn VAT/);
  assert.match(clipboardLog[0], new RegExp(modal.requestId));
  assert.doesNotMatch(clipboardLog[0], /BDAY2027-C0281/, 'Copied text must not leak Web-only voucher into manual copy');

  // Close without clicking any send button -> ZERO real requests, ZERO offer hold, ALL cart lines intact!
  modal.close();
  assert.equal(submitCalls, 0);
  assert.equal(holdOfferCalls, 0);
  assert.equal(successCalls, 0);
  assert.equal(cart.getSnapshot().lines.length, 2, 'Closing without sending must keep all cart items');
});

test('v6.11.10 T28-M05 [3/6]: All 3 channels (Web / Email / Zalo) share 1 identical REQ- ID across multi-service cart & only remove sent lines on success', async (t) => {
  const { win, doc, clipboardLog } = setupDom(t);
  const { ServiceCartStore } = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const { openServiceCartDrawer } = await importEsm('src', 'views', 'ServiceCartDrawer.js');

  const cart = new ServiceCartStore({ scopeKey: 'ctv_t28_3ch', storage: win.localStorage });
  cart.clearAll();
  const l1 = cart.addLine({
    serviceType: 'hotel',
    serviceLabel: 'Khách sạn & Resort',
    productName: 'Shilla Monogram Đà Nẵng',
    roomOrVariant: 'Superior Ocean',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    nights: 2,
    qty: 1,
    paxSummary: '2 người lớn',
    totalVnd: 7400000,
    priceConfirmed: true
  });
  const l2 = cart.addLine({
    serviceType: 'landtour',
    serviceLabel: 'Landtour',
    productName: 'Đà Nẵng – Bà Nà Hills',
    useDate: '2027-01-11',
    qty: 2,
    paxSummary: '2 người lớn',
    totalVnd: 2540000,
    priceConfirmed: true
  });
  const l3Unselected = cart.addLine({
    serviceType: 'flight',
    serviceLabel: 'Vé máy bay',
    productName: 'VN123 HAN-DAD',
    useDate: '2027-01-10',
    qty: 2,
    totalVnd: 0,
    priceConfirmed: false
  });
  cart.toggleSelect(l3Unselected.cartLineId, false);

  const payloads = [];
  const openedUrls = [];

  const drawer = openServiceCartDrawer({
    doc,
    cart,
    initialView: 'full',
    modalOptions: {
      ctvUid: 'ctv_t28_3ch',
      ctvCode: 'C0282',
      assignedSalesEmail: 'sales12@timestravel.vn',
      activeSalesList: [
        { name: 'Nguyễn Thị Lệ Trinh', email: 'sales12@timestravel.vn', phone: '0912.162.048', active: true }
      ],
      openUrl: (u) => openedUrls.push(u),
      onSubmit: async (payload) => {
        payloads.push(payload);
        return {
          ok: true,
          requestId: payload.clientRequestId,
          emailDelivery: { sent: payload.channel === 'email', reason: '' }
        };
      }
    }
  });

  const modal = drawer.triggerSendSelected();
  assert.ok(l1 && l2);
  const initialReqId = modal.requestId;
  assert.match(initialReqId, /^REQ-[0-9A-F]{8}$/);

  await modal.submitChannel('web');
  await modal.submitChannel('email');
  await modal.submitChannel('zalo');

  assert.equal(payloads.length, 3);
  assert.deepEqual(payloads.map((p) => p.channel), ['web', 'email', 'zalo']);
  assert.equal(payloads[0].clientRequestId, initialReqId);
  assert.equal(payloads[1].clientRequestId, initialReqId);
  assert.equal(payloads[2].clientRequestId, initialReqId);
  assert.equal(payloads[0].idempotencyKey, initialReqId);
  assert.equal(payloads[1].idempotencyKey, initialReqId);
  assert.equal(payloads[2].idempotencyKey, initialReqId);
  assert.match(clipboardLog[0], new RegExp(initialReqId));
  assert.equal(openedUrls.length, 1);

  // Only sent lines (l1 & l2) removed; unselected l3 stays in cart
  assert.deepEqual(cart.getSnapshot().lines.map((x) => x.cartLineId), [l3Unselected.cartLineId]);
  modal.close();
});

test('v6.11.10 T28-M05 [4/6] ([5.1] Voucher): Selecting voucher then clicking Email or Zalo strips offer from body/email/Zalo, keeps original price, shows concise notice, 0 hold/deduct calls; Web sends voucher', async (t) => {
  const { doc, clipboardLog } = setupDom(t);
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const payloads = [];
  const holdCalls = [];

  const handle = mod.openSharedBookingRequestModal({
    entryPoint: 'hotel',
    productTitle: 'Best Western Premier Imperial Đà Lạt',
    roomName: 'Deluxe City View',
    checkIn: '2026-12-27',
    checkOut: '2026-12-28',
    nightsCount: 1,
    roomsCount: 1,
    adults: 2,
    paxSummary: '2 người lớn',
    totalVnd: 2500000,
    ctvUid: 'ctv_offer_1',
    ctvCode: 'C0301',
    usablePoints: 150,
    availableVouchers: [
      { voucherCode: 'BDAY2027-C0301', sourceType: 'BIRTHDAY', title: 'Voucher Sinh nhật', valueVnd: 100000, status: 'AVAILABLE' }
    ],
    assignedSalesEmail: 'sales12@timestravel.vn',
    activeSalesList: [
      { name: 'Nguyễn Thị Lệ Trinh', email: 'sales12@timestravel.vn', phone: '0912.162.048', active: true }
    ],
    openUrl: () => {},
    onHoldOffer: async (offerPayload) => { holdCalls.push(offerPayload); },
    onSubmit: async (payload) => {
      payloads.push(payload);
      return {
        ok: true,
        requestId: payload.clientRequestId,
        emailDelivery: { sent: payload.channel === 'email', reason: '' }
      };
    }
  });

  // Select Birthday voucher
  handle.selectVoucher('voucher:BDAY2027-C0301');
  const noticeEl = handle.dialog.querySelector('[data-tt-sbm="offer-strip-notice"]');
  assert.equal(noticeEl.hidden, true);

  // 1) Click Email -> offer stripped, original price preserved, concise notice shown, 0 hold calls!
  const emailRes = await handle.submitChannel('email');
  assert.equal(emailRes.ok, true);
  assert.equal(emailRes.offerStripped, true);
  assert.equal(holdCalls.length, 0, 'Email MUST NEVER call hold/deduct voucher API');
  const pEmail = payloads[0];
  assert.equal(pEmail.channel, 'email');
  assert.equal(pEmail.appliedVoucherCode, '');
  assert.equal(pEmail.appliedVoucherValueVnd, 0);
  assert.equal(pEmail.directRedeemPoints, 0);
  assert.equal(pEmail.directRedeemValueVnd, 0);
  assert.equal(pEmail.ctvWebVoucherSelfSelected, false);
  assert.equal(pEmail.offerStrippedForNonWebChannel, true);
  assert.equal(pEmail.totalVnd, 2500000);
  assert.equal(pEmail.priceText, '2.500.000đ');
  assert.doesNotMatch(pEmail.bodyText, /BDAY2027-C0301|Ưu đãi Web/i);
  assert.doesNotMatch(pEmail.standardBodyText, /BDAY2027-C0301|Ưu đãi Web/i);
  assert.match(pEmail.standardBodyText, /2\.500\.000đ/);
  assert.equal(noticeEl.hidden, false);
  assert.equal(noticeEl.textContent.trim(), mod.OFFER_STRIPPED_EMAIL_NOTICE);

  // 2) Click Zalo -> offer stripped in payload AND clipboard text, original price preserved, concise notice shown, 0 hold calls!
  const zaloRes = await handle.submitChannel('zalo');
  assert.equal(zaloRes.ok, true);
  assert.equal(zaloRes.offerStripped, true);
  assert.equal(holdCalls.length, 0, 'Zalo MUST NEVER call hold/deduct voucher API');
  const pZalo = payloads[1];
  assert.equal(pZalo.channel, 'zalo');
  assert.equal(pZalo.appliedVoucherCode, '');
  assert.equal(pZalo.appliedVoucherValueVnd, 0);
  assert.equal(pZalo.ctvWebVoucherSelfSelected, false);
  assert.equal(pZalo.offerStrippedForNonWebChannel, true);
  assert.equal(pZalo.totalVnd, 2500000);
  assert.doesNotMatch(pZalo.standardBodyText, /BDAY2027-C0301|Ưu đãi Web/i);
  assert.equal(clipboardLog.length, 1);
  assert.doesNotMatch(clipboardLog[0], /BDAY2027-C0301|Ưu đãi Web/i);
  assert.match(clipboardLog[0], /2\.500\.000đ/);
  assert.equal(noticeEl.hidden, false);
  assert.equal(noticeEl.textContent.trim(), mod.OFFER_STRIPPED_ZALO_NOTICE);

  // 3) Click Web -> passes voucher cleanly & triggers hold ONLY on Web!
  const webRes = await handle.submitChannel('web');
  assert.equal(webRes.ok, true);
  assert.equal(webRes.offerStripped, false);
  assert.equal(holdCalls.length, 1);
  assert.equal(holdCalls[0].channel, 'web');
  assert.equal(holdCalls[0].appliedVoucherCode, 'BDAY2027-C0301');
  const pWeb = payloads[2];
  assert.equal(pWeb.channel, 'web');
  assert.equal(pWeb.appliedVoucherCode, 'BDAY2027-C0301');
  assert.equal(pWeb.appliedVoucherValueVnd, 100000);
  assert.equal(pWeb.ctvWebVoucherSelfSelected, true);
  assert.equal(pWeb.offerStrippedForNonWebChannel, false);
  assert.match(pWeb.standardBodyText, /Ưu đãi Web: Voucher BDAY2027-C0301/);
  assert.equal(noticeEl.hidden, true);

  // All 3 channels still shared 1 single REQ- ID
  assert.equal(pEmail.clientRequestId, pZalo.clientRequestId);
  assert.equal(pZalo.clientRequestId, pWeb.clientRequestId);

  handle.close();
});

test('v6.11.10 T28-M05 [5/6] ([5.1] Direct Point Redeem): Email & Zalo strip direct points with 0 deduct calls, Web passes points cleanly', async (t) => {
  const { doc, clipboardLog } = setupDom(t);
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const payloads = [];
  const holdCalls = [];

  const handle = mod.openSharedBookingRequestModal({
    entryPoint: 'combo',
    productTitle: 'Combo Đà Nẵng 3N2Đ',
    stayDates: '10/01/2027 - 12/01/2027',
    paxSummary: '2 người lớn',
    totalVnd: 6800000,
    ctvUid: 'ctv_pts_1',
    ctvCode: 'C0302',
    usablePoints: 180,
    pointDebt: 0,
    assignedSalesEmail: 'sales12@timestravel.vn',
    activeSalesList: [{ name: 'Nguyễn Thị Lệ Trinh', email: 'sales12@timestravel.vn', active: true }],
    openUrl: () => {},
    onHoldOffer: async (offerPayload) => { holdCalls.push(offerPayload); },
    onSubmit: async (payload) => {
      payloads.push(payload);
      return { ok: true, requestId: payload.clientRequestId };
    }
  });

  handle.selectVoucher('redeem:150');
  await handle.submitChannel('email');
  await handle.submitChannel('zalo');

  assert.equal(holdCalls.length, 0, 'Email & Zalo MUST NEVER deduct points');
  for (const p of payloads) {
    assert.equal(p.directRedeemPoints, 0);
    assert.equal(p.directRedeemValueVnd, 0);
    assert.equal(p.ctvWebVoucherSelfSelected, false);
    assert.equal(p.offerStrippedForNonWebChannel, true);
    assert.equal(p.totalVnd, 6800000);
    assert.doesNotMatch(p.standardBodyText, /Đổi 150 điểm|150\.000đ/i);
  }
  assert.doesNotMatch(clipboardLog[0], /Đổi 150 điểm|150\.000đ/i);
  assert.equal(doc.querySelector('[data-tt-sbm="offer-strip-notice"]').hidden, false);

  await handle.submitChannel('web');
  assert.equal(holdCalls.length, 1);
  assert.equal(holdCalls[0].directRedeemPoints, 150);
  assert.equal(payloads[2].directRedeemPoints, 150);
  assert.equal(payloads[2].directRedeemValueVnd, 150000);
  assert.equal(payloads[2].ctvWebVoucherSelfSelected, true);
  assert.match(payloads[2].standardBodyText, /Ưu đãi Web: Đổi 150 điểm/);

  handle.close();
});

test('v6.11.10 T28-M05 [6/6]: Hygiene & Đợt 1 StaffDirectoryRules compatibility across all owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const owned = [
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['src', 'views', 'ServiceCartDrawer.js'],
    ['tests', 'v61110_t28_m05_cart.test.cjs']
  ];
  for (const rel of owned) {
    const src = readSrc(...rel);
    const label = rel.join('/');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode emoji in ${label}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${label}`);
    if (rel[0] !== 'tests') {
      assert.equal(/github\.io/i.test(src), false, `Legacy github.io domain in ${label}`);
    }
  }
  const modalSrc = readSrc('src', 'views', 'SharedBookingRequestModal.js');
  assert.match(modalSrc, /normalizeDirectoryStaffList/);
  assert.match(modalSrc, /isStaffActiveForPublicDirectory/);
});
