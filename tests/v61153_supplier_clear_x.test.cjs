'use strict';

/**
 * Times Travel CTV v6.11.53 (Thẻ 33 — Điểm #5: Ô Nhà cung cấp thêm dấu × xóa nhanh)
 * Verification suite:
 *   TC01: Hygiene Gate (0 Unicode Emoji, 0 External CDN)
 *   TC02: OpsQuickOrderView (Desktop 1280px & Mobile 390px):
 *         - Ẩn × khi ô rỗng; hiện × khi có chữ đang nhập hoặc đã chọn AMAZING HOTEL SAPA
 *         - Bấm × 1 lần: xóa text, supplierId/supplierCode/supplierName, hạng phòng, giá bán/NET, CODE, voucher, email NCC cũ
 *         - GIỮ NGUYÊN ngày nhận/trả (checkIn/checkOut), số đêm, số khách (NL/TE/EB + tuổi bé), thông tin khách hàng
 *         - Focus ngay vào ô Nhà cung cấp và mở xổ dropdown gợi ý tìm kiếm ngay, ẩn × khi đã rỗng
 *         - Chọn lại ALBA WELLNESS VALLEY BY FUSION giữ nguyên khung 3 cột M07.4 .tt-net-inline-dd trên Desktop, 0 rò rỉ dữ liệu NCC cũ
 *         - Không tự hủy booking, không tự gửi email; ẩn × khi bị khóa (isLocked / isPilotPersonaReadOnly)
 *   TC03: OpsDetailedOrderView (Desktop 1280px & Mobile 390px, đơn 2 dịch vụ):
 *         - Bấm × ở Dịch vụ #2 (AMAZING HOTEL SAPA): CHỈ xóa NCC & trường phụ thuộc của Dịch vụ #2 (hạng phòng, giá bán, NET, CODE, voucher, email To/CC)
 *         - KHÔNG xóa Dịch vụ #2; GIỮ NGUYÊN 100% Dịch vụ #1 (SHILLA MONOGRAM) và giữ nguyên checkIn/checkOut/số đêm/NL/TE/EB/tuổi bé/thông tin khách của Dịch vụ #2
 *         - Focus ngay ô Nhà cung cấp Dịch vụ #2 & mở dropdown gợi ý ngay, ẩn × khi rỗng
 *         - Ẩn × khi đơn/dịch vụ bị khóa (isPilotPersonaReadOnly / isOrderLocked)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SUP_AMAZING = {
  supplierId: 'sup_amazing_053',
  supplierCode: 'NCC-000053',
  name: 'AMAZING HOTEL SAPA',
  supplierName: 'AMAZING HOTEL SAPA',
  region: 'Sa Pa',
  serviceType: 'hotel',
  catalogHotelId: 'amazing-hotel-sapa',
  bookingEmail: 'booking@amazingsapa.vn',
  bookingCcEmails: ['sales@amazingsapa.vn'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  catalogProducts: [{ name: 'Gói ăn tối lẩu cá tầm', defaultSellVnd: 450000, defaultNetVnd: 350000 }]
};

const SUP_SHILLA = {
  supplierId: 'sup_shilla_010',
  supplierCode: 'NCC-000010',
  name: 'SHILLA MONOGRAM ĐÀ NẴNG',
  supplierName: 'SHILLA MONOGRAM ĐÀ NẴNG',
  region: 'Đà Nẵng',
  serviceType: 'hotel',
  catalogHotelId: 'shilla-monogram-da-nang',
  bookingEmail: 'booking@shilladanang.vn',
  bookingCcEmails: ['rsvn@shilladanang.vn'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true
};

const SUP_ALBA = {
  supplierId: 'sup_alba_062',
  supplierCode: 'NCC-000062',
  name: 'ALBA WELLNESS VALLEY BY FUSION',
  supplierName: 'ALBA WELLNESS VALLEY BY FUSION',
  region: 'Huế',
  serviceType: 'hotel',
  catalogHotelId: 'alba-wellness-valley',
  bookingEmail: 'reservation@albawellnessvalley.com',
  bookingCcEmails: [],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true
};

const SUP_CAR = {
  supplierId: 'sup_car_088',
  supplierCode: 'NCC-000088',
  name: 'XE DU LỊCH HOÀNG LONG',
  supplierName: 'XE DU LỊCH HOÀNG LONG',
  region: 'Đà Nẵng',
  serviceType: 'car',
  bookingEmail: 'dieuhanh@hoanglongcar.vn',
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true
};

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

// ============================================================================
// TC01: Hygiene Gate
// ============================================================================
test('v6.11.53 [Điểm #5 TC01] Hygiene Gate: 0 Unicode Emoji, 0 External CDN', () => {
  const ownedFiles = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'tests/v61153_supplier_clear_x.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});

// ============================================================================
// TC02: OpsQuickOrderView (Desktop 1280px & Mobile 390px)
// ============================================================================
for (const [label, vw, vh] of [['Mobile 390px', 390, 844], ['Desktop 1280px', 1280, 900]]) {
  test(`v6.11.53 [Điểm #5 TC02 - ${label}] OpsQuickOrderView: nút × xóa NCC, giữ ngày/khách, focus & mở dropdown ngay, giữ M07.4 ALBA`, withDom(vw, vh, async (win, doc) => {
    const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');

    let cancelCalls = 0;
    let emailCalls = 0;
    const createdOrders = [];

    const mkCtx = (extraActor = {}) => ({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010', ...extraActor },
      state: { suppliersCache: [SUP_AMAZING, SUP_ALBA, SUP_SHILLA, SUP_CAR] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_AMAZING, SUP_ALBA, SUP_SHILLA, SUP_CAR] }),
        listSupplierVouchers: async ({ supplierCode }) => (
          supplierCode === 'NCC-000053'
            ? { vouchers: [{ voucherKey: 'vk_amz_1', voucherCode: 'VC-AMZ-01', supplierCode: 'NCC-000053', status: 'AVAILABLE' }] }
            : { vouchers: [] }
        ),
        listSupplierProducts: async ({ supplierCode }) => (
          supplierCode === 'NCC-000053' ? { products: SUP_AMAZING.catalogProducts } : { products: [] }
        ),
        lookupOrderHotelPricing: async ({ supplierCode }) => {
          if (supplierCode === 'NCC-000062') {
            return {
              ok: true,
              nights: 2,
              rooms: [{
                roomId: 'alba_dlx',
                roomName: 'Deluxe Garden View',
                programTitle: 'Spring Promotion 2027',
                totalCtvVnd: 5200000,
                totalNetVnd: 4600000,
                nightlyBreakdown: [
                  { date: '2027-01-10', dayType: 'Spring Promotion', ctvVnd: 2600000, netVnd: 2300000 },
                  { date: '2027-01-11', dayType: 'Spring Promotion', ctvVnd: 2600000, netVnd: 2300000 }
                ]
              }]
            };
          }
          return { ok: true, nights: 2, rooms: [] };
        },
        createQuickOrder: async (payload) => { createdOrders.push(payload); return { ok: true, orderCode: 'TIMESBK9901' }; },
        cancelOrder: async () => { cancelCalls += 1; return { ok: true }; },
        sendSupplierEmail: async () => { emailCalls += 1; return { ok: true }; }
      },
      getHotelRoomTypes: async (sup) => {
        const code = String(sup?.supplierCode || '').toUpperCase();
        if (code === 'NCC-000053') return { options: ['Superior Mountain View', 'Deluxe Valley View'], hasCatalogRooms: true, loadError: false };
        if (code === 'NCC-000062') return { options: ['Deluxe Garden View', 'Bungalow 1 Bedroom'], hasCatalogRooms: true, loadError: false };
        return { options: [], hasCatalogRooms: false, loadError: false };
      },
      onToast() {}
    });

    // 1. Empty initial supplier -> × MUST be hidden; typing text -> × becomes visible
    const hostEmpty = doc.createElement('div');
    doc.body.appendChild(hostEmpty);
    const disposeEmpty = renderOpsQuickOrderView(hostEmpty, mkCtx(), {});
    try {
      const supInp = hostEmpty.querySelector('input[data-field="supplierName"]');
      const clearBtn = hostEmpty.querySelector('button[data-action="clear-supplier"]');
      assert.ok(supInp && clearBtn, 'QuickOrder must render supplier input and clear button');
      assert.ok(supInp.closest('.ops-sup-input-wrap'), 'Supplier input must be inside .ops-sup-input-wrap');
      assert.equal(clearBtn.getAttribute('aria-label'), 'Xóa nhà cung cấp đã chọn');
      assert.equal(supInp.style.paddingRight, '34px');
      assert.equal(clearBtn.hidden, true, '× MUST be hidden when input is empty');
      assert.equal(clearBtn.style.display, 'none');

      // Typing text without selecting supplier -> × shows
      supInp.value = 'amazing';
      supInp.dispatchEvent(new win.Event('input', { bubbles: true }));
      assert.equal(clearBtn.hidden, false, '× MUST be visible when user types text');
      assert.equal(clearBtn.style.display, 'inline-flex');

      // Clearing text manually -> × hides again
      supInp.value = '';
      supInp.dispatchEvent(new win.Event('input', { bubbles: true }));
      assert.equal(clearBtn.hidden, true, '× MUST hide when input becomes empty');
    } finally {
      disposeEmpty();
      hostEmpty.remove();
    }

    // 2. Prefilled AMAZING HOTEL SAPA with room, sell, NET, CODE, email, voucher, dates & pax
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const dispose = renderOpsQuickOrderView(host, mkCtx(), {
      guestRepName: 'Nguyễn Văn An',
      guestPhone: '0901234567',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      adults: 3,
      children: 1,
      childAgesRaw: '7',
      infants: 1,
      supplier: SUP_AMAZING,
      supplierId: SUP_AMAZING.supplierId,
      supplierCode: SUP_AMAZING.supplierCode,
      supplierName: SUP_AMAZING.name,
      supplierCodeRef: 'AMZ-7788',
      supplierVouchers: [{ voucherKey: 'vk_amz_1', voucherCode: 'VC-AMZ-01', supplierCode: 'NCC-000053' }],
      roomLines: [{ roomName: 'Superior Mountain View', qty: 1, unitSell: 2800000, unitNet: 2350000 }]
    });

    try {
      await tick(40);
      const supInp = host.querySelector('input[data-field="supplierName"]');
      const clearBtn = host.querySelector('button[data-action="clear-supplier"]');
      const codeInp = host.querySelector('input[data-field="supplierCodeRef"]');
      const emailInp = host.querySelector('input[data-field="bookingEmail"]');
      const ccInp = host.querySelector('input[data-field="supplierCc"]');
      const supMenu = host.querySelector('[data-supplier-picker-menu="true"]');

      assert.equal(supInp.value, 'AMAZING HOTEL SAPA');
      assert.equal(clearBtn.hidden, false, '× MUST show when AMAZING HOTEL SAPA is selected');
      assert.equal(codeInp.value, 'AMZ-7788');
      assert.equal(emailInp.value, 'booking@amazingsapa.vn');
      assert.equal(ccInp.value, 'sales@amazingsapa.vn');

      // Click × ONCE -> must NOT trigger confirm(), must NOT cancel/send email
      let confirmCalled = 0;
      win.confirm = () => { confirmCalled += 1; return true; };

      clearBtn.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      clearBtn.click();
      await tick(30);

      assert.equal(confirmCalled, 0, 'Clicking × once must clear immediately without blocking confirm dialog');
      assert.equal(cancelCalls, 0, 'Must NOT cancel booking');
      assert.equal(emailCalls, 0, 'Must NOT send email');

      // Cleared supplier & all dependent fields
      assert.equal(supInp.value, '', 'Supplier input text cleared');
      assert.equal(codeInp.value, '', 'CODE cleared when clearing supplier');
      assert.equal(emailInp.value, '', 'Old supplier email To cleared');
      assert.equal(ccInp.value, '', 'Old supplier email CC cleared');
      assert.equal(clearBtn.hidden, true, '× hides immediately after clearing');
      assert.ok(host.querySelector('[data-room-picker-state="no_hotel"]'), 'Room picker resets to no_hotel state');
      assert.equal(host.textContent.includes('Superior Mountain View'), false, 'Old room name wiped');
      assert.equal(host.textContent.includes('VC-AMZ-01'), false, 'Old supplier voucher wiped');
      assert.equal(host.querySelector('[data-supplier-catalog-products="true"]').hidden, true, 'Old catalog products hidden');

      // Preserved independent data: dates, nights, pax, customer
      assert.equal(host.querySelector('[data-check-in="2027-01-10"][data-check-out="2027-01-12"]') !== null, true, 'Check-in / Check-out preserved');
      assert.equal(host.querySelector('[data-quick-nights-badge="true"]').textContent.trim(), '2 đêm', 'Nights badge preserved');
      assert.equal(host.querySelector('input[data-field="guestRepName"]').value, 'Nguyễn Văn An', 'Guest name preserved');
      assert.equal(host.querySelector('input[data-field="guestPhone"]').value, '0901234567', 'Guest phone preserved');
      assert.equal(host.querySelector('input[data-pax-field="adults"]').value, '3', 'Adults count preserved');
      assert.equal(host.querySelector('input[data-pax-field="children"]').value, '1', 'Children count preserved');
      assert.equal(host.querySelector('input[data-pax-field="infants"]').value, '1', 'Infants count preserved');

      // Focus & dropdown opened immediately!
      assert.equal(doc.activeElement, supInp, 'Cursor must focus() immediately on supplier input');
      assert.equal(supMenu.hidden, false, 'Supplier suggestion dropdown must open immediately');
      assert.ok(supMenu.querySelector('button[data-supplier-option="NCC-000062"]'), 'ALBA option ready in open dropdown');

      // Pick ALBA right from the open dropdown -> clean switch, M07.4 Desktop 3-column dropdown intact!
      supMenu.querySelector('button[data-supplier-option="NCC-000062"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(50);
      assert.equal(supInp.value, 'ALBA WELLNESS VALLEY BY FUSION');
      assert.equal(clearBtn.hidden, false, '× reappears after selecting new supplier');
      assert.equal(emailInp.value, 'reservation@albawellnessvalley.com', 'New supplier email applied, 0 leak from AMAZING');
      assert.equal(ccInp.value, '', '0 CC leak from AMAZING');

      if (vw >= 1024) {
        const roomInp = host.querySelector('[data-quick-room-line="0"] input[data-field="roomTypeSelect"]');
        assert.ok(roomInp, 'ALBA room search input rendered on Desktop');
        roomInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
        await tick(30);
        const netDd = host.querySelector('[data-quick-room-line="0"] .tt-net-inline-dd');
        assert.ok(netDd && netDd.hidden === false, 'M07.4 Desktop 3-column .tt-net-inline-dd MUST remain intact');
      }

      // Non-hotel mode (car): × clears supplier, CODE, nonHotelSell, nonHotelNet, serviceDescription while keeping customer/dates
      const svcSel = host.querySelector('select[data-field="serviceType"]');
      svcSel.value = 'car';
      svcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
      const nhDesc = host.querySelector('input[data-field="serviceDescription"]');
      const nhSell = host.querySelector('input[data-field="nonHotelSellTotal"]');
      const nhNet = host.querySelector('input[data-field="nonHotelNetTotal"]');
      codeInp.value = 'CAR-55';
      codeInp.dispatchEvent(new win.Event('input', { bubbles: true }));
      nhDesc.value = 'Xe 16 chỗ đón sân bay';
      nhDesc.dispatchEvent(new win.Event('input', { bubbles: true }));
      nhSell.value = '1.500.000';
      nhSell.dispatchEvent(new win.Event('input', { bubbles: true }));
      nhNet.value = '1.100.000';
      nhNet.dispatchEvent(new win.Event('input', { bubbles: true }));

      assert.equal(clearBtn.hidden, false);
      clearBtn.click();
      await tick(20);
      assert.equal(supInp.value, '');
      assert.equal(codeInp.value, '');
      assert.equal(nhDesc.value, '');
      assert.equal(nhSell.value, '');
      assert.equal(nhNet.value, '');
      assert.equal(doc.activeElement, supInp);
      assert.equal(supMenu.hidden, false);
    } finally {
      dispose();
      host.remove();
    }

    // 3. Locked / Read-Only mode -> × MUST be hidden & input disabled
    const hostLocked = doc.createElement('div');
    doc.body.appendChild(hostLocked);
    const disposeLocked = renderOpsQuickOrderView(hostLocked, mkCtx({ isPilotPersonaReadOnly: true }), {
      supplier: SUP_AMAZING,
      supplierCode: SUP_AMAZING.supplierCode,
      supplierName: SUP_AMAZING.name,
      isLocked: true
    });
    try {
      const supInpLocked = hostLocked.querySelector('input[data-field="supplierName"]');
      const clearBtnLocked = hostLocked.querySelector('button[data-action="clear-supplier"]');
      assert.equal(supInpLocked.disabled, true, 'Locked supplier input disabled');
      assert.equal(clearBtnLocked.hidden, true, '× MUST be hidden when form/order is locked');
      assert.equal(clearBtnLocked.style.display, 'none');
    } finally {
      disposeLocked();
      hostLocked.remove();
    }
  }));
}

// ============================================================================
// TC03: OpsDetailedOrderView (Desktop 1280px & Mobile 390px, Multi-Service)
// ============================================================================
for (const [label, vw, vh] of [['Mobile 390px', 390, 844], ['Desktop 1280px', 1280, 900]]) {
  test(`v6.11.53 [Điểm #5 TC03 - ${label}] OpsDetailedOrderView: bấm × Dịch vụ #2 chỉ xóa Dịch vụ #2, giữ nguyên Dịch vụ #1 & ngày/khách, focus & mở dropdown`, withDom(vw, vh, async (win, doc) => {
    const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

    const mkCtx = (extraActor = {}) => ({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010', ...extraActor },
      state: { suppliersCache: [SUP_SHILLA, SUP_AMAZING, SUP_ALBA, SUP_CAR] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_SHILLA, SUP_AMAZING, SUP_ALBA, SUP_CAR] }),
        listSupplierVouchers: async () => ({ vouchers: [] }),
        listSupplierProducts: async () => ({ products: [] }),
        lookupOrderHotelPricing: async () => ({ ok: true, nights: 2, rooms: [] })
      },
      getHotelRoomTypes: async (sup) => {
        const code = String(sup?.supplierCode || '').toUpperCase();
        if (code === 'NCC-000010') return { options: ['Deluxe Ocean'], hasCatalogRooms: true, loadError: false };
        if (code === 'NCC-000053') return { options: ['Superior Mountain View'], hasCatalogRooms: true, loadError: false };
        return { options: [], hasCatalogRooms: false, loadError: false };
      },
      onToast() {}
    });

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const handle = renderOpsDetailedOrderView(host, mkCtx(), {
      guestRepName: 'Trần Minh Quân',
      guestPhone: '0908999888',
      orderName: 'Đơn Sa Pa + Đà Nẵng',
      items: [
        {
          serviceType: 'hotel',
          supplierId: SUP_SHILLA.supplierId,
          supplierCode: SUP_SHILLA.supplierCode,
          supplierName: SUP_SHILLA.name,
          selectedSupplier: SUP_SHILLA,
          supplierCodeRef: 'SHL-101',
          verifiedSupplierEmail: SUP_SHILLA.bookingEmail,
          bookingEmail: SUP_SHILLA.bookingEmail,
          bookingCcText: 'rsvn@shilladanang.vn',
          checkIn: '2027-01-05',
          checkOut: '2027-01-07',
          adults: 2,
          children: 0,
          infants: 0,
          roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, unitSell: 3800000, unitNet: 3200000 }],
          expanded: true
        },
        {
          serviceType: 'hotel',
          supplierId: SUP_AMAZING.supplierId,
          supplierCode: SUP_AMAZING.supplierCode,
          supplierName: SUP_AMAZING.name,
          selectedSupplier: SUP_AMAZING,
          supplierCodeRef: 'AMZ-202',
          verifiedSupplierEmail: SUP_AMAZING.bookingEmail,
          bookingEmail: SUP_AMAZING.bookingEmail,
          bookingCcText: 'sales@amazingsapa.vn',
          supplierVouchers: [{ voucherKey: 'vk_amz_2', voucherCode: 'VC-AMZ-02', supplierCode: 'NCC-000053' }],
          checkIn: '2027-01-10',
          checkOut: '2027-01-12',
          adults: 3,
          children: 1,
          childAgesText: '6',
          infants: 1,
          roomLines: [{ roomName: 'Superior Mountain View', qty: 1, unitSell: 2800000, unitNet: 2350000 }],
          emailPanelOpen: true,
          expanded: true
        }
      ]
    });

    try {
      await tick(40);
      const card1Before = host.querySelector('[data-service-index="0"]');
      const card2Before = host.querySelector('[data-service-index="1"]');
      assert.ok(card1Before && card2Before, 'Both service cards must be rendered');

      const sup1InpBefore = card1Before.querySelector('.ops-sup-picker input');
      const sup1ClearBefore = card1Before.querySelector('button[data-action="clear-supplier"]');
      const sup2InpBefore = card2Before.querySelector('.ops-sup-picker input');
      const sup2ClearBefore = card2Before.querySelector('button[data-action="clear-supplier"]');

      assert.ok(sup2InpBefore.closest('.ops-sup-input-wrap'), 'Detailed supplier input inside .ops-sup-input-wrap');
      assert.equal(sup2InpBefore.style.paddingRight, '34px');
      assert.equal(sup2ClearBefore.getAttribute('aria-label'), 'Xóa nhà cung cấp đã chọn');
      assert.equal(sup1ClearBefore.hidden, false, 'Service #1 × visible');
      assert.equal(sup2ClearBefore.hidden, false, 'Service #2 × visible');
      assert.equal(sup1InpBefore.value, 'SHILLA MONOGRAM ĐÀ NẴNG');
      assert.equal(sup2InpBefore.value, 'AMAZING HOTEL SAPA');

      // Click × on Service #2 ONLY (must clear immediately on 1 click, 0 confirm)
      let confirmCount = 0;
      win.confirm = () => { confirmCount += 1; return true; };

      sup2ClearBefore.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      sup2ClearBefore.click();
      await tick(30);

      assert.equal(confirmCount, 0, 'Detailed × clears on 1 click without confirm');

      // Still 2 services — Service #2 MUST NOT be deleted!
      const cardsAfter = host.querySelectorAll('[data-service-index]');
      assert.equal(cardsAfter.length, 2, 'Service #2 must NOT be removed');

      const card1After = host.querySelector('[data-service-index="0"]');
      const card2After = host.querySelector('[data-service-index="1"]');

      // Service #1 MUST be 100% UNTOUCHED!
      assert.equal(card1After.querySelector('.ops-sup-picker input').value, 'SHILLA MONOGRAM ĐÀ NẴNG');
      assert.equal(card1After.querySelector('input[data-field="supplierCodeRef"]').value, 'SHL-101');
      assert.equal(card1After.querySelector('input[data-field="bookingEmail"]').value, 'booking@shilladanang.vn');
      assert.equal(card1After.querySelector('input[data-field="bookingCcText"]').value, 'rsvn@shilladanang.vn');
      assert.equal(card1After.querySelector('button[data-action="clear-supplier"]').hidden, false, 'Service #1 × remains visible');
      const card1RoomInp = card1After.querySelector('input[data-field="roomTypeSelect"], input[data-field="roomName"]');
      assert.equal(card1RoomInp?.value, 'Deluxe Ocean', 'Service #1 room preserved');

      // Service #2 supplier & dependent fields CLEARED
      const sup2InpAfter = card2After.querySelector('.ops-sup-picker input');
      const sup2ClearAfter = card2After.querySelector('button[data-action="clear-supplier"]');
      const sup2MenuAfter = card2After.querySelector('.ops-sup-picker-menu');

      assert.equal(sup2InpAfter.value, '', 'Service #2 supplier text cleared');
      assert.equal(card2After.querySelector('input[data-field="supplierCodeRef"]').value, '', 'Service #2 CODE cleared');
      assert.equal(card2After.querySelector('input[data-field="bookingEmail"]').value, '', 'Service #2 email To cleared');
      assert.equal(card2After.querySelector('input[data-field="bookingCcText"]').value, '', 'Service #2 email CC cleared');
      assert.equal(card2After.textContent.includes('Superior Mountain View'), false, 'Service #2 old room cleared');
      assert.equal(card2After.textContent.includes('VC-AMZ-02'), false, 'Service #2 old voucher cleared');
      assert.equal(card2After.querySelector('input[data-field="unitSell"]')?.value || '', '', 'Service #2 sell price cleared');
      assert.equal(card2After.querySelector('input[data-field="unitNet"]')?.value || '', '', 'Service #2 NET price cleared');
      assert.equal(sup2ClearAfter.hidden, true, 'Service #2 × hidden after clearing');

      // Service #2 dates, nights, pax & order customer info 100% PRESERVED!
      assert.equal(card2After.querySelector('.ops-do-nights-pill').textContent.trim(), '2 đêm', 'Service #2 nights preserved');
      assert.equal(card2After.querySelector('input[data-field="adults"]').value, '3', 'Service #2 adults preserved');
      assert.equal(card2After.querySelector('input[data-field="children"]').value, '1', 'Service #2 children preserved');
      assert.equal(card2After.querySelector('input[data-field="infants"]').value, '1', 'Service #2 infants preserved');
      const childAgeInputs = Array.from(card2After.querySelectorAll('input[data-field="childAgesText"], input[data-child-age-slot]'));
      assert.ok(childAgeInputs.some((el) => el.value === '6'), 'Service #2 child age preserved');
      assert.equal(host.querySelector('input[data-field="guestRepName"]').value, 'Trần Minh Quân', 'Order guest name preserved');
      assert.equal(host.querySelector('input[data-field="guestPhone"]').value, '0908999888', 'Order guest phone preserved');

      // Service #2 supplier input FOCUSED & dropdown OPEN immediately!
      assert.equal(doc.activeElement, sup2InpAfter, 'Service #2 supplier input must receive focus() immediately');
      assert.equal(sup2MenuAfter.hidden, false, 'Service #2 supplier dropdown must open immediately');
      assert.ok(sup2MenuAfter.querySelectorAll('button.ops-sup-picker-item').length >= 2, 'Dropdown lists available suppliers');

      // Typing in Service #2 supplier input makes × reappear immediately
      sup2InpAfter.value = 'alba';
      sup2InpAfter.dispatchEvent(new win.Event('input', { bubbles: true }));
      assert.equal(sup2ClearAfter.hidden, false, 'Service #2 × reappears when typing');

      // Clearing back to empty hides ×
      sup2InpAfter.value = '';
      sup2InpAfter.dispatchEvent(new win.Event('input', { bubbles: true }));
      assert.equal(sup2ClearAfter.hidden, true, 'Service #2 × hides when input emptied');
    } finally {
      handle.destroy();
      host.remove();
    }

    // Locked / Read-Only mode -> × MUST be hidden
    const hostLocked = doc.createElement('div');
    doc.body.appendChild(hostLocked);
    const handleLocked = renderOpsDetailedOrderView(hostLocked, mkCtx({ isPilotPersonaReadOnly: true }), {
      guestRepName: 'Khách Khóa',
      items: [{
        serviceType: 'hotel',
        supplierCode: SUP_AMAZING.supplierCode,
        supplierName: SUP_AMAZING.name,
        selectedSupplier: SUP_AMAZING,
        isOrderLocked: true,
        expanded: true
      }]
    });
    try {
      const supInpLocked = hostLocked.querySelector('[data-service-index="0"] .ops-sup-picker input');
      const clearBtnLocked = hostLocked.querySelector('[data-service-index="0"] button[data-action="clear-supplier"]');
      assert.equal(supInpLocked.disabled, true, 'Locked Detailed supplier input disabled');
      assert.equal(clearBtnLocked.hidden, true, '× MUST be hidden when Detailed order/service is locked');
      assert.equal(clearBtnLocked.style.display, 'none');
    } finally {
      handleLocked.destroy();
      hostLocked.remove();
    }
  }));
}
